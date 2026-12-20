from sqlalchemy import create_engine, Column, Integer, String, Text, DateTime
from sqlalchemy.orm import declarative_base, sessionmaker
from datetime import datetime
import os

os.makedirs(os.path.expanduser("~/.next"), exist_ok=True)
DB_PATH = os.path.expanduser("~/.next/memory.db")
engine = create_engine(f"sqlite:///{DB_PATH}", connect_args={"check_same_thread": False})
Session = sessionmaker(bind=engine)
Base = declarative_base()


class Message(Base):
    __tablename__ = "messages"
    id = Column(Integer, primary_key=True)
    ts = Column(DateTime, default=datetime.utcnow)
    role = Column(String(20))
    content = Column(Text)


Base.metadata.create_all(engine)


class MemoryDB:
    def get_recent(self, n=20):
        db = Session()
        try:
            rows = db.query(Message).order_by(Message.id.desc()).limit(n).all()
            return [{"role": r.role, "content": r.content} for r in reversed(rows)]
        finally:
            db.close()

    def save(self, user_msg: str, assistant_msg: str):
        db = Session()
        try:
            db.add(Message(role="user", content=user_msg))
            db.add(Message(role="assistant", content=assistant_msg))
            db.commit()
        finally:
            db.close()

    def clear(self):
        db = Session()
        try:
            db.query(Message).delete()
            db.commit()
        finally:
            db.close()
