"""
Recursive Long-Running Async Research Agent
Runs a background asyncio task that iteratively searches, scrapes,
and branches into sub-queries up to a configurable depth.
"""
import asyncio
import re
import time
from dataclasses import dataclass, field
from typing import Optional
import requests

# ── Data model ───────────────────────────────────────────────────────────────

@dataclass
class RNode:
    query:    str
    depth:    int
    status:   str = "pending"   # pending | active | done | failed
    summary:  str = ""
    children: list = field(default_factory=list)


@dataclass
class Session:
    topic:          str
    max_depth:      int   = 3
    max_nodes:      int   = 25
    root:           Optional[RNode] = None
    status:         str   = "idle"   # idle | active | done | cancelled
    started_at:     float = field(default_factory=time.time)
    total_nodes:    int   = 0
    verified_nodes: int   = 0
    current_query:  str   = ""


_session: Optional[Session] = None
_task:    Optional[asyncio.Task] = None

# ── Public API ────────────────────────────────────────────────────────────────

def status() -> dict:
    if not _session:
        return {"status": "idle"}
    return {
        "status":         _session.status,
        "topic":          _session.topic,
        "total_nodes":    _session.total_nodes,
        "verified_nodes": _session.verified_nodes,
        "current_query":  _session.current_query,
        "depth":          _session.max_depth,
        "elapsed_s":      round(time.time() - _session.started_at, 1),
    }


def start(topic: str, max_depth: int = 3) -> dict:
    global _session, _task
    _cancel()
    _session = Session(topic=topic, max_depth=max_depth)
    loop = asyncio.get_event_loop()
    _task = loop.create_task(_run(_session))
    return status()


def cancel() -> None:
    _cancel()


def results() -> dict:
    if not _session or not _session.root:
        return {"status": "idle", "nodes": []}
    nodes: list[dict] = []
    def _flatten(node: RNode, parent: str = None):
        nid = f"d{node.depth}-{node.query[:20].replace(' ', '_')}"
        nodes.append({
            "id":      nid,
            "parent":  parent,
            "query":   node.query,
            "summary": node.summary,
            "depth":   node.depth,
            "status":  node.status,
        })
        for c in node.children:
            _flatten(c, nid)
    _flatten(_session.root)
    return {**status(), "nodes": nodes}


# ── Internals ─────────────────────────────────────────────────────────────────

def _cancel():
    global _session, _task
    if _session:
        _session.status = "cancelled"
    if _task and not _task.done():
        _task.cancel()


async def _search(query: str) -> list[str]:
    loop = asyncio.get_event_loop()
    def _get():
        try:
            r = requests.get(
                "https://api.duckduckgo.com/",
                params={"q": query, "format": "json", "no_html": 1, "skip_disambig": 1},
                timeout=8, headers={"User-Agent": "Mozilla/5.0"},
            )
            d = r.json()
            out = []
            if d.get("AbstractText"):
                out.append(d["AbstractText"])
            for item in d.get("RelatedTopics", [])[:5]:
                if isinstance(item, dict) and item.get("Text"):
                    out.append(item["Text"])
            return out
        except Exception:
            return []
    return await loop.run_in_executor(None, _get)


def _subtopics(text: str, parent: str) -> list[str]:
    KW = ["including", "such as", "related to", "involves", "consists of", "also called"]
    subs = []
    for sentence in re.split(r'[.!?]', text):
        for kw in KW:
            if kw in sentence.lower():
                after = sentence[sentence.lower().index(kw) + len(kw):].strip()
                phrase = after.split(",")[0].strip()[:60]
                if 6 < len(phrase) < 55:
                    subs.append(f"{parent}: {phrase}")
        if len(subs) >= 2:
            break
    return subs[:2]


async def _process(node: RNode, sess: Session):
    if sess.status == "cancelled" or sess.total_nodes >= sess.max_nodes:
        return
    node.status    = "active"
    sess.total_nodes += 1
    sess.current_query = node.query

    snippets = await _search(node.query)
    if snippets:
        node.summary  = " ".join(snippets[:2])[:500]
        node.status   = "done"
        sess.verified_nodes += 1
    else:
        node.status = "failed"
        return

    if node.depth < sess.max_depth and sess.total_nodes < sess.max_nodes:
        for sub in _subtopics(node.summary, node.query):
            if sess.status == "cancelled":
                break
            child = RNode(query=sub, depth=node.depth + 1)
            node.children.append(child)
            await asyncio.sleep(0.4)
            await _process(child, sess)


async def _run(sess: Session):
    sess.status = "active"
    sess.root   = RNode(query=sess.topic, depth=0)
    await _process(sess.root, sess)
    if sess.status != "cancelled":
        sess.status = "done"
