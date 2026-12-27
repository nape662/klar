"""Фотографии с Wikimedia Commons (только свободные лицензии).

    python pipeline/images.py search nebel ufer    # кандидаты → content/candidates/<слово>/ и общий лист sheet.jpg
    python pipeline/images.py pick nebel 3         # выбрать кандидата №3
Запрос берётся из поля image в YAML.
"""
import io, json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path

import yaml
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent
IMAGES = ROOT / "content/images"
CAND = ROOT / "content/candidates"
FREE = re.compile(r"^(cc0|cc by(-sa)? \d|public domain|pd)", re.I)
N = 10


def get(url, tries=4):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "klar-vocab-images/1.0 (personal, low volume)"})
            return urllib.request.urlopen(req, timeout=25).read()
        except urllib.error.HTTPError as e:
            if e.code != 429 or k == tries - 1:
                raise
            time.sleep(3 * (k + 1))


def strip(html):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html or "")).strip()


def search(uid):
    unit = yaml.safe_load((ROOT / f"content/units/{uid}.yaml").read_text())
    # Category:… надёжнее поиска: поиск Commons часто перегружен.
    want = unit["image"]
    source = ({"generator": "categorymembers", "gcmtitle": want, "gcmtype": "file", "gcmlimit": 60}
              if want.startswith("Category:") else
              {"generator": "search", "gsrnamespace": 6, "gsrlimit": 30, "gsrsearch": want + " filetype:bitmap"})
    q = urllib.parse.urlencode({
        "action": "query", "format": "json", **source, "prop": "imageinfo",
        "iiprop": "url|size|extmetadata", "iiextmetadatafilter": "LicenseShortName|Artist", "iiurlwidth": 960})
    for k in range(8):
        reply = json.loads(get("https://commons.wikimedia.org/w/api.php?" + q))
        if "error" not in reply:
            break
        print(f"  {uid}: {reply['error']['code']}, жду…", flush=True)
        time.sleep(10 * (k + 1))
    pages = reply.get("query", {}).get("pages", {})
    folder = CAND / uid
    folder.mkdir(parents=True, exist_ok=True)
    found = []
    for p in sorted(pages.values(), key=lambda p: p.get("index", 0)):
        info = (p.get("imageinfo") or [None])[0]
        if not info:
            continue
        m = info["extmetadata"]
        lic = m.get("LicenseShortName", {}).get("value", "")
        if not FREE.match(lic) or info["width"] < 1000 or not 1.1 < info["width"] / info["height"] < 2.2:
            continue
        try:
            img = Image.open(io.BytesIO(get(info["thumburl"]))).convert("RGB")
        except Exception as e:
            print("  пропуск:", e)
            continue
        i = len(found) + 1
        img.save(folder / f"{i}.jpg", quality=92)
        author = strip(m.get("Artist", {}).get("value")) or "автор неизвестен"
        found.append({"credit": f"{author[:60]}, {lic}", "url": info["descriptionurl"], "title": p["title"]})
        time.sleep(0.3)
        if i == N:
            break
    (folder / "meta.json").write_text(json.dumps(found, ensure_ascii=False, indent=1))
    print(uid, len(found))


def sheet(uids):
    w, h = 240, 160
    out = Image.new("RGB", (w * N, h * len(uids)), "white")
    d = ImageDraw.Draw(out)
    for r, uid in enumerate(uids):
        for c in range(N):
            f = CAND / uid / f"{c + 1}.jpg"
            if f.exists():
                out.paste(ImageOps.fit(Image.open(f), (w, h)), (c * w, r * h))
                d.text((c * w + 6, r * h + 4), f"{uid} {c + 1}", fill="yellow", stroke_width=2, stroke_fill="black")
    out.save(CAND / "sheet.jpg", quality=85)


def pick(uid, n):
    meta = json.loads((CAND / uid / "meta.json").read_text())[n - 1]
    ImageOps.fit(Image.open(CAND / uid / f"{n}.jpg"), (900, 600)).save(IMAGES / f"{uid}.webp", quality=80)
    (IMAGES / f"{uid}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    print(uid, "←", meta["title"])


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "search":
        for u in sys.argv[2:]:
            search(u)
        sheet(sys.argv[2:])
    elif len(sys.argv) == 4 and sys.argv[1] == "pick":
        pick(sys.argv[2], int(sys.argv[3]))
    else:
        sys.exit(__doc__)
