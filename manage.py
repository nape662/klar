#!/usr/bin/env python3
"""Хозяйство Klar.

  manage.py user ИМЯ        завести ученика или выдать ему новый код входа
  manage.py flags [--all]   что ученик отметил как «непонятно»
  manage.py resolve ID|all  пометить отметки разобранными
  manage.py report          как идут дела: дни, точность, трудные слова
  manage.py export          вся история ответов в JSONL
  manage.py backup          копия базы в data/backup (хранятся 30 последних)
  manage.py rebuild         пересчитать память FSRS из истории
"""
import json
import os
import sqlite3
import sys
from urllib.parse import quote

from server import db, srs
from server.config import DATA, utcnow
from server.content import Content


def text(content, sid):
    for s in content.units.get((sid or "").split(".")[0], {}).get("sentences", []):
        if s["id"] == sid:
            return "".join(t if isinstance(t, str) else f"[{t['answers'][0]}]" for t in s["tokens"])
    return "—"


def main(args):
    db.init()
    cmd = args[0] if args else ""
    with db.tx() as con:
        if cmd == "user" and len(args) == 2:
            code = db.set_user(con, args[1])
            print(f"Код для входа ({args[1]}): {code}")
            if url := os.environ.get("KLAR_URL"):
                print(f"Ссылка, которая входит сама: {url}/#k={quote(code)}")
            print("Сохрани сейчас: в базе лежит только хеш. Повторный вызов выдаст новый код.")
        elif cmd == "flags":
            content = Content()
            where = "" if "--all" in args else "WHERE resolved_at IS NULL"
            rows = con.execute(f"SELECT * FROM flags {where} ORDER BY created_at").fetchall()
            for f in rows:
                changed = f["content_version"] != content.units.get(f["unit_id"], {}).get("version")
                print(f"\n{f['id'][:8]}  {f['created_at'][:16]}  {f['unit_id']}  ({f['screen']})"
                      f"{'  карточку с тех пор правили' if changed else ''}")
                print(f"  {text(content, f['sentence_id'])}")
                if f["given"]:
                    print(f"  ответ: {f['given']!r} → {f['outcome']}")
            print(f"\nВсего: {len(rows)}")
            typos = con.execute("SELECT given, expected, COUNT(*) n FROM events WHERE detail LIKE '%\"was\": \"%' "
                                "GROUP BY 1, 2 ORDER BY n DESC").fetchall()
            if typos:
                print("\nЗасчитано вручную:")
            for t in typos:
                print(f"  {t['given']} (в карточке {t['expected']}), раз: {t['n']}")
        elif cmd == "resolve" and len(args) == 2:
            n = con.execute("UPDATE flags SET resolved_at=? WHERE resolved_at IS NULL AND (?='all' OR id LIKE ?||'%')",
                            (utcnow().isoformat(), args[1], args[1])).rowcount
            print(f"Разобрано: {n}")
        elif cmd == "backup":
            folder = DATA / "backup"
            folder.mkdir(exist_ok=True)
            with sqlite3.connect(folder / f"klar-{utcnow():%Y-%m-%d}.db") as copy:
                sqlite3.connect(DATA / "klar.db").backup(copy)
            for old in sorted(folder.glob("klar-*.db"))[:-30]:
                old.unlink()
        elif cmd == "report":
            for u in con.execute("SELECT * FROM users").fetchall():
                print(f"\n== {u['name']} ==")
                for r in con.execute(
                        "SELECT s.day, COUNT(e.id) n, ROUND(100.0*AVG(CASE WHEN e.attempt=0 AND e.type<>'intro' THEN e.passed END)) acc, "
                        "SUM(e.type='intro') new, ROUND(SUM(MIN(e.duration_ms,60000))/60000.0,1) min, MAX(s.completed_at IS NOT NULL) done "
                        "FROM sessions s JOIN events e ON e.session_id=s.id WHERE s.user_id=? GROUP BY s.day ORDER BY s.day DESC LIMIT 14", (u["id"],)):
                    print(f"{r['day']}  {'✓' if r['done'] else '…'}  новых {r['new']:>2}  ответов {r['n']:>3}  точность {r['acc'] or 0:.0f}%  {r['min']} мин")
                own = con.execute(
                    "SELECT AVG(passed) a, COUNT(*) n FROM events WHERE user_id=? AND type='recall' AND rating IS NOT NULL "
                    "AND card_before LIKE '%\"last_review\": \"%'", (u["id"],)).fetchone()
                if own["n"]:
                    print(f"Вспоминает сам, по уже знакомым словам: {100 * own['a']:.0f}% из {own['n']}")
                hard = con.execute(
                    "SELECT unit_id, SUM(rating=1) bad, COUNT(rating) n, GROUP_CONCAT(DISTINCT CASE WHEN passed=0 THEN given END) wrong "
                    "FROM events WHERE user_id=? AND rating IS NOT NULL GROUP BY unit_id HAVING bad>0 ORDER BY bad DESC LIMIT 12", (u["id"],)).fetchall()
                if hard:
                    print("Трудные слова:")
                for r in hard:
                    print(f"  {r['unit_id']:<20} ошибок {r['bad']} из {r['n']}   писал: {r['wrong'] or '—'}")
        elif cmd == "export":
            for r in con.execute("SELECT * FROM events ORDER BY seq"):
                print(json.dumps(dict(r), ensure_ascii=False))
        elif cmd == "rebuild":
            for u in con.execute("SELECT * FROM users").fetchall():
                print(f"{u['name']}: пересчитано {srs.rebuild(con, u['id'])} событий")
        else:
            sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
