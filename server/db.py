import hashlib
import secrets
import sqlite3
from contextlib import contextmanager

from .config import DATA, utcnow

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, code_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL);

-- Какие слова уже показаны ученику.
CREATE TABLE IF NOT EXISTS units(
  user_id INTEGER NOT NULL, unit_id TEXT NOT NULL,
  status TEXT NOT NULL,              -- learning | known (отмечено «уже знаю», ждёт проверки)
  introduced_at TEXT NOT NULL, PRIMARY KEY(user_id, unit_id));

-- Память: отдельная карточка FSRS на каждый навык. Кэш: полностью восстанавливается из events.
CREATE TABLE IF NOT EXISTS cards(
  user_id INTEGER NOT NULL, unit_id TEXT NOT NULL,
  skill TEXT NOT NULL,               -- recall (RU→DE) | recognize (DE→RU)
  fsrs TEXT NOT NULL, due TEXT NOT NULL, stability REAL, last_review TEXT,
  reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, unit_id, skill));

CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, day TEXT NOT NULL,
  kind TEXT NOT NULL,                -- daily | extra | restored (ответы пришли, а занятия в базе нет)
  plan TEXT NOT NULL, created_at TEXT NOT NULL, completed_at TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS one_daily ON sessions(user_id, day) WHERE kind = 'daily';

-- Полная история. Ничего не удаляется; «Засчитать как верное» меняет outcome, прежний остаётся в detail.was.
CREATE TABLE IF NOT EXISTS events(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL, session_id TEXT NOT NULL, item_id TEXT NOT NULL,
  type TEXT NOT NULL,                -- intro | recall | recognize | aux
  unit_id TEXT NOT NULL, sentence_id TEXT, attempt INTEGER NOT NULL,
  shown_at TEXT NOT NULL, answered_at TEXT NOT NULL, duration_ms INTEGER NOT NULL,
  outcome TEXT NOT NULL, passed INTEGER NOT NULL,
  given TEXT, expected TEXT, detail TEXT,
  rating INTEGER,                    -- оценка FSRS; NULL — ответ не влиял на память
  card_before TEXT, card_after TEXT,
  content_version TEXT, received_at TEXT NOT NULL);
-- Две открытые вкладки не могут ответить на одну карточку дважды.
CREATE UNIQUE INDEX IF NOT EXISTS events_once ON events(session_id, item_id, attempt);
CREATE INDEX IF NOT EXISTS events_unit ON events(user_id, unit_id, seq);
CREATE INDEX IF NOT EXISTS events_session ON events(session_id, seq);

CREATE TABLE IF NOT EXISTS flags(
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, unit_id TEXT NOT NULL, sentence_id TEXT,
  screen TEXT NOT NULL, given TEXT, outcome TEXT, content_version TEXT,
  created_at TEXT NOT NULL, resolved_at TEXT);
"""


def connect() -> sqlite3.Connection:
    DATA.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DATA / "klar.db", timeout=10, isolation_level=None, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    return con


def init():
    con = connect()
    con.executescript(SCHEMA)
    con.close()


@contextmanager
def tx():
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        yield con
        con.execute("COMMIT")
    except BaseException:
        if con.in_transaction:
            con.execute("ROLLBACK")
        raise
    finally:
        con.close()


# --- вход -----------------------------------------------------------------

def digest(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def normalize_code(code: str) -> str:
    return "".join(c for c in code.lower() if c.isalnum())


CODE_WORDS = ("apfel birne brot tisch regen sonne wolke fisch vogel garten hafen insel kaffee lampe "
              "mantel nadel ofen pilz quark ring salz tasse uhr wald zug berg blume feder honig kirsche").split()


def new_code() -> str:
    """Три слова и четыре цифры: легко набрать с телефона, тяжело угадать."""
    return "-".join([*(secrets.choice(CODE_WORDS) for _ in range(3)), f"{secrets.randbelow(10000):04d}"])


def set_user(con, name: str) -> str:
    code = new_code()
    con.execute(
        "INSERT INTO users(name, code_hash, created_at) VALUES(?,?,?) "
        "ON CONFLICT(name) DO UPDATE SET code_hash=excluded.code_hash",
        (name, digest(normalize_code(code)), utcnow().isoformat()))
    # Новый код — старые телефоны выходят: так отзывается потерянная ссылка.
    con.execute("DELETE FROM tokens WHERE user_id=(SELECT id FROM users WHERE name=?)", (name,))
    return code


def login(con, code: str) -> str | None:
    row = con.execute("SELECT id FROM users WHERE code_hash=?", (digest(normalize_code(code)),)).fetchone()
    if not row:
        return None
    token = secrets.token_urlsafe(32)
    con.execute("INSERT INTO tokens VALUES(?,?,?)", (digest(token), row["id"], utcnow().isoformat()))
    return token


def user_for(con, token: str | None):
    if not token:
        return None
    return con.execute("SELECT u.* FROM tokens t JOIN users u ON u.id=t.user_id WHERE token_hash=?",
                       (digest(token),)).fetchone()
