"""
What Steve has shown he can do: evidence, never labels. ~/.next/learner.db
docs/overlay-spec.md section 6, "Learner model".
"""
import json
import os
import re
from datetime import date, datetime, timedelta

from sqlalchemy import Column, Float, Integer, String, Text, create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

os.makedirs(os.path.expanduser("~/.next"), exist_ok=True)
DB_PATH = os.path.expanduser("~/.next/learner.db")
engine  = create_engine(f"sqlite:///{DB_PATH}", connect_args={"check_same_thread": False})
Session = sessionmaker(bind=engine)
Base    = declarative_base()

REVIEW_DAYS = {1: 1, 2: 3, 3: 7, 4: 16, 5: 35}
RECENT_DAYS = 14            # a result this fresh means no diagnosis is needed
DUE_AT_ONCE = 3


class Concept(Base):
    __tablename__ = "concepts"
    id = Column(String, primary_key=True)
    name = Column(Text)
    subject = Column(Text)
    prerequisites_json = Column(Text)
    box = Column(Integer, default=0)
    next_review = Column(Text)
    last_seen = Column(Text)


class Evidence(Base):
    __tablename__ = "evidence"
    id = Column(Integer, primary_key=True)
    concept_id = Column(Text)
    ts = Column(Text)
    lesson_id = Column(Text)
    problem = Column(Text)
    answer = Column(Text)
    grade = Column(Text)
    hints_used = Column(Integer)
    misconception = Column(Text)
    minutes = Column(Float)


class Lesson(Base):
    __tablename__ = "lessons"
    id = Column(String, primary_key=True)
    topic = Column(Text)
    mode = Column(Text)
    step = Column(Text)
    state_json = Column(Text)
    started = Column(Text)
    ended = Column(Text)


Base.metadata.create_all(engine)


def now() -> datetime:
    return datetime.now()


def concept_id(text: str) -> str:
    return re.sub(r"[^\w]+", "_", str(text).lower()).strip("_")[:60] or "topic"


# ── Lessons ───────────────────────────────────────────────────────────────────

def save_lesson(s: dict):
    with Session() as db:
        db.merge(Lesson(id=s["id"], topic=s["topic"], mode=s["mode"], step=s["step"],
                        state_json=json.dumps(s, ensure_ascii=False), started=s["started"], ended=s.get("ended")))
        db.commit()


def load_lesson(lesson_id: str) -> dict | None:
    with Session() as db:
        row = db.get(Lesson, lesson_id)
        return json.loads(row.state_json) if row else None


def recent_lessons(n: int = 8) -> list[dict]:
    with Session() as db:
        rows = db.query(Lesson).order_by(Lesson.started.desc()).limit(n).all()
        return [{"id": r.id, "topic": r.topic, "mode": r.mode, "step": r.step, "started": r.started, "ended": r.ended} for r in rows]


# ── Evidence and the review schedule ──────────────────────────────────────────

def add_evidence(concept: dict, **row) -> int:
    """Store one graded answer. The concept appears with its first evidence."""
    ts = now().isoformat(timespec="seconds")
    with Session() as db:
        c = db.get(Concept, concept["id"]) or Concept(id=concept["id"], box=0)
        c.name, c.subject, c.last_seen = concept["name"], concept["subject"], ts
        c.prerequisites_json = json.dumps(concept.get("prerequisites") or [], ensure_ascii=False)
        db.add(c)
        e = Evidence(concept_id=concept["id"], ts=ts, **row)
        db.add(e)
        db.commit()
        return e.id


def change_grade(evidence_id: int, grade: str, misconception: str | None):
    """NEXT was wrong about an answer: the record says what is true."""
    with Session() as db:
        if (e := db.get(Evidence, evidence_id)):
            e.grade, e.misconception = grade, misconception
            db.commit()


def schedule(concept: str, result: str) -> str | None:
    """result: "clean" (correct, no hints), "helped" (correct with hints) or "wrong". Returns the review date."""
    with Session() as db:
        c = db.get(Concept, concept)
        if c is None:
            return None
        box, days = c.box or 0, 1
        if result == "clean":
            box = min(5, box + 1)
            days = REVIEW_DAYS[box]
        elif result == "wrong":
            box = max(0, box - 1)
        c.box, c.next_review = box, (now().date() + timedelta(days=days)).isoformat()
        db.commit()
        return c.next_review


def _dict(db, c: Concept, n: int = 5) -> dict:
    rows = db.query(Evidence).filter(Evidence.concept_id == c.id).order_by(Evidence.id.desc()).limit(n).all()
    return {"id": c.id, "name": c.name, "subject": c.subject, "prerequisites": json.loads(c.prerequisites_json or "[]"),
            "box": c.box or 0, "next_review": c.next_review, "last_seen": c.last_seen,
            "evidence": [{"date": e.ts[:10], "problem": e.problem, "grade": e.grade, "hints_used": e.hints_used,
                          "misconception": e.misconception} for e in rows]}


def record(concept: str) -> dict | None:
    with Session() as db:
        c = db.get(Concept, concept)
        return _dict(db, c) if c else None


def concepts() -> list[dict]:
    with Session() as db:
        return [_dict(db, c) for c in db.query(Concept).order_by(Concept.last_seen.desc()).all()]


def due(today: date | None = None) -> list[dict]:
    day = (today or now().date()).isoformat()
    with Session() as db:
        rows = db.query(Concept).filter(Concept.next_review != None, Concept.next_review <= day) \
                 .order_by(Concept.next_review).limit(DUE_AT_ONCE).all()         # noqa: E711
        return [{"id": c.id, "name": c.name, "next_review": c.next_review} for c in rows]


def is_fresh(concept: str) -> bool:
    """True if there is a result from the last 14 days."""
    since = (now() - timedelta(days=RECENT_DAYS)).isoformat(timespec="seconds")
    with Session() as db:
        return db.query(Evidence).filter(Evidence.concept_id == concept, Evidence.ts >= since).first() is not None


def forget(concept: str) -> bool:
    """Delete everything about a concept, its answers in saved lessons included."""
    with Session() as db:
        c = db.get(Concept, concept)
        if c is None:
            return False
        db.query(Evidence).filter(Evidence.concept_id == concept).delete()
        for row in db.query(Lesson).filter(Lesson.ended != None).all():           # noqa: E711
            if json.loads(row.state_json).get("concept", {}).get("id") == concept:
                db.delete(row)
        db.delete(c)
        db.commit()
        return True
