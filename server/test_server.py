"""Тесты сервера и симуляция учёбы. Запуск: .venv/bin/pytest server -q"""
import json
import random
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from . import app as app_module
from . import config, db, srs
from .config import cfg, day_end, study_day

T0 = datetime(2027, 1, 4, 17, 0, tzinfo=timezone.utc)      # понедельник, вечер


class World:
    """Ученик с телефоном и часами, которые можно крутить."""

    def __init__(self, client, monkeypatch):
        self.c, self.mp = client, monkeypatch
        self.set(T0)
        with db.tx() as con:
            self.code = db.set_user(con, "test")
        assert self.c.post("/api/login", json={"code": self.code.upper().replace("-", " ")}).status_code == 200

    def set(self, now):
        self.now = now
        for m in (app_module, srs, db):
            self.mp.setattr(m, "utcnow", lambda: self.now)

    def state(self):
        r = self.c.get("/api/state")
        assert r.status_code == 200, r.text
        return r.json()

    def answer(self, session, item, outcome, passed, attempt=0, **kw):
        self.set(self.now + timedelta(seconds=10))
        m = {"kind": "answer", "id": uuid.uuid4().hex, "session_id": session["id"], "item_id": item["id"],
             "type": item["type"], "unit_id": item["unit"], "sentence_id": (item.get("sentences") or [None])[0],
             "attempt": attempt, "shown_at": (self.now - timedelta(seconds=9)).isoformat(),
             "answered_at": self.now.isoformat(), "duration_ms": 9000, "outcome": outcome, "passed": passed, **kw}
        r = self.c.post("/api/sync", json={"messages": [m]})
        assert r.status_code == 200, r.text
        return m

    def study(self, recall=lambda unit: 0.85):
        """Проходит занятие: ошибся — повторил до верного."""
        s = self.state()["session"]
        for it in s["items"]:
            if it["type"] == "intro":
                self.answer(s, it, "learned", True)
                continue
            ok = random.random() < recall(it["unit"])
            self.answer(s, it, "correct" if ok else "wrong", ok)
            if not ok:
                self.answer(s, it, "correct", True, attempt=1)
        self.done(s)
        return s

    def done(self, s):
        self.c.post("/api/sync", json={"messages": [
            {"kind": "done", "id": uuid.uuid4().hex, "session_id": s["id"], "at": self.now.isoformat()}]})

    def next_day(self, n=1):
        self.set((self.now + timedelta(days=n)).replace(hour=17, minute=0, second=0))

    def card(self, unit, skill="recall"):
        con = db.connect()
        try:
            return dict(con.execute("SELECT * FROM cards WHERE unit_id=? AND skill=?", (unit, skill)).fetchone())
        finally:
            con.close()


@pytest.fixture
def w(tmp_path, monkeypatch):
    random.seed(7)
    monkeypatch.setattr(db, "DATA", tmp_path)
    monkeypatch.setattr(app_module, "SECURE_COOKIE", False)
    app_module.attempts.clear()
    with TestClient(app_module.app) as c:
        yield World(c, monkeypatch)


def kinds(s, t):
    return [i for i in s["items"] if i["type"] == t]


def test_login_is_required_and_throttled(w):
    fresh = TestClient(app_module.app)
    assert fresh.get("/api/state").status_code == 401
    codes = [fresh.post("/api/login", json={"code": f"nope{i}"}).status_code for i in range(12)]
    assert codes[:10] == [403] * 10 and codes[-1] == 429


def test_first_day(w):
    s = w.state()["session"]
    assert len(kinds(s, "intro")) == cfg.new_per_day and len(s["items"]) == 2 * cfg.new_per_day
    order = [i["unit"] for i in s["items"]]
    assert s["items"][0]["type"] == "intro"
    for it in kinds(s, "intro"):                              # сначала знакомство, потом одно вспоминание
        types = [i["type"] for i in s["items"] if i["unit"] == it["unit"]]
        assert types == ["intro", "recall"]
    assert all(a != b for a, b in zip(order, order[1:]))      # ни одного слова дважды подряд
    assert w.state()["session"]["items"] == s["items"]        # повторный вход ничего не меняет


def test_resend_is_idempotent_and_session_resumes(w):
    s = w.state()["session"]
    m = w.answer(s, s["items"][0], "learned", True)
    for _ in range(3):
        w.c.post("/api/sync", json={"messages": [m]})
    assert [e["id"] for e in w.state()["session"]["events"]] == [m["id"]]


def test_active_and_passive_memory_are_separate(w):
    s = w.state()["session"]
    it = s["items"][0]
    w.answer(s, it, "learned", True)
    before = w.card(it["unit"], "recognize")["fsrs"]
    w.answer(s, next(i for i in kinds(s, "recall") if i["unit"] == it["unit"]), "correct", True)
    assert w.card(it["unit"], "recall")["reps"] == 1
    assert w.card(it["unit"], "recognize")["fsrs"] == before


def test_retry_and_aux_do_not_touch_memory(w):
    s = w.state()["session"]
    it = s["items"][0]
    w.answer(s, it, "learned", True)
    rec = next(i for i in kinds(s, "recall") if i["unit"] == it["unit"])
    w.answer(s, rec, "wrong", False)
    failed = w.card(it["unit"])["fsrs"]
    w.answer(s, rec, "correct", True, attempt=1)
    w.answer(s, {"id": "zz", "type": "aux", "unit": it["unit"]}, "correct", True)
    assert w.card(it["unit"])["fsrs"] == failed


def test_known_word_is_checked_a_week_later(w):
    s = w.state()["session"]
    unit = s["items"][0]["unit"]
    w.answer(s, s["items"][0], "known", True)
    w.done(s)
    w.next_day(3)
    assert unit not in {i["unit"] for i in w.state()["session"]["items"]}
    w.next_day(5)
    s = w.state()["session"]
    it = next(i for i in s["items"] if i["unit"] == unit)
    assert it["type"] == "recall" and it["check"]
    w.answer(s, it, "correct", True)
    assert w.card(unit)["stability"] > 7


def test_backlog_still_brings_a_new_word_early(w):
    for _ in range(10):
        w.study()
        w.next_day()
    w.next_day(60)
    s = w.state()["session"]
    new = kinds(s, "intro")
    assert len(new) >= 1 and s["items"].index(new[0]) <= 2
    reviews = [i for i in s["items"] if i["type"] in ("recall", "recognize") and not i.get("fresh")]
    assert len(reviews) <= cfg.max_reviews


def test_week_off_is_not_a_punishment(w):
    for _ in range(6):
        w.study()
        w.next_day()
    normal = len(w.study()["items"])
    w.next_day(8)
    st = w.state()
    assert st["home"]["streak"] == 0 and st["home"]["best"] == 7
    assert len(st["session"]["items"]) <= max(normal, cfg.max_reviews) + 2 * cfg.new_per_day + 12


def test_streak_and_extra_session(w):
    for n in (1, 2, 3):
        w.study()
        assert w.state()["home"]["streak"] == n
        if n < 3:
            w.next_day()
    r = w.c.post("/api/extra", json={}).json()["session"]
    assert r["kind"] == "extra" and len(kinds(r, "intro")) == cfg.extra_new
    assert len(r["items"]) == 2 * cfg.extra_new                      # срок никому не подошёл — ничего и не добираем
    for it in r["items"]:
        w.answer(r, it, "learned" if it["type"] == "intro" else "correct", True)
    w.done(r)
    assert w.state()["home"]["streak"] == 3


def test_day_turns_at_four_in_berlin():
    late = datetime(2027, 1, 5, 2, 30, tzinfo=timezone.utc)   # 03:30 в Берлине
    assert study_day(late).isoformat() == "2027-01-04"
    assert day_end(late) == datetime(2027, 1, 5, 3, 0, tzinfo=timezone.utc)


def test_rebuild_restores_memory_from_history(w):
    for _ in range(25):
        w.study()
        w.next_day()
    snap = lambda con: [tuple(r) for r in con.execute(
        "SELECT unit_id, skill, ROUND(stability,6), substr(due,1,16), reps, lapses FROM cards ORDER BY 1,2")]
    with db.tx() as con:
        before = snap(con)
        assert srs.rebuild(con, 1) > 0
        assert snap(con) == before


def test_new_word_changes_memory_once_a_day(w):
    s = w.state()["session"]
    unit = s["items"][0]["unit"]
    w.answer(s, s["items"][0], "learned", True)
    a = next(i for i in kinds(s, "recall") if i["unit"] == unit)
    w.answer(s, a, "correct", True)
    first = w.card(unit)
    assert first["reps"] == 1
    w.answer(s, {**a, "id": "другая вкладка"}, "wrong", False)       # даже если план об этом не знает
    assert w.card(unit) == first


def test_day_with_nothing_due_counts_and_hides_more(w, monkeypatch):
    monkeypatch.setattr(app_module.content, "order", app_module.content.order[:5])
    w.study()
    for _ in range(40):
        w.next_day()
        s = w.state()["session"]
        if not s["items"]:
            break
        w.study()
    home = w.state()["home"]
    assert not s["items"] and s["done"]
    assert home["doneToday"] and home["streak"] > 1 and home["more"] is False


def test_extra_takes_everything_due_and_nothing_seen_today(w):
    for _ in range(10):
        w.study()
        w.next_day()
    w.next_day(30)                                                   # накопился долг
    seen = {i["unit"] for i in w.study()["items"]}
    for _ in range(9):
        if not w.state()["home"]["more"]:
            break
        x = w.c.post("/api/extra", json={}).json()["session"]
        now = {i["unit"] for i in x["items"]}
        reviews = [i for i in x["items"] if i["type"] in ("recall", "recognize") and not i.get("fresh")]
        assert not now & seen and len(reviews) <= cfg.extra_reviews
        seen |= now
        for it in x["items"]:
            w.answer(x, it, "learned" if it["type"] == "intro" else "correct", True)
        w.done(x)
    con = db.connect()
    late = {r[0] for r in con.execute("SELECT unit_id FROM cards WHERE due<?", (day_end(w.now).isoformat(),))}
    assert late <= seen                                              # всё назначенное пройдено


def test_answers_survive_a_lost_session_and_two_tabs(w):
    s = w.state()["session"]
    it = s["items"][0]
    with db.tx() as con:
        con.execute("DELETE FROM sessions")                          # базу вернули из вчерашней копии
    w.answer(s, it, "learned", True)
    w.answer(s, it, "learned", True)                                 # та же карточка из второй вкладки
    w.done(s)
    with db.tx() as con:
        assert con.execute("SELECT COUNT(*) FROM events").fetchone()[0] == 1
    assert w.card(it["unit"]) and w.state()["home"]["streak"] == 1
    assert w.state()["session"]["items"]                             # и занятие на сегодня снова есть


def test_odd_answer_does_not_block_the_queue(w):
    s = w.state()["session"]
    w.answer(s, s["items"][0], "learned", True)
    w.answer(s, s["items"][1], "wrong", False, given="ы" * 5000, duration_ms=-20)


def test_new_code_logs_old_phones_out(w):
    with db.tx() as con:
        db.set_user(con, "test")
    assert w.c.get("/api/state").status_code == 401


def test_typo_can_be_accepted_as_correct(w):
    s = w.state()["session"]
    a, b, c = kinds(s, "recall")[:3]
    for it in kinds(s, "intro")[:3]:
        w.answer(s, it, "learned", True)
    accept = lambda m: w.c.post("/api/sync", json={"messages": [{"kind": "accept", "id": uuid.uuid4().hex, "event_id": m["id"]}]})
    fields = lambda u: {k: w.card(u)[k] for k in ("stability", "reps", "lapses")}
    w.answer(s, a, "correct", True)
    typo, wrong = w.answer(s, b, "typo", True), w.answer(s, c, "wrong", False)
    assert fields(b["unit"]) != fields(a["unit"])
    for m in (typo, wrong, typo):                                    # повторная отправка ничего не портит
        assert accept(m).status_code == 200
    assert fields(a["unit"]) == fields(b["unit"]) == fields(c["unit"])
    assert [e["outcome"] for e in w.state()["session"]["events"]][-3:] == ["correct"] * 3
    undo = lambda m: w.c.post("/api/sync", json={"messages": [{"kind": "unaccept", "id": uuid.uuid4().hex, "event_id": m["id"]}]})
    for m in (typo, wrong, wrong):
        assert undo(m).status_code == 200
    assert [(e["outcome"], e["passed"]) for e in w.state()["session"]["events"]][-2:] == [("typo", True), ("wrong", False)]
    assert fields(c["unit"])["stability"] < fields(b["unit"])["stability"] < fields(a["unit"])["stability"]
    accept(typo)
    due = w.card(b["unit"])["due"]
    with db.tx() as con:
        srs.rebuild(con, 1)
    assert w.card(b["unit"])["due"] == due


def test_flag_is_saved(w):
    w.c.post("/api/sync", json={"messages": [{"kind": "flag", "id": "f1", "unit_id": "nebel", "sentence_id": "nebel.s1",
                                               "screen": "recall", "given": "Dunst", "at": w.now.isoformat()}]})
    con = db.connect()
    assert con.execute("SELECT given FROM flags").fetchone()[0] == "Dunst"
    w.c.post("/api/sync", json={"messages": [{"kind": "unflag", "id": "u1", "flag_id": "f1"}]})
    assert con.execute("SELECT COUNT(*) FROM flags").fetchone()[0] == 0


def test_simulated_months(w, capsys):
    """Девяносто дней с пропусками: нагрузка ровная, никто не забыт, новые слова идут каждый день."""
    log, seen_after = [], {}
    for day in range(90):
        if random.random() < 0.12:                            # пропустил день
            w.next_day()
            continue
        s = w.study(recall=lambda u: 0.82)
        n = {t: len(kinds(s, t)) for t in ("intro", "recall", "recognize", "aux")}
        due_new = [i for i in kinds(s, "recall") if i.get("fresh")]
        log.append((day, n["intro"], n["recall"] - len(due_new), n["recognize"], n["aux"], len(s["items"])))
        w.next_day()
    con = db.connect()
    learned = con.execute("SELECT COUNT(*) FROM units").fetchone()[0]
    assert learned == len(app_module.content.order)
    overdue = [r[0] for r in con.execute("SELECT unit_id FROM cards WHERE due < ?", ((w.now - timedelta(days=14)).isoformat(),))]
    assert not overdue, overdue
    sizes = [x[5] for x in log]
    with capsys.disabled():
        print("\nдень новых воспр поним предл всего")
        for row in log[:16] + log[20::12]:
            print("%4d %5d %5d %5d %5d %5d" % row)
        print("максимум карточек за занятие:", max(sizes))
    assert max(sizes) <= cfg.max_reviews + 2 * cfg.new_per_day + 12
