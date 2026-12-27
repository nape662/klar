"""Собирает content/units/*.yaml в content/build/content.json.

Здесь же: проверка структуры и поиск «опасных соседей» — настоящих немецких слов,
которые отличаются от ответа на одну букву (Nebel → Hebel). Их нельзя засчитать как опечатку.

    python pipeline/build.py            # собрать всё
    python pipeline/build.py --check    # только проверить
"""
import hashlib, html, json, re, sys
from multiprocessing import Pool
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
UNITS, IMAGES = ROOT / "content/units", ROOT / "content/images"
OUT, CACHE = ROOT / "content/build/content.json", ROOT / "content/build/neighbours.json"
DICT = ROOT / "pipeline/dict/de"
ROLES = {"w": "word", "p": "prep", "r": "pron", "a": "article"}
AUX_HINT = {"prep": "предлог", "pron": "местоимение", "article": "определённый артикль"}
POS = {"noun", "verb", "adj", "adv", "phrase"}
GAP = re.compile(r"\[(?:([wpra]):)?([^\]]+)\]")
ALPHABET = "abcdefghijklmnopqrstuvwxyzäöüß"


class ContentError(Exception):
    pass


def rows(text, n, where):
    out = []
    for line in (text or "").strip().splitlines():
        parts = [p.strip() for p in line.split(" | ")]
        if len(parts) not in (n if isinstance(n, tuple) else (n,)) or not all(parts):
            raise ContentError(f"{where}: ожидалось {n} части через « | »: {line!r}")
        out.append(parts)
    return out


def tokens(de, where):
    out, pos = [], 0
    for m in GAP.finditer(de):
        if m.start() > pos:
            out.append(de[pos:m.start()])
        out.append({"role": ROLES[m[1] or "w"], "answers": m[2].split("/")})
        pos = m.end()
    if pos < len(de):
        out.append(de[pos:])
    if not any(isinstance(t, dict) for t in out):
        raise ContentError(f"{where}: нет пропуска: {de!r}")
    if any(isinstance(t, str) and ("[" in t or "]" in t) for t in out):
        raise ContentError(f"{where}: незакрытая скобка: {de!r}")
    return out


def adj_forms(stems):
    out = []
    for s in stems:
        out += [s] + [s + e for e in ("e", "er", "en", "em", "es")]
    return out


def split_list(v, sep):
    return [x.strip() for x in str(v or "").split(sep) if x.strip()]


def load_unit(path):
    raw = path.read_text()
    u = yaml.safe_load(raw)
    uid = u["id"]
    if uid != path.stem:
        raise ContentError(f"{path.name}: id {uid!r} не совпадает с именем файла")
    for key in ("head", "pos", "ru", "explain", "examples", "distractors", "forms", "sentences"):
        if not u.get(key):
            raise ContentError(f"{uid}: нет поля {key}")
    if u["pos"] not in POS:
        raise ContentError(f"{uid}: неизвестная часть речи {u['pos']}")

    forms = str(u["forms"]).split()
    forms = adj_forms(forms[1:]) if forms[0] == "adj" else forms
    sentences = []
    for i, (de, hint, ru) in enumerate(rows(u["sentences"], 3, uid), 1):
        t = tokens(de, uid)
        gaps = [g for g in t if isinstance(g, dict)]
        words = [a for g in gaps if g["role"] == "word" for a in g["answers"]]
        if not words:
            raise ContentError(f"{uid}: в предложении нет пропуска для самого слова: {de!r}")
        known = {f.lower() for f in forms}
        for w in words:
            if u["pos"] in ("noun", "adj", "adv") and w.lower() not in known:
                raise ContentError(f"{uid}: форма {w!r} не указана в forms")
        sentences.append({"id": f"{uid}.s{i}", "kind": "word", "tokens": t, "hint": hint, "ru": ru})
    # У упражнения на предлог третьей частью может стоять подсказка по смыслу, если подходит не одно слово.
    for i, (de, ru, *own) in enumerate(rows(u.get("aux"), (2, 3), uid), 1):
        t = tokens(de, uid)
        roles = [g["role"] for g in t if isinstance(g, dict)]
        if "word" in roles:
            raise ContentError(f"{uid}: в aux пропущено само слово: {de!r}")
        sentences.append({"id": f"{uid}.x{i}", "kind": "aux", "tokens": t, "hint": own[0] if own else AUX_HINT[roles[0]], "ru": ru})
    if sum(s["kind"] == "word" for s in sentences) < 5:
        raise ContentError(f"{uid}: нужно хотя бы 5 предложений")
    distractors = split_list(u["distractors"], "|")
    pick = u.get("pick") or u["ru"]      # короткий перевод для выбора из четырёх
    if len(distractors) < 3 or pick in distractors:
        raise ContentError(f"{uid}: нужно минимум 3 варианта, не совпадающих с переводом")

    image = None
    meta = IMAGES / f"{uid}.json"
    if meta.exists() and (IMAGES / f"{uid}.webp").exists():
        m = json.loads(meta.read_text())
        digest = hashlib.sha1((IMAGES / f"{uid}.webp").read_bytes()).hexdigest()[:8]
        image = {"src": f"/images/{uid}.webp?v={digest}", "credit": m["credit"], "url": m["url"], "title": m["title"]}

    clean = lambda k: str(u[k]).strip() if u.get(k) else None
    return {
        "id": uid, "head": u["head"], "pos": u["pos"], "ru": u["ru"], "pick": pick,
        "formsLine": clean("forms_line"), "gov": clean("gov"), "parts": clean("parts"),
        "explain": clean("explain"), "mnemonic": clean("mnemonic"), "context": clean("context"),
        "examples": [{"de": a, "ru": b} for a, b in rows(u["examples"], 2, uid)],
        "distractors": distractors, "forms": forms, "syn": split_list(u.get("syn"), ","),
        "sentences": sentences, "image": image,
        "version": hashlib.sha1(raw.encode()).hexdigest()[:10],
    }


def edits(word):
    w = word.lower()
    cuts = [(w[:i], w[i:]) for i in range(len(w) + 1)]
    out = {a + b[1:] for a, b in cuts if b}
    out |= {a + b[1] + b[0] + b[2:] for a, b in cuts if len(b) > 1}
    out |= {a + c + b[1:] for a, b in cuts if b for c in ALPHABET}
    out |= {a + c + b for a, b in cuts for c in ALPHABET}
    out.discard(w)
    return out


_dict = None


def neighbours(word):
    global _dict
    if _dict is None:
        from spylls.hunspell import Dictionary
        _dict = Dictionary.from_files(str(DICT))
        # Составные слова отключаем: иначе словарь «узнаёт» любую бессмыслицу.
        aff = _dict.aff
        aff.COMPOUNDRULE, aff.COMPOUNDFLAG, aff.COMPOUNDBEGIN = [], None, None
        aff.COMPOUNDMIDDLE, aff.COMPOUNDEND = None, None
    return word, sorted(c for c in edits(word) if _dict.lookup(c) or _dict.lookup(c.capitalize()))


def add_neighbours(units):
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    need = sorted({a.lower() for u in units for s in u["sentences"] for g in s["tokens"]
                   if isinstance(g, dict) and g["role"] == "word" for a in g["answers"] if len(a) >= 5} - set(cache))
    if need:
        print(f"Ищу похожие слова для {len(need)} ответов…")
        with Pool() as pool:
            for i, (w, found) in enumerate(pool.imap_unordered(neighbours, need, chunksize=4), 1):
                cache[w] = found
        CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=0, sort_keys=True))
    for u in units:
        for s in u["sentences"]:
            for g in s["tokens"]:
                if isinstance(g, dict) and g["role"] == "word":
                    own = {a.lower() for a in g["answers"]}
                    g["near"] = sorted({n for a in own for n in cache.get(a, [])} - own)


LICENSES = {"CC0": "publicdomain/zero/1.0", "Public domain": "publicdomain/mark/1.0"}


def credit(u):
    """Автор, название, источник и лицензия — чего просят Creative Commons."""
    img = u["image"]
    author, lic = img["credit"].rsplit(", ", 1)
    m = re.match(r"CC (BY(?:-SA)?) ([\d.]+)(?: (\w\w))?$", lic)
    path = f"licenses/{m[1].lower()}/{m[2]}{'/' + m[3] if m[3] else ''}" if m else LICENSES.get(lic)
    if not path:
        raise ContentError(f"{u['id']}: не знаю лицензию {lic!r}")
    name = html.escape(re.sub(r"^File:|\.\w+$", "", img["title"]))
    return (f'<p>{u["head"]}: <a href="{img["url"]}">{name}</a>, {html.escape(author)}, '
            f'<a href="https://creativecommons.org/{path}/">{lic}</a></p>')


def main():
    errors, units = [], []
    for path in sorted(UNITS.glob("*.yaml")):
        try:
            units.append(load_unit(path))
        except (ContentError, KeyError, yaml.YAMLError) as e:
            errors.append(f"{path.name}: {e}")
    order_file = ROOT / "content/order.txt"
    order = [l.strip() for l in order_file.read_text().splitlines() if l.strip() and not l.startswith("#")]
    ids = {u["id"] for u in units}
    errors += [f"order.txt: нет файла для {i}" for i in order if i not in ids]
    if errors:
        sys.exit("\n".join(errors))
    n = sum(len(u["sentences"]) for u in units)
    print(f"{len(units)} слов, {n} предложений, {sum(bool(u['image']) for u in units)} фото — структура в порядке")
    if "--check" in sys.argv:
        return
    OUT.parent.mkdir(parents=True, exist_ok=True)
    add_neighbours(units)
    rank = {uid: i for i, uid in enumerate(order)}
    units.sort(key=lambda u: (rank.get(u["id"], len(rank)), u["id"]))
    credits = "".join(credit(u) for u in units if u["image"])
    (IMAGES / "authors.html").write_text(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
        f'<title>Фото</title><body style="font:17px/1.5 system-ui;margin:24px;color-scheme:light dark">{credits}'
        '<p>Снимки обрезаны и уменьшены.</p>')
    OUT.write_text(json.dumps({"units": units}, ensure_ascii=False, separators=(",", ":")))
    print(f"→ {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
