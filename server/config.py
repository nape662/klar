import os
import tomllib
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("KLAR_DATA", ROOT / "data"))
CONTENT = Path(os.environ.get("KLAR_CONTENT", ROOT / "content/build/content.json"))
IMAGES = ROOT / "content/images"
WEB = ROOT / "web/dist"
SECURE_COOKIE = os.environ.get("KLAR_INSECURE") != "1"

cfg = SimpleNamespace(**tomllib.loads((ROOT / "config.toml").read_text()))
TZ = ZoneInfo(cfg.timezone)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def study_day(now: datetime) -> date:
    """Учебный день начинается не в полночь, а в day_starts_at."""
    return (now.astimezone(TZ) - timedelta(hours=cfg.day_starts_at)).date()


def day_end(now: datetime) -> datetime:
    nxt = study_day(now) + timedelta(days=1)
    return datetime.combine(nxt, time(cfg.day_starts_at), TZ).astimezone(timezone.utc)
