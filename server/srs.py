"""Память. Ответы превращаются в оценки FSRS здесь, и только здесь."""
import json
import random
from datetime import datetime, timedelta

from fsrs import Card, Rating, Scheduler

from .config import cfg, study_day, utcnow

# Короткие «шаги» внутри дня выключены: повтор ошибок ведёт само занятие.
scheduler = Scheduler(desired_retention=cfg.desired_retention, learning_steps=(), relearning_steps=(),
                      maximum_interval=cfg.maximum_interval, enable_fuzzing=True)

SKILLS = ("recall", "recognize")

RATINGS = {
    "correct": Rating.Good,
    "helped": Rating.Hard,   # сначала верный синоним, потом само слово
    "typo": Rating.Hard,     # вспомнил, но с опечаткой
    "form": Rating.Hard,     # слово то, форма не та
    "gov": Rating.Hard,      # слово то, предлог или местоимение нет
    "wrong": Rating.Again,
    "gaveup": Rating.Again,
}


def rate(event, item) -> Rating | None:
    """None — ответ сохраняем в истории, но память не трогаем."""
    if event["type"] not in SKILLS:
        return None      # знакомство и упражнения на предлог: само слово видно, это не вспоминание
    if event["attempt"] > 0 or item.get("practice"):
        return None      # повтор через минуту после подсказки ничего не говорит о долгой памяти
    if item.get("check") and event["outcome"] == "correct":
        return Rating.Easy   # слово «я это уже знаю» подтвердилось
    return RATINGS[event["outcome"]]


def introduce(con, uid, unit_id, at: datetime, known: bool):
    status = "known" if known else "learning"
    fresh = con.execute("INSERT OR IGNORE INTO units VALUES(?,?,?,?)",
                        (uid, unit_id, status, at.isoformat())).rowcount
    if not fresh:
        return
    # recall: сегодня же; recognize: завтра. «Уже знаю»: одна отложенная проверка воспроизведением.
    delay = {"recall": cfg.known_check_days if known else 0,
             "recognize": cfg.known_check_days + 7 if known else 1}
    for skill in SKILLS:
        due = at + timedelta(days=delay[skill])
        card = Card(due=due)
        con.execute("INSERT INTO cards(user_id, unit_id, skill, fsrs, due) VALUES(?,?,?,?,?)",
                    (uid, unit_id, skill, card.to_json(), due.isoformat()))


def review(con, uid, unit_id, skill, rating: Rating, at: datetime, seed: str):
    row = con.execute("SELECT * FROM cards WHERE user_id=? AND unit_id=? AND skill=?",
                      (uid, unit_id, skill)).fetchone()
    if not row:
        return None, None
    card = Card.from_json(row["fsrs"])
    if card.last_review and at < card.last_review:
        at = card.last_review
    if card.last_review and study_day(at) == study_day(card.last_review):
        return None, None      # память меняется один раз в день, что бы ни прислал телефон
    # Разброс интервалов привязан к ответу: пересчёт истории даёт то же расписание.
    luck = random.getstate()
    random.seed(seed)
    after, _ = scheduler.review_card(card, rating, at)
    random.setstate(luck)
    con.execute("UPDATE cards SET fsrs=?, due=?, stability=?, last_review=?, reps=reps+1, lapses=lapses+? "
                "WHERE user_id=? AND unit_id=? AND skill=?",
                (after.to_json(), after.due.isoformat(), after.stability, at.isoformat(),
                 int(rating == Rating.Again and row["reps"] > 0), uid, unit_id, skill))
    if skill == "recall":
        con.execute("UPDATE units SET status='learning' WHERE user_id=? AND unit_id=?", (uid, unit_id))
    return row["fsrs"], after.to_json()


def apply(con, uid, event, item):
    """Применяет одно событие. Возвращает (rating, card_before, card_after)."""
    at = min(datetime.fromisoformat(event["answered_at"]), utcnow() + timedelta(minutes=1))
    if event["type"] == "intro":
        if not item.get("again"):
            introduce(con, uid, event["unit_id"], at, known=event["outcome"] == "known")
        return None, None, None
    rating = rate(event, item)
    if rating is None:
        return None, None, None
    before, after = review(con, uid, event["unit_id"], event["type"], rating, at, event["id"])
    return (int(rating) if after else None), before, after


def undo(con, uid, event):
    """Возвращает память к состоянию до ответа. Если слово с тех пор уже повторяли, оставляем как есть."""
    if event["card_before"] is None:
        return False
    card, again = Card.from_json(event["card_before"]), event["rating"] == int(Rating.Again)
    return con.execute(
        "UPDATE cards SET fsrs=?, due=?, stability=?, last_review=?, lapses=lapses-(? AND reps>1), reps=reps-1 "
        "WHERE user_id=? AND unit_id=? AND skill=? AND fsrs=?",
        (event["card_before"], card.due.isoformat(), card.stability, card.last_review and card.last_review.isoformat(),
         again, uid, event["unit_id"], event["type"], event["card_after"])).rowcount == 1


def rebuild(con, uid):
    """Пересчитывает всю память из истории ответов, например после смены параметров FSRS."""
    con.execute("DELETE FROM cards WHERE user_id=?", (uid,))
    con.execute("DELETE FROM units WHERE user_id=?", (uid,))
    plans = {r["id"]: {i["id"]: i for i in all_items(json.loads(r["plan"]))}
             for r in con.execute("SELECT id, plan FROM sessions WHERE user_id=?", (uid,))}
    n = 0
    for e in con.execute("SELECT * FROM events WHERE user_id=? ORDER BY seq", (uid,)).fetchall():
        item = plans.get(e["session_id"], {}).get(e["item_id"], fallback_item(e["item_id"]))
        rating, before, after = apply(con, uid, dict(e), item)
        con.execute("UPDATE events SET rating=?, card_before=?, card_after=? WHERE seq=?",
                    (rating, before, after, e["seq"]))
        n += 1
    return n


def all_items(plan):
    return plan["items"] + [i for group in plan["spares"] for i in group]


def fallback_item(item_id):
    """Карточка, которую клиент сам вставил после проваленной проверки («повторное знакомство»)."""
    return {"id": item_id, "again": item_id.endswith("+")}
