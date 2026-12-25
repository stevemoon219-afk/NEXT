"""
Dynamic 24-Hour Schedule State Machine
Maintains a per-day JSON array of time blocks, detects conflicts,
and exposes simple CRUD for the main API.
"""
import json
from datetime import date
from pathlib import Path
from sqlalchemy import create_engine, Column, String, Text
from sqlalchemy.orm import declarative_base, Session

DB_PATH = Path.home() / ".next" / "schedule.db"
DB_PATH.parent.mkdir(parents=True, exist_ok=True)
engine = create_engine(f"sqlite:///{DB_PATH}", echo=False)
Base = declarative_base()


class DaySchedule(Base):
    __tablename__ = "schedules"
    date_key   = Column(String, primary_key=True)
    blocks_json = Column(Text, default="[]")


Base.metadata.create_all(engine)

CATEGORIES = {
    "study":    "#3b82f6",
    "exercise": "#10b981",
    "work":     "#f59e0b",
    "rest":     "#8b5cf6",
    "meal":     "#f97316",
    "social":   "#ec4899",
    "task":     "#0ea5e9",
}


def _today() -> str:
    return date.today().isoformat()


def load(day: str = None) -> list:
    day = day or _today()
    with Session(engine) as s:
        row = s.get(DaySchedule, day)
        return json.loads(row.blocks_json) if row else []


def save(blocks: list, day: str = None) -> None:
    day = day or _today()
    with Session(engine) as s:
        row = s.get(DaySchedule, day)
        if not row:
            row = DaySchedule(date_key=day)
            s.add(row)
        row.blocks_json = json.dumps(blocks, ensure_ascii=False)
        s.commit()


def conflicts(blocks: list) -> list[str]:
    out = []
    srt = sorted(blocks, key=lambda b: (b.get("start", ""), b.get("end", "")))
    active: list[dict] = []
    for b in srt:
        b_start = b.get("start", "")
        active = [a for a in active if a.get("end", "") > b_start]
        for a in active:
            out.append(f"'{a['label']}' ends {a['end']} but '{b['label']}' starts {b_start}")
        active.append(b)
    return out


def add_block(label: str, start: str, end: str,
              category: str = "task", day: str = None) -> dict:
    blocks = load(day)
    base_id = f"{start}-{label[:12].replace(' ', '_')}"
    existing = {b.get("id") for b in blocks}
    bid = base_id
    n = 2
    while bid in existing:
        bid = f"{base_id}-{n}"
        n += 1
    block = {
        "id":       bid,
        "label":    label,
        "start":    start,
        "end":      end,
        "category": category,
        "color":    CATEGORIES.get(category, "#0ea5e9"),
    }
    blocks.append(block)
    blocks.sort(key=lambda b: b.get("start", ""))
    save(blocks, day)
    return {"block": block, "conflicts": conflicts(blocks)}


def remove_block(block_id: str, day: str = None) -> bool:
    blocks = load(day)
    new = [b for b in blocks if b.get("id") != block_id]
    save(new, day)
    return len(new) < len(blocks)


def replace_schedule(blocks: list, day: str = None) -> dict:
    """Overwrite entire day with a new block list."""
    blocks.sort(key=lambda b: b.get("start", ""))
    save(blocks, day)
    return {"blocks": blocks, "conflicts": conflicts(blocks)}


def clear(day: str = None) -> None:
    save([], day)
