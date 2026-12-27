import json
import time
import uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import Cookie, Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import AwareDatetime, BaseModel, BeforeValidator, Field

from . import db, srs
from .config import IMAGES, SECURE_COOKIE, WEB, study_day, utcnow
from .content import Content
from .planner import Planner

COOKIE = "klar"
YEAR = 60 * 60 * 24 * 400     # браузеры всё равно режут до 400 дней; продлеваем при каждом заходе

content: Content


@asynccontextmanager
async def lifespan(_):
    global content
    db.init()
    content = Content()
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


# --- вход -------------------------------------------------------------------

attempts: dict[str, deque] = defaultdict(deque)


def throttle(ip: str, limit=10, window=600):
    q, now = attempts[ip], time.monotonic()
    while q and q[0] < now - window:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(429, "Слишком много попыток. Подожди десять минут.")
    q.append(now)


def set_cookie(res: Response, token: str):
    res.set_cookie(COOKIE, token, max_age=YEAR, httponly=True, secure=SECURE_COOKIE, samesite="lax")


def current_user(klar: str | None = Cookie(None)) -> int:
    con = db.connect()
    try:
        user = db.user_for(con, klar)
    finally:
        con.close()
    if not user:
        raise HTTPException(401)
    return user["id"]


class Login(BaseModel):
    code: str = Field(max_length=100)


@app.post("/api/login")
def login(body: Login, request: Request, res: Response):
    ip = request.client.host if request.client else "?"
    throttle(ip)
    with db.tx() as con:
        token = db.login(con, body.code)
    if not token:
        raise HTTPException(403, "Код не подошёл")
    attempts.pop(ip, None)
    set_cookie(res, token)
    return {"ok": True}


# --- состояние ----------------------------------------------------------------

LEVELS = (("fog", 0), ("haze", 7), ("clear", 30))      # дней устойчивости памяти


def level(stability):
    return [name for name, days in LEVELS if (stability or 0) >= days][-1]


def words(con, uid):
    rows = con.execute(
        "SELECT u.unit_id, u.status, u.introduced_at, c.stability FROM units u "
        "LEFT JOIN cards c ON c.user_id=u.user_id AND c.unit_id=u.unit_id AND c.skill='recall' "
        "WHERE u.user_id=? ORDER BY u.introduced_at DESC, u.rowid DESC", (uid,)).fetchall()
    return [{"id": r["unit_id"], "head": content.units[r["unit_id"]]["head"], "ru": content.units[r["unit_id"]]["ru"],
             "level": level(r["stability"]), "check": r["status"] == "known"}
            for r in rows if content.has(r["unit_id"])]


def streaks(days: set[date], today: date):
    def run(end):
        n = 0
        while end - timedelta(days=n) in days:
            n += 1
        return n
    current = run(today) or run(today - timedelta(days=1))
    return current, max((run(d) for d in days), default=0)


def home(con, uid, now):
    today = study_day(now)
    days = {date.fromisoformat(r[0]) for r in con.execute(
        "SELECT DISTINCT day FROM sessions WHERE user_id=? AND completed_at IS NOT NULL", (uid,))}
    current, best = streaks(days, today)
    ws = words(con, uid)
    return {
        "streak": current, "best": best, "doneToday": today in days, "words": len(ws),
        "left": len(content.order) - len(ws), "more": Planner(con, content, uid, now).has_extra(),
    }


EVENT_FIELDS = ("id", "session_id", "item_id", "type", "unit_id", "sentence_id", "attempt", "shown_at",
                "answered_at", "duration_ms", "outcome", "passed", "given", "expected", "content_version")


def session_json(con, uid, row):
    plan = json.loads(row["plan"])
    # Слова могли исчезнуть из базы после её обновления — такие карточки просто пропускаем.
    ok = lambda i: content.has(i["unit"]) and (i["type"] not in ("recall", "aux") or i["sentences"])
    valid = {s["id"] for u in {i["unit"] for i in srs.all_items(plan)} if content.has(u) for s in content.units[u]["sentences"]}
    for i in srs.all_items(plan):
        if "sentences" in i:
            i["sentences"] = [s for s in i["sentences"] if s in valid]
    items = [i for i in plan["items"] if ok(i)]
    spares = [g for g in plan["spares"] if all(ok(i) for i in g)]
    units = sorted({i["unit"] for i in items} | {i["unit"] for g in spares for i in g})
    typos = {r["unit_id"]: r["given"] for r in con.execute(
        "SELECT unit_id, given FROM events WHERE seq IN (SELECT MAX(seq) FROM events "
        "WHERE user_id=? AND type='recall' AND outcome='typo' AND session_id<>? GROUP BY unit_id)", (uid, row["id"]))}
    events = [{k: e[k] for k in EVENT_FIELDS} | {"passed": bool(e["passed"]), "detail": json.loads(e["detail"] or "null")}
              for e in con.execute("SELECT * FROM events WHERE session_id=? ORDER BY seq", (row["id"],))]
    return {"id": row["id"], "kind": row["kind"], "day": row["day"], "done": row["completed_at"] is not None,
            "items": items, "spares": spares, "events": events,
            "typos": {u: typos[u] for u in units if u in typos},
            "units": {u: content.units[u] for u in units}}


def create_session(con, uid, kind, now):
    """Если на сегодня ничего не назначено, занятие сразу считается сделанным: серия не рвётся."""
    planner = Planner(con, content, uid, now)
    plan = planner.daily() if kind == "daily" else planner.extra()
    sid = uuid.uuid4().hex
    con.execute("INSERT INTO sessions(id, user_id, day, kind, plan, created_at, completed_at) VALUES(?,?,?,?,?,?,?)",
                (sid, uid, study_day(now).isoformat(), kind, json.dumps(plan, ensure_ascii=False), now.isoformat(),
                 None if plan["items"] else now.isoformat()))
    return con.execute("SELECT * FROM sessions WHERE id=?", (sid,)).fetchone()


def state(con, uid, now):
    """Занятие на сегодня создаётся при первом заходе и дальше не меняется, откуда бы ни открыли."""
    row = con.execute("SELECT * FROM sessions WHERE user_id=? AND day=? AND kind<>'restored' "
                      "ORDER BY completed_at IS NOT NULL, created_at DESC LIMIT 1",
                      (uid, study_day(now).isoformat())).fetchone()
    row = row or create_session(con, uid, "daily", now)
    return {"home": home(con, uid, now), "session": session_json(con, uid, row)}


@app.get("/api/state")
def get_state(res: Response, uid: int = Depends(current_user), klar: str = Cookie()):
    set_cookie(res, klar)
    with db.tx() as con:
        return state(con, uid, utcnow())


@app.post("/api/extra")
def extra(uid: int = Depends(current_user)):
    now = utcnow()
    with db.tx() as con:
        day = study_day(now).isoformat()
        unfinished = con.execute("SELECT 1 FROM sessions WHERE user_id=? AND day=? AND completed_at IS NULL AND kind<>'restored'",
                                 (uid, day)).fetchone()
        if not unfinished:
            create_session(con, uid, "extra", now)
        return state(con, uid, now)


# --- ответы -------------------------------------------------------------------

# Один негодный ответ не должен запирать всю очередь на телефоне: длинное обрезаем, время вспять считаем нулём.
Text = Annotated[str | None, BeforeValidator(lambda v: v[:500] if isinstance(v, str) else v)]
Millis = Annotated[int, BeforeValidator(lambda v: max(0, v) if isinstance(v, (int, float)) else v)]


class Answer(BaseModel):
    kind: Literal["answer"]
    id: str = Field(max_length=64)
    session_id: str
    item_id: str
    type: Literal["intro", "recall", "recognize", "aux"]
    unit_id: str
    sentence_id: str | None = None
    attempt: int = Field(ge=0)
    shown_at: AwareDatetime
    answered_at: AwareDatetime
    duration_ms: Millis
    outcome: Literal["correct", "helped", "typo", "form", "gov", "wrong", "gaveup", "learned", "known"]
    passed: bool
    given: Text = None
    expected: Text = None
    detail: Any = None
    content_version: str | None = None


class Done(BaseModel):
    kind: Literal["done"]
    id: str
    session_id: str
    at: AwareDatetime


class Accept(BaseModel):
    """«Засчитать как верное»: проверка увидела опечатку там, где её нет. unaccept — отмена."""
    kind: Literal["accept", "unaccept"]
    id: str
    event_id: str


class Flag(BaseModel):
    kind: Literal["flag"]
    id: str = Field(max_length=64)
    unit_id: str
    sentence_id: str | None = None
    screen: str = Field(max_length=40)
    given: Text = None
    outcome: str | None = None
    content_version: str | None = None
    at: AwareDatetime


class Unflag(BaseModel):
    kind: Literal["unflag"]
    id: str
    flag_id: str


class Sync(BaseModel):
    messages: list[Answer | Done | Accept | Flag | Unflag] = Field(max_length=500)


def find_plan(con, uid, sid, at):
    """План занятия. Если базу восстановили из вчерашней копии и занятия в ней нет, ответы всё равно сохраняем."""
    row = con.execute("SELECT user_id, plan FROM sessions WHERE id=?", (sid,)).fetchone()
    if row:
        return json.loads(row["plan"]) if row["user_id"] == uid else None
    plan = {"items": [], "spares": []}
    con.execute("INSERT INTO sessions(id, user_id, day, kind, plan, created_at) VALUES(?,?,?,'restored',?,?)",
                (sid, uid, study_day(at).isoformat(), json.dumps(plan), at.isoformat()))
    return plan


def save_answer(con, uid, a: Answer):
    plan = find_plan(con, uid, a.session_id, a.answered_at)
    if plan is None:
        return
    e = a.model_dump(mode="json") | {"detail": json.dumps(a.detail, ensure_ascii=False) if a.detail else None}
    cols = [*EVENT_FIELDS, "detail"]
    new = con.execute(
        f"INSERT OR IGNORE INTO events(user_id, received_at, {','.join(cols)}) VALUES(?,?,{','.join('?' * len(cols))})",
        (uid, utcnow().isoformat(), *(e[c] for c in cols))).rowcount
    if not new:
        return      # уже получали: телефон повторил отправку после обрыва связи
    items = {i["id"]: i for i in srs.all_items(plan)}
    rating, before, after = srs.apply(con, uid, e, items.get(a.item_id, srs.fallback_item(a.item_id)))
    if after:
        con.execute("UPDATE events SET rating=?, card_before=?, card_after=? WHERE id=?", (rating, before, after, a.id))


def accept_answer(con, uid, event_id):
    row = con.execute("SELECT * FROM events WHERE id=? AND user_id=? AND type IN ('recall','aux') "
                      "AND outcome IN ('typo','wrong','form','gov','helped')",
                      (event_id, uid)).fetchone()
    if not row:
        return
    detail = json.loads(row["detail"] or "null")
    detail = (detail if isinstance(detail, dict) else {"detail": detail}) | {"was": row["outcome"], "was_passed": row["passed"]}
    change_outcome(con, uid, row, "correct", 1, detail)


def unaccept_answer(con, uid, event_id):
    row = con.execute("SELECT * FROM events WHERE id=? AND user_id=? AND outcome='correct'", (event_id, uid)).fetchone()
    detail = json.loads(row["detail"] or "null") if row else None
    if not isinstance(detail, dict) or "was" not in detail:
        return
    was = detail.pop("was")
    passed = detail.pop("was_passed", int(was != "wrong"))
    change_outcome(con, uid, row, was, passed, detail["detail"] if detail.keys() == {"detail"} else detail)


def change_outcome(con, uid, row, outcome, passed, detail):
    """Меняет исход ответа и пересчитывает память так, будто он был таким сразу."""
    e = dict(row) | {"outcome": outcome, "passed": passed}
    con.execute("UPDATE events SET outcome=?, passed=?, detail=? WHERE id=?",
                (outcome, passed, json.dumps(detail, ensure_ascii=False) if detail else None, row["id"]))
    plan = json.loads(con.execute("SELECT plan FROM sessions WHERE id=?", (row["session_id"],)).fetchone()["plan"])
    items = {i["id"]: i for i in srs.all_items(plan)}
    if srs.undo(con, uid, row):
        rating, before, after = srs.apply(con, uid, e, items.get(row["item_id"], srs.fallback_item(row["item_id"])))
        con.execute("UPDATE events SET rating=?, card_before=?, card_after=? WHERE id=?", (rating, before, after, row["id"]))


@app.post("/api/sync")
def sync(body: Sync, uid: int = Depends(current_user)):
    with db.tx() as con:
        for m in body.messages:
            if m.kind == "answer":
                save_answer(con, uid, m)
            elif m.kind == "accept":
                accept_answer(con, uid, m.event_id)
            elif m.kind == "unaccept":
                unaccept_answer(con, uid, m.event_id)
            elif m.kind == "unflag":
                con.execute("DELETE FROM flags WHERE id=? AND user_id=? AND resolved_at IS NULL", (m.flag_id, uid))
            elif m.kind == "done":
                find_plan(con, uid, m.session_id, m.at)
                con.execute("UPDATE sessions SET completed_at=COALESCE(completed_at, ?) WHERE id=? AND user_id=?",
                            (m.at.isoformat(), m.session_id, uid))
            else:
                con.execute("INSERT OR IGNORE INTO flags VALUES(?,?,?,?,?,?,?,?,?,NULL)",
                            (m.id, uid, m.unit_id, m.sentence_id, m.screen, m.given, m.outcome,
                             m.content_version, m.at.isoformat()))
        return {"home": home(con, uid, utcnow())}


# --- мои слова ----------------------------------------------------------------

@app.get("/api/words")
def get_words(uid: int = Depends(current_user)):
    con = db.connect()
    try:
        return {"words": words(con, uid), "left": home(con, uid, utcnow())["left"]}
    finally:
        con.close()


@app.get("/api/unit/{unit_id}")
def get_unit(unit_id: str, uid: int = Depends(current_user)):
    if not content.has(unit_id):
        raise HTTPException(404)
    return content.units[unit_id]


# --- статика --------------------------------------------------------------------

@app.get("/api/{path:path}")
def no_such_api(path: str):
    raise HTTPException(404)


@app.exception_handler(HTTPException)
async def http_error(_, e: HTTPException):
    return JSONResponse({"error": e.detail}, e.status_code)


IMAGES.mkdir(parents=True, exist_ok=True)
app.mount("/images", StaticFiles(directory=IMAGES), name="images")


@app.get("/{path:path}")
def spa(path: str):
    file = (WEB / path).resolve()
    if path and file.is_file() and file.is_relative_to(WEB.resolve()):
        forever = path.startswith("assets/")
        return FileResponse(file, headers={"Cache-Control": "public, max-age=31536000, immutable" if forever else "no-cache"})
    if "." in path.rsplit("/", 1)[-1]:
        raise HTTPException(404)
    return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-cache"})
