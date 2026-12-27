"""Официальный список Goethe B1: скачивает wortliste.pdf и разбирает в words.tsv (слово, примеры).

Список принадлежит Goethe-Institut, поэтому в репозиторий не входит.

    python pipeline/goethe.py               # разобрать PDF заново
    python pipeline/goethe.py Frist Antrag  # показать слово и его примеры
"""
import re, sys, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent / "goethe-b1"
TSV = HERE / "words.tsv"
URL = "https://www.goethe.de/pro/relaunch/prf/de/Goethe-Zertifikat_B1_Wortliste.pdf"


def join(parts):
    out = ""
    for p in parts:
        out = out[:-1] + p if out.endswith("-") and p[:1].islower() else f"{out} {p}".strip()
    return re.sub(r"\s+", " ", out)


def parse():
    import pymupdf
    if not (HERE / "wortliste.pdf").exists():
        HERE.mkdir(exist_ok=True)
        urllib.request.urlretrieve(URL, HERE / "wortliste.pdf")
    entries = []
    for page in pymupdf.open(HERE / "wortliste.pdf"):
        if page.number < 15:
            continue
        lines = []
        for b in page.get_text("dict")["blocks"]:
            for l in b.get("lines", []):
                s = "".join(x["text"] for x in l["spans"]).replace("\xad", "").strip()
                if s and "Bold" not in l["spans"][0]["font"]:
                    lines.append((l["bbox"][0], l["bbox"][1], s))
        left = min((x for x, _, _ in lines), default=0)
        for lo, mid, hi in ((25, 128, 300), (300, 405, 600)):
            heads = sorted((round(y), x, s) for x, y, s in lines if lo <= x < mid)
            texts = sorted((round(y), x, s) for x, y, s in lines if mid <= x < hi)
            groups = []                                    # строки одного слова идут вплотную
            for y, x, s in heads:
                if groups and y - groups[-1][1] <= 2:
                    groups[-1][2][-1] += " " + s
                    groups[-1][1] = y
                elif groups and (groups[-1][2][-1].endswith(",") or groups[-1][2][-1].endswith("-") and "," in "".join(groups[-1][2])
                                 or re.match(r"(hat|ist) |[a-zäöü]{2,6}, ", s)):
                    groups[-1][2].append(s)
                    groups[-1][1] = y
                else:
                    groups.append([y, y, [s]])
            for i, (y, _, hs) in enumerate(groups):
                end = groups[i + 1][0] - 2 if i + 1 < len(groups) else 10_000
                entries.append((join(hs), join([s for ty, _, s in texts if y - 2 <= ty < end]), page.number + 1))
    TSV.write_text("".join(f"{h}\t{e}\t{p}\n" for h, e, p in entries))
    print(len(entries), "строк →", TSV)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        parse()
    else:
        rows = [l.split("\t") for l in TSV.read_text().splitlines()]
        for w in sys.argv[1:]:
            hit = [r for r in rows if re.search(rf"(^|[\s(/]){re.escape(w)}", r[0])]
            print(f"{w}:", *(f"{h} — {e} (с. {p})" for h, e, p in hit) if hit else ["нет в списке"], sep="\n  ")
