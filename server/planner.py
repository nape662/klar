"""Составляет занятие: что повторить, что нового, в каком порядке."""
import math
import random
from datetime import timedelta

from .config import cfg, day_end

FOLLOW_UP = 5              # через сколько карточек после знакомства вспоминаем слово
SPARES = 10                # запас новых слов на случай «Я это уже знаю»
MAX_AUX = 5                # предлогов за занятие, чтобы оно не разрасталось
PATIENCE = 4               # дней: столько понимание слова уступает его воспроизведению
AUX_AFTER = 4              # упражнение на предлог — не сразу после самого слова


class Planner:
    def __init__(self, con, content, uid, now, rng=None):
        self.con, self.content, self.uid, self.now = con, content, uid, now
        self.rng = rng or random.Random()
        self.n = 0

    # --- данные -----------------------------------------------------------

    def cards(self):
        rows = self.con.execute(
            "SELECT c.*, u.introduced_at, u.status FROM cards c JOIN units u USING(user_id, unit_id) "
            "WHERE c.user_id=?", (self.uid,)).fetchall()
        return [dict(r) for r in rows if self.content.has(r["unit_id"])]

    def fresh_units(self):
        seen = {r[0] for r in self.con.execute("SELECT unit_id FROM units WHERE user_id=?", (self.uid,))}
        return [u for u in self.content.order if u not in seen]

    def sentences(self, unit_id, kind):
        """Сначала те предложения, которых ученик не видел или видел давно."""
        last = dict(self.con.execute(
            "SELECT sentence_id, MAX(seq) FROM events WHERE user_id=? AND unit_id=? GROUP BY sentence_id",
            (self.uid, unit_id)).fetchall())
        ids = self.content.sentences(unit_id, kind)
        self.rng.shuffle(ids)
        return sorted(ids, key=lambda s: last.get(s, 0))

    # --- элементы занятия ---------------------------------------------------

    def item(self, type_, unit_id, **extra):
        self.n += 1
        it = {"id": f"i{self.n}", "type": type_, "unit": unit_id, **extra}
        if type_ in ("recall", "aux"):
            it["sentences"] = self.sentences(unit_id, "word" if type_ == "recall" else "aux")
        return it

    def new_group(self, unit_id):
        return [self.item("intro", unit_id), self.item("recall", unit_id, fresh=True)]

    def wants_aux(self, card):
        """Предлог тренируем через раз, а после ошибки — обязательно."""
        if not self.content.sentences(card["unit_id"], "aux"):
            return False
        last = self.con.execute(
            "SELECT passed FROM events WHERE user_id=? AND unit_id=? AND type='aux' AND attempt=0 "
            "ORDER BY seq DESC LIMIT 1", (self.uid, card["unit_id"])).fetchone()
        return card["reps"] % 2 == 1 or bool(last and not last["passed"])

    # --- отбор --------------------------------------------------------------

    def pick_reviews(self, cards, cap, new_count):
        end = day_end(self.now).isoformat()
        due = [c for c in cards if c["due"] < end]
        recall = [c for c in due if c["skill"] == "recall"]
        busy = {c["unit_id"] for c in recall}
        # Одно слово не спрашиваем за день в обе стороны: одно подсказало бы другое. Обычно уступает понимание,
        # но у трудных слов воспроизведение на очереди каждый день — тогда залежавшееся понимание идёт первым.
        late = (day_end(self.now) - timedelta(days=PATIENCE)).isoformat()
        recognize = [c for c in due if c["skill"] == "recognize" and (c["unit_id"] not in busy or c["due"] < late)]
        share = cfg.recognition_share

        def quota(active):
            # Не меньше своей доли от потолка: в спокойные дни пассивные карточки не должны копиться.
            return max(round(cap * share), math.ceil(active * share / (1 - share))) if share < 1 else cap

        n_recognize = min(len(recognize), quota(min(len(recall), cap) + new_count))
        n_recall = min(len(recall), cap - min(n_recognize, round(cap * share)))
        n_recognize = min(n_recognize, cap - n_recall)
        recognize = self.fair(recognize, n_recognize)
        taken = {c["unit_id"] for c in recognize}
        return self.fair([c for c in recall if c["unit_id"] not in taken], n_recall), recognize

    def fair(self, cards, n):
        """При долге: доля recent_share — недавним словам, остальные места — самым заждавшимся."""
        if len(cards) <= n:
            return cards
        recent = sorted(cards, key=lambda c: c["introduced_at"], reverse=True)[:round(n * cfg.recent_share)]
        taken = {c["unit_id"] for c in recent}
        waiting = sorted((c for c in cards if c["unit_id"] not in taken), key=lambda c: c["due"])
        return recent + waiting[:n - len(recent)]

    def new_quota(self, cards):
        # Долг — то, что не помещается в занятие. Пассивных карточек в нём не больше их доли.
        end = day_end(self.now).isoformat()
        due = [c for c in cards if c["due"] < end]
        recall = {c["unit_id"] for c in due if c["skill"] == "recall"}
        passive = sum(c["skill"] == "recognize" and c["unit_id"] not in recall for c in due)
        overflow = len(recall) + min(passive, round(cfg.max_reviews * cfg.recognition_share)) - cfg.max_reviews
        if overflow <= 0:
            return cfg.new_per_day
        return max(cfg.min_new_per_day, cfg.new_per_day - math.ceil(overflow / 4))

    # --- порядок ------------------------------------------------------------

    def weave(self, reviews, groups):
        """Первое новое слово — почти сразу, остальные равномерно; их повторы — через несколько карточек."""
        reviews = reviews[:]
        self.rng.shuffle(reviews)
        # Начинаем с чего-нибудь полегче, если есть.
        reviews.sort(key=lambda r: r["type"] != "recognize") if len(reviews) < 4 else None
        intros = groups[:]
        total = len(reviews) + sum(len(g) for g in groups)
        step = max(2, min(6, total // (len(groups) + 1))) if groups else 0
        next_intro, waiting, out = (1 if reviews else 0), [], []
        while reviews or intros or waiting:
            pos = len(out)
            ready = [w for w in waiting if w[0] <= pos]
            if ready:
                pick = min(ready, key=lambda w: w[0])
                waiting.remove(pick)
                out.append(pick[1])
            elif intros and pos >= next_intro:
                g = intros.pop(0)
                out.append(g[0])
                waiting.append((pos + FOLLOW_UP, g[1]))
                next_intro = pos + step
            elif reviews:
                r = reviews.pop(0)
                aux = r.pop("_aux", None)
                out.append(r)
                if aux:
                    waiting.append((pos + AUX_AFTER, aux))
            elif intros:
                next_intro = pos
            else:
                # Остались только повторы: берём ближайший, но не то же слово подряд, если есть выбор.
                waiting.sort(key=lambda w: w[0])
                last = out[-1]["unit"] if out else None
                pick = next((w for w in waiting if w[1]["unit"] != last), waiting[0])
                waiting.remove(pick)
                out.append(pick[1])
        return out

    def as_items(self, cards):
        out, aux = [], 0
        for c in cards:
            extra = {"check": True} if c["status"] == "known" else {}
            it = self.item(c["skill"], c["unit_id"], **extra)
            if c["skill"] == "recall" and not extra and aux < MAX_AUX and self.wants_aux(c):
                aux += 1
                it["_aux"] = self.item("aux", c["unit_id"])
            out.append(it)
        return out

    # --- занятия ------------------------------------------------------------

    def daily(self):
        cards, fresh = self.cards(), self.fresh_units()
        n_new = min(self.new_quota(cards), len(fresh))
        recall, recognize = self.pick_reviews(cards, cfg.max_reviews, n_new)
        return self.plan(recall + recognize, fresh, n_new)

    def left_today(self, cards):
        """Что FSRS назначил на сегодня и что ещё не пройдено. Слово, которое сегодня уже видели, ждёт до завтра."""
        end = day_end(self.now)
        start = (end - timedelta(days=1)).isoformat()
        seen = {c["unit_id"] for c in cards if (c["last_review"] or "") >= start}
        return [c for c in cards if c["unit_id"] not in seen and c["due"] < end.isoformat()]

    def has_extra(self):
        return bool(self.fresh_units() or self.left_today(self.cards()))

    def extra(self):
        """«Ещё немного»: пара новых слов и оставшиеся на сегодня повторения, не больше extra_reviews. Раньше срока не спрашиваем ничего."""
        cards, fresh = self.left_today(self.cards()), self.fresh_units()
        n_new = min(cfg.extra_new, len(fresh))
        recall, recognize = self.pick_reviews(cards, cfg.extra_reviews, n_new)
        chosen = recall + recognize
        for c in cards:      # доля «понимания» ограничивает урок дня, а здесь берём всё, что осталось
            if len(chosen) < cfg.extra_reviews and c["unit_id"] not in {x["unit_id"] for x in chosen}:
                chosen.append(c)
        return self.plan(chosen, fresh, n_new)

    def plan(self, cards, fresh, n_new):
        groups = [self.new_group(u) for u in fresh[:n_new]]
        reviews = self.as_items(cards)
        items = self.weave(reviews, groups)
        spares = [self.new_group(u) for u in fresh[n_new:n_new + SPARES]]
        return {"items": items, "spares": spares}
