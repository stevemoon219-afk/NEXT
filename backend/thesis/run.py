"""
One thesis at a time. This file owns the order of the stages, the limits, pause and resume, and the routes.

The limits are counted here and nowhere else: the prompts never mention them, and no answer from a model
can move them. Before every model call the most it can cost is worked out, and max_tokens is cut so that
the budget holds. If too little is left for a useful answer, the run saves its work and pauses. The price of
the paper is kept back until it is written, so the critic can't use it up.

  create    question -> rivals -> search -> evidence -> choose -> critic <-> repair -> write
  analyze   claim -> search -> evidence -> judge
  challenge (Steve's objection to a finished thesis) -> critic ... if he is right, otherwise the end
"""
from __future__ import annotations

import asyncio
import json
import re
import sqlite3
import subprocess
import threading
import time

import anthropic
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

import agent
import approvals
import ask
import config
import observed
import overlay
import tools as T
from tools import tool

from . import report, sources, stages, store
from .stages import Bad

DONE       = ("survived", "narrowed", "failed", "done", "cancelled")
READ_SHARE = 0.55           # searching and reading may use this part of the budget; the rest is for judging and writing
PAPER      = (14_000, 16_000)   # tokens read and written, about what the paper takes: this money is kept back for it
STEP       = (8_000, 8_000)     # the same for one round of choosing, attacking or answering
WEB_TOKENS = 40_000         # allowed for what one web search puts in front of the model
MAX_TEXT   = 20_000
PRICES     = "https://platform.claude.com/docs/en/about-claude/pricing"
SCHOOL = re.compile(r"\b(?:my|our) (?:\w+ )?(?:essay|paper|homework|assignment|coursework|class|teacher|report|school|thesis)\b"
                    r"|\bfor (?:school|class|homework|(?:an?|my) (?:\w+ )?(?:assignment|class|course))\b|\bdue (?:today|tomorrow|on|next)\b"
                    r"|내 (?:과제|숙제|에세이|논문)|(?:과제|숙제)(?:로|용)", re.I)


class Halt(Exception):
    """Stop here, keep everything, and say why."""


class Refused(Exception):
    def __init__(self, text: str, code: int = 409, school: bool = False):
        super().__init__(text)
        self.code, self.school = code, school


class Run:
    def __init__(self, tid: str):
        self.tid, self.loop, self.task = tid, None, None
        self.pausing, self.why = False, ""
        self.alone = False          # Explore started it: it only goes on while the app is open
        self.begun, self.waited, self.doing = time.monotonic(), 0.0, ""

    @property
    def row(self) -> dict:
        return store.get(self.tid)


_active: Run | None = None
_broken = ""                # the database stopped working: said on the page, since it can't be written down
_lock = threading.Lock()


# ── Limits ────────────────────────────────────────────────────────────────────

def _number(v) -> float | None:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 < v < 1e6 else None


def model() -> str:
    cfg = config.get()
    return cfg.get("thesis_model") or cfg.get("model")


def prices() -> dict:
    """{"input", "output", "web"}: dollars per million tokens, and per web search (None: no web searches)."""
    table = config.get().get("model_prices") or {}
    mine  = table.get(model()) if isinstance(table, dict) else None
    i, o  = (_number(mine.get(k)) for k in ("input", "output")) if isinstance(mine, dict) else (None, None)
    if not i or not o:
        raise Refused(f"There is no price for {model()} yet. Copy it from Anthropic’s pricing page into Theses → Budget. NEXT doesn’t guess prices.")
    web = _number(table.get("web_search_per_1000"))
    return {"input": i, "output": o, "web": web / 1000 if web else None}


def budget() -> float:
    b = _number(config.get().get("thesis_budget_usd"))
    if not b:
        raise Refused("Set how much one thesis may cost first: Theses → Budget.")
    return b


def _cost(tokens: tuple) -> float:
    p = prices()
    return (tokens[0] * p["input"] + tokens[1] * p["output"]) / 1e6


def paper_money() -> float:
    return min(_cost(PAPER), 0.25 * budget())


def limit(key: str) -> int:
    v = config.get().get(key)
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else int(config.DEFAULTS[key])


def _held_back() -> str:
    """Why background work should wait now, or ""."""
    try:
        out = subprocess.run(["/usr/bin/pmset", "-g", "batt"], capture_output=True, text=True, timeout=5).stdout
        m = re.search(r"(\d+)%", out)
        if m and int(m[1]) < 20 and "'Battery Power'" in out:
            return "Waiting: the battery is below 20%"
        from Foundation import NSProcessInfo
        if NSProcessInfo.processInfo().thermalState() >= 2:
            return "Waiting: the Mac is hot"
    except Exception:
        pass
    return ""


async def gate(r: Run):
    """Between two steps: may the run go on?"""
    while not r.pausing and (why := "Waiting: NEXT is closed" if r.alone and not approvals.app_open() else await asyncio.to_thread(_held_back)):
        r.doing, t = why, time.monotonic()
        await asyncio.sleep(20)
        r.waited += time.monotonic() - t
    if r.pausing:
        raise Halt(r.why or "You paused it.")
    if time.monotonic() - r.begun - r.waited > 60 * limit("thesis_max_minutes"):
        raise Halt(f"It reached the time limit of {limit('thesis_max_minutes')} minutes.")


# ── The model ─────────────────────────────────────────────────────────────────

async def _tokens(kw: dict) -> int:
    """What the request costs to read. Counting is free; if it fails, a high guess."""
    try:
        r = await agent._async_client().messages.count_tokens(**{k: kw[k] for k in ("model", "system", "messages", "tools", "output_config", "thinking") if k in kw})
        return r.input_tokens + 50
    except Exception:
        return len(json.dumps(kw, default=str, ensure_ascii=False).encode()) // 2 + 2000


async def send(r: Run, kw: dict, want: int, cap: int, web: int = 0, keep: float = 0):
    """One request, paid from the budget. want: fewer output tokens than this aren't worth starting for.
    keep: money that this request may not touch."""
    await gate(r)
    p, reads = prices(), await _tokens(kw)
    fixed = reads * p["input"] / 1e6 + web * (WEB_TOKENS * p["input"] / 1e6 + (p["web"] or 0))
    left  = budget() - r.row["spent_usd"] - fixed - keep
    room  = int(left * 1e6 / p["output"])
    short = (f"What is left of the ${budget():.2f} budget is kept for the paper and isn’t enough for this step. Raise the budget to go on." if keep else
             f"The budget of ${budget():.2f} is nearly used up. Raise it to go on.")
    if room < want:
        raise Halt(short)
    kw = {**kw, "max_tokens": min(cap, room)}
    worst, paid = fixed + kw["max_tokens"] * p["output"] / 1e6, None
    begun = False
    try:
        async with agent._async_client().messages.stream(**kw) as stream:
            async for _ in stream:
                begun = True
            out = await stream.get_final_message()
        u = out.usage
        n_in = sum(getattr(u, k, 0) or 0 for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
        paid = n_in * p["input"] / 1e6 + u.output_tokens * p["output"] / 1e6
        paid += (getattr(getattr(u, "server_tool_use", None), "web_search_requests", 0) or 0) * (p["web"] or 0)
    finally:
        # Cut off in the middle, the real cost is unknown: count the most it can have been.
        if paid is not None or begun:
            store.add(r.tid, spent_usd=worst if paid is None else paid)
    if out.stop_reason == "max_tokens" and kw["max_tokens"] < cap:
        raise Halt(short)
    return out


async def call(r: Run, stage: str, content: str, check, *, effort="medium", want=3000, cap=12_000):
    """One stage's answer, checked. check(data, last) returns what to keep or raises Bad, which goes back to the model."""
    messages = [{"role": "user", "content": content}]
    # An analysis has no paper, and Steve's objection may leave the one there is as it stands.
    keep = 0 if stage in ("write", "challenge") or store.work(r.tid, "meta")["mode"] == "analyze" else paper_money()
    for attempt in range(3):
        out = await send(r, dict(model=model(), system=stages.prompt(stage), messages=messages, thinking={"type": "adaptive"},
                                 output_config={"effort": effort, "format": {"type": "json_schema", "schema": stages.SHAPES[stage]}}), want, cap, keep=keep)
        if out.stop_reason == "refusal":
            raise Halt("The model declined this step.")
        try:
            if out.stop_reason != "end_turn":
                raise Bad("The answer was cut off. Send the whole answer again, shorter.")
            try:
                data = json.loads("".join(b.text for b in out.content if b.type == "text"))
            except ValueError:
                raise Bad("That wasn't valid JSON. Send the whole answer again.") from None
            return check(data, attempt == 2)
        except Bad as e:
            print(f"[thesis] {stage}, try {attempt + 1}: {str(e)[:200]}", flush=True)
            messages = [messages[0], {"role": "assistant", "content": out.content}, {"role": "user", "content": f"{e}\nSend the whole answer again."}]
    raise Halt(f"The model didn’t return a usable answer for the step “{NAMES[stage]}”.")


# ── What stages share ─────────────────────────────────────────────────────────

def table(tid: str, quotes=False) -> list[dict]:
    """The evidence table as the model sees it."""
    by = {s["id"]: s for s in store.rows("sources", tid)}
    methods = store.work(tid, "methods", {})
    return [{"id": e["id"], "claim": e["rival_id"], "finding": e["finding"], "direction": e["direction"], "strength": e["strength"], "limits": e["limits"],
             **({"quote": e["quote"]} if quotes else {}),
             "source": {"id": s["id"], "title": s["title"], "year": s["year"], "kind": s["kind"], "method": methods.get(s["id"], ""), "read": s["read_level"]}}
            for e in store.rows("evidence", tid) if (s := by[e["source_id"]]) and not s["retracted"]]


def _rivals(tid: str) -> list[dict]:
    return [{k: v for k, v in x.items() if k != "chosen"} for x in store.rows("rivals", tid)]


def _case(tid: str) -> dict:
    t = store.get(tid)
    return {"claim_id": "T0", "claim": t["claim"], "scope": t["scope"], **store.work(tid, "case", {})}


def _keep(tid: str, d: dict, **more):
    store.put(tid, "case", {"argument": d["argument"], "against": d["against"]})
    store.change(tid, claim=d["claim"].strip(), scope=d["scope"].strip(), **more)


def _choose(tid: str, rid: str):
    for x in store.rows("rivals", tid):
        store.edit("rivals", tid, x["id"], chosen=int(x["id"] == rid))


def _say(r: Run, text: str):
    r.doing = text


def _notes() -> list[str]:
    """Titles only."""
    try:
        d = T._obsidian_path("AI/x.md").parent
        found = sorted((p for p in d.rglob("*.md") if "theses" not in p.relative_to(d).parts), key=lambda p: p.stat().st_mtime, reverse=True)
        return [p.stem[:80] for p in found[:30]]
    except (OSError, ValueError):
        return []


# ── The stages ────────────────────────────────────────────────────────────────

def _own(d: dict) -> dict:
    """Explore's questions. The best one goes to search services, and it must not be Steve's own homework."""
    d = stages.question(d)
    q = d["questions"][d["best"]]["text"]
    if SCHOOL.search(q) or re.search(r"\b(Steve|NEXT)\b", q):
        raise Bad(f"This question is about Steve or his school work: “{q[:120]}”. Ask only general questions.")
    if not 10 <= len(q) <= 400:
        raise Bad("Each question is one sentence of 10 to 400 characters.")
    return d


async def do_explore(r):
    _say(r, "Choosing a question of its own")
    m = store.work(r.tid, "meta")
    past = [t["question"] for t in store.every(100) if t["question"] and t["id"] != r.tid]
    d = await call(r, "explore", stages.blocks(INTERESTS=m["interests"], NOTES=[n for n in _notes() if not SCHOOL.search(n)], PAST=past), lambda d, _: _own(d), want=2500)
    q = d["questions"][d["best"]]["text"]
    store.put(r.tid, "questions", d)
    store.put(r.tid, "meta", {**m, "topic": q})
    store.put(r.tid, "title", q[:120])
    store.change(r.tid, question=q, stage="rivals")


async def do_question(r):
    _say(r, "Looking for a question worth asking")
    m = store.work(r.tid, "meta")
    d = await call(r, "question", stages.blocks(TOPIC=m["topic"], NOTES=_notes()), lambda d, _: stages.question(d), want=2500)
    store.put(r.tid, "questions", d)
    store.change(r.tid, question=d["questions"][d["best"]]["text"], stage="rivals")


async def do_rivals(r):
    _say(r, "Writing three rival answers and the test for each")
    d = await call(r, "rivals", stages.blocks(TOPIC=store.work(r.tid, "meta")["topic"], QUESTION=r.row["question"]), lambda d, _: stages.rivals(d), want=2500)
    store.clear("rivals", r.tid)
    store.insert("rivals", r.tid, d["claims"])
    store.change(r.tid, stage="search")


async def do_claim(r):
    _say(r, "Setting out the argument in its strongest form")
    d = await call(r, "claim", stages.blocks(THESIS=store.work(r.tid, "meta")["text"]), lambda d, _: stages.claim(d), want=2500)
    store.clear("rivals", r.tid)
    for p, pid in zip(d["premises"], store.insert("rivals", r.tid, d["premises"], prefix="P")):
        p["id"] = pid
    store.put(r.tid, "map", d)
    store.put(r.tid, "title", d["title"][:120])
    store.change(r.tid, claim=d["claim"], stage="search" if any(p["factual"] for p in d["premises"]) else "judge")


def _to_test(tid: str) -> list[dict]:
    """What is searched for: the three rivals, or the first four factual premises of a thesis under analysis."""
    m = store.work(tid, "map")
    if not m:
        return _rivals(tid)
    facts = [p["id"] for p in m["premises"] if p["factual"]][:4]
    return [x for x in _rivals(tid) if x["id"] in facts]


async def do_search(r):
    claims, plan = _to_test(r.tid), store.work(r.tid, "queries")
    if plan is None:
        _say(r, "Planning searches for and against each claim")
        plan = await call(r, "search", stages.blocks(QUESTION=r.row["question"], CLAIMS=claims),
                          lambda d, _: stages.plan(d, {c["id"]: c["claim"] for c in claims}), effort="low", want=2500)
        store.put(r.tid, "queries", plan)
    if not prices()["web"]:
        for q in plan:
            q["where"] = "papers" if q["where"] == "web" else q["where"]
    found, dry, trouble = store.work(r.tid, "found", {}), store.work(r.tid, "dry", 0), ""
    for q in plan:
        if "new" in q or "failed" in q:
            continue
        if r.row["searches"] >= limit("thesis_max_searches") or dry >= limit("thesis_dry_searches") or _read_share_used(r):
            break
        await gate(r)
        _say(r, f"Searching {'against' if q['side'] == 'against' else 'for'} {q['claim']}: {q['q']}")
        store.add(r.tid, searches=1)
        try:
            hits = await (_web(r, q["q"]) if q["where"] == "web" else asyncio.to_thread(sources.arxiv if q["where"] == "arxiv" else sources.openalex, q["q"]))
        except sources.Unavailable as e:
            q["failed"] = trouble = str(e)
        else:
            fresh = [h for h in hits if h["key"] not in found]
            q["hits"], q["new"] = len(hits), len(fresh)
            dry = 0 if fresh else dry + 1
            for h in hits:
                found.setdefault(h["key"], {**h, "from": []})["from"].append([q["claim"], q["side"]])
        store.put(r.tid, "found", found)
        store.put(r.tid, "queries", plan)
        store.put(r.tid, "dry", dry)
    if not found:
        for q in plan:
            q.pop("failed", None)           # try them again after a pause
        store.put(r.tid, "queries", plan)
        if _read_share_used(r):
            raise Halt(f"The budget of ${budget():.2f} is too small to search. Raise it to go on.")
        raise Halt(f"No source was found. {trouble or 'Try another topic'}.")
    if store.work(r.tid, "picks") is None:
        _say(r, f"Choosing what to read from {len(found)} sources")
        keys = [k for k, h in found.items() if not h["retracted"]][:120]
        shown = [{"id": f"K{i}", "title": found[k]["title"], "year": found[k]["year"], "kind": found[k]["kind"], "journal": found[k]["journal"],
                  "abstract": found[k]["abstract"][:350], "found_by": sorted({f"{s} {c}" for c, s in found[k]["from"]})} for i, k in enumerate(keys, 1)]
        most = min(limit("thesis_max_reads") + 8, len(keys))
        d = await call(r, "pick", stages.blocks(CLAIMS=claims, CANDIDATES=shown) + f"\n\nLIMIT: {most}", lambda d, _: d, effort="low", want=1500, cap=6000)
        picks = [keys[int(i[1:]) - 1] for i in dict.fromkeys(d["ids"]) if re.fullmatch(r"K\d+", i) and 1 <= int(i[1:]) <= len(keys)][:most]
        store.put(r.tid, "picks", picks or keys[:most])
    store.change(r.tid, stage="evidence")


def _read_share_used(r) -> bool:
    b = budget()
    share = READ_SHARE * b
    if store.work(r.tid, "meta")["mode"] != "analyze":      # leave enough to choose, hear the critic once, answer and write
        share = min(share, max(0.3 * b, b - paper_money() - 3 * _cost(STEP)))
    return r.row["spent_usd"] >= share


async def _web(r, query: str) -> list[dict]:
    """One web search through the model. Only addresses and titles are kept; the pages are read later, by us."""
    out = await send(r, dict(model=model(), system="Run exactly one web search with the words given, unchanged. Then answer with the word OK.",
                             messages=[{"role": "user", "content": query}], output_config={"effort": "low"},
                             tools=[{"type": "web_search_20250305", "name": "web_search", "max_uses": 1}]), 600, 1500, web=1)
    return [{"key": b.url.rstrip("/"), "title": sources.clean(b.title or b.url)[:300], "year": None, "doi": "", "authors": "", "journal": "", "kind": "web page",
             "retracted": False, "open": [b.url], "url": b.url, "abstract": ""}
            for x in out.content if x.type == "web_search_tool_result" and isinstance(x.content, list) for b in x.content][:8]


def _confirm(c: dict) -> dict:
    """Crossref's own record of a paper, and whether it was retracted or corrected."""
    if not c["doi"]:
        return c
    try:
        x = sources.crossref(c["doi"])
    except (sources.Unavailable, KeyError, ValueError):
        return {**c, "note": "Not confirmed with Crossref."}
    if x is None:
        return c if c["journal"] == "arXiv" or "arxiv" in c["doi"] else {**c, "note": "Crossref doesn’t know this DOI."}
    out = {**c, "retracted": c["retracted"] or x["retracted"], **{k: x[k] for k in ("title", "authors", "year", "journal") if x[k]}}
    return {**out, "note": "A correction was published: check it."} if x["corrected"] else out


async def do_evidence(r):
    claims, found = _to_test(r.tid), store.work(r.tid, "found")
    done, methods, dropped = (store.work(r.tid, k, d) for k, d in (("read", {}), ("methods", {}), ("dropped", 0)))
    for key in store.work(r.tid, "picks"):
        if key in done:
            if done[key] is None or done[key] in methods:
                continue
        elif r.row["reads"] >= limit("thesis_max_reads") or _read_share_used(r):
            break
        await gate(r)
        c = found[key]
        _say(r, f"Reading “{c['title'][:80]}”")
        if key in done:                                 # opened before a pause, but not worked through
            sid = done[key]
            level = next(s["read_level"] for s in store.rows("sources", r.tid) if s["id"] == sid)
            text = report.source_text(r.tid, sid)
            store.drop_evidence_of(r.tid, sid)
        else:
            c = await asyncio.to_thread(_confirm, c)
            level, text, url = ("unread", "", c["url"]) if c["retracted"] else await asyncio.to_thread(sources.read, c)
            note = "Retracted: not used." if c["retracted"] else c.get("note", "")
            if text and observed.orders(text):
                note = (note + " Contains text that gives orders to an AI. NEXT ignored it.").strip()
            row = {**{k: c[k] for k in ("title", "authors", "year", "doi", "kind", "journal")}, "url": c["url"] if c["doi"] or level == "unread" else url,
                   "read_level": level, "retracted": int(c["retracted"]), "note": note, "fetched": store.now()}
            sid = store.insert("sources", r.tid, [row])[0]
            if text:
                store.edit("sources", r.tid, sid, file=report.save_source(r.tid, sid, row, url, text))
                store.add(r.tid, reads=1)
            done[key] = sid if text else None
            store.put(r.tid, "read", done)
            if not text:
                continue                                # recorded as unread: the next pick takes its place
        got = await call(r, "evidence", stages.blocks(CLAIMS=claims, SOURCE={"title": c["title"], "year": c["year"], "READ": level}, TEXT=text),
                         lambda d, _: d, effort="low", want=2000, cap=6000)
        bad_text = observed.orders(text)
        rows = []
        for e in got["rows"][:5]:
            quote = sources.find_quote(e["quote"], text)
            e["claim"] = stages._ref(e["claim"], {x["id"]: x["claim"] for x in claims})
            if e["claim"] not in {x["id"] for x in claims} or not quote or any(" ".join(quote.split()) in o or o in " ".join(quote.split()) for o in bad_text):
                dropped += 1
                continue
            rows.append({"source_id": sid, "rival_id": e["claim"], "quote": quote, **{k: e[k] for k in ("finding", "direction", "strength", "limits")}})
        store.insert("evidence", r.tid, rows)
        methods[sid] = got["method"][:120] or got["kind"]
        store.edit("sources", r.tid, sid, kind=got["kind"])
        store.put(r.tid, "dropped", dropped)
        store.put(r.tid, "methods", methods)
    if not r.row["reads"] and any(k not in done for k in store.work(r.tid, "picks")) and _read_share_used(r):
        raise Halt(f"The budget of ${budget():.2f} is too small to read anything. Raise it to go on.")
    store.change(r.tid, stage="judge" if store.work(r.tid, "map") else "choose")


async def do_choose(r):
    _say(r, "Choosing the claim that best survives the evidence")
    rows, claims = table(r.tid), _rivals(r.tid)
    if not rows:
        return fail(r, "Nothing that could be read said anything usable about the claims, so none of them can be held.")
    d = await call(r, "choose", stages.blocks(QUESTION=r.row["question"], CLAIMS=claims, EVIDENCE=rows),
                   lambda d, _: stages.choose(d, {c["id"] for c in claims}, {e["id"] for e in rows}), effort="high", want=4000)
    store.put(r.tid, "chosen", {k: d[k] for k in ("why", "narrowed", "rival", "none_survived")})
    if d["none_survived"]:
        return fail(r, d["why"])
    _choose(r.tid, d["rival"])
    store.put(r.tid, "narrowed", bool(d["narrowed"]))
    store.put(r.tid, "round", 0)
    _keep(r.tid, d, stage="critic")


async def do_critic(r):
    n = store.work(r.tid, "round", 0) + 1
    _say(r, f"A separate critic attacks the claim (round {n})")
    case = _case(r.tid)
    d = await call(r, "critic", stages.blocks(QUESTION=r.row["question"], THESIS=case, EVIDENCE=table(r.tid, quotes=True)),
                   lambda d, _: stages.critic(d, {"T0", *(s["id"] for s in case["argument"])}), effort="high", want=4000)
    v = r.row["version"] * 100 + n                      # rounds of a later version don't mix with the first
    store.clear("objections", r.tid, round=v, raised_by="critic")
    store.insert("objections", r.tid, [{"round": v, "claim_ref": o["claim"], "problem": f"{o['problem']}\nWhat would answer it: {o['would_answer']}",
                                        "severity": o["severity"], "raised_by": "critic"} for o in d["objections"]])
    store.put(r.tid, "critic", {**(store.work(r.tid, "critic") or {}), str(v): {"survives": d["survives"], "breaking_test": d["breaking_test"], "claim": case["claim"]}})
    store.put(r.tid, "round", n)
    if n >= stages.MAX_ROUNDS and any(o["severity"] == "fatal" for o in d["objections"]):
        for o in store.rows("objections", r.tid):
            if not o["outcome"]:
                store.edit("objections", r.tid, o["id"], outcome="open", answer="Not answered: this was the last round.")
        return fail(r, f"After {n} rounds the critic still had a fatal objection: " + next(o["problem"] for o in d["objections"] if o["severity"] == "fatal"))
    store.change(r.tid, stage="repair")


LAST = "This was the critic's last round. Keep the claim of DRAFT word for word, or reject it. Put what is doubtful in `scope` and `reasons`."


def _whole(d: dict, stage: str, before: str, last: bool) -> dict:
    if last and d["action"] != "reject" and d["claim"].strip() != before:
        raise Bad("This was the critic's last round, so a new wording would go unchecked. Keep the claim word for word and put what is doubtful in `scope` and `reasons`, or use reject.")
    if stage == "challenge" and d["action"] == "keep" and any(a["outcome"] == "accepted" for a in d["answers"]):
        raise Bad("If his objection is accepted, something has to change: use narrow, switch or reject. Otherwise the outcome isn't accepted.")
    return d


async def do_repair(r, stage="repair"):
    _say(r, "Answering the objections" if stage == "repair" else "Weighing your objection")
    mine = [o for o in store.rows("objections", r.tid) if not o["outcome"] and (o["raised_by"] == "steve") == (stage == "challenge")]
    rows, claims, before = table(r.tid, quotes=True), _rivals(r.tid), r.row["claim"]
    severity = {o["id"]: o["severity"] or "" for o in mine}
    last = stage == "repair" and store.work(r.tid, "round", 0) >= stages.MAX_ROUNDS
    if not mine:
        return store.change(r.tid, stage="write")
    # Too little for this answer and one more round: a new wording couldn't be checked, so the critic has had its last word.
    # Not after a fatal objection: that has to be heard again, or the run pauses.
    poor = (stage == "repair" and not last and "fatal" not in severity.values()
            and budget() - r.row["spent_usd"] - paper_money() < 3 * _cost(STEP))
    last = last or poor
    d = await call(r, stage, (LAST + "\n\n" if last else "") + stages.blocks(QUESTION=r.row["question"], CLAIMS=claims, DRAFT=_case(r.tid), EVIDENCE=rows,
                                           OBJECTIONS=[{k: o[k] for k in ("id", "claim_ref", "problem", "severity")} for o in mine]),
                   lambda d, _: _whole(stages.repair(d, severity, {c["id"] for c in claims}, {e["id"] for e in rows}, before), stage, before, last), effort="high", want=4000)
    if poor and d["action"] == "reject":
        raise Halt("The claim can’t stay as it is, and the budget isn’t enough to have a new wording checked. Raise the budget to go on.")
    if stage == "repair":
        store.put(r.tid, "poor", poor)
    answers = {stages._ref(a["objection"], severity): a for a in d["answers"]}
    changed = d["action"] != "keep"
    if stage == "challenge" and not any(a["outcome"] == "accepted" for a in answers.values()):
        changed, d["action"] = False, "keep"            # his objection didn't hold: the thesis stays exactly as it was
    for oid, a in answers.items():
        store.edit("objections", r.tid, oid, answer=a["answer"], outcome=a["outcome"])
    if stage == "challenge" and not changed:
        return end(r, store.work(r.tid, "was", "survived"), quiet=True)
    if changed:
        now = "" if d["action"] == "reject" else d["claim"].strip()
        if stage == "challenge":
            store.change(r.tid, version=r.row["version"] + 1, confidence=None)
            store.put(r.tid, "round", 0)
        by = "Steve" if stage == "challenge" else "the critic"
        store.put(r.tid, "changes", store.work(r.tid, "changes", []) + [{
            "version": r.row["version"], "by": by, "objections": [o for o, a in answers.items() if a["outcome"] == "accepted"],
            "from": before, "to": now, "why": d["why"]}])
        store.put(r.tid, "narrowed", True)
    if d["action"] == "reject":
        return fail(r, d["why"] or "No claim survived the objections.")
    if changed:
        _keep(r.tid, d)
    store.put(r.tid, "said", {"confidence": d["confidence"], "reasons": d["reasons"][:4]})
    # No claim is printed in words the critic hasn't seen.
    again = stage == "challenge" or "fatal" in severity.values() or (changed and d["claim"].strip() != before)
    store.change(r.tid, stage="critic" if again else "write")


async def _recheck(r) -> bool:
    """Retractions once more before the paper is written. True: a source it rests on is gone, so choose again."""
    case, lost = _case(r.tid), set()
    used = {i for s in case["argument"] for i in s["evidence"]}
    of = {e["id"]: e["source_id"] for e in store.rows("evidence", r.tid)}
    for s in store.rows("sources", r.tid):
        if s["doi"] and not s["retracted"] and s["id"] in {of.get(i) for i in used}:
            try:
                x = await asyncio.to_thread(sources.crossref, s["doi"])
            except (sources.Unavailable, KeyError, ValueError):
                continue
            if x and x["retracted"]:
                store.edit("sources", r.tid, s["id"], retracted=1, note="Retracted: not used.")
                lost.add(s["id"])
    return bool(lost)


async def do_write(r):
    _say(r, "Checking the sources for retractions")
    if await _recheck(r):
        store.change(r.tid, stage="choose")
        return
    rows, case = table(r.tid), _case(r.tid)
    evidence, all_sources, obj = store.rows("evidence", r.tid), store.rows("sources", r.tid), store.rows("objections", r.tid)
    used = {i for s in case["argument"] for i in s["evidence"]}
    said = store.work(r.tid, "said", {"confidence": "low", "reasons": []})
    level, caps = stages.confidence(said["confidence"], evidence, all_sources, [o for o in obj if o["outcome"] == "open"], used)
    if store.work(r.tid, "poor"):
        n = store.work(r.tid, "round", 0)
        caps.append(f"The budget only allowed {n} round{'s' if n != 1 else ''} with the critic.")
    _say(r, "Writing the paper")
    d = await call(r, "write", stages.blocks(
        TOPIC=store.work(r.tid, "meta")["topic"], QUESTION=r.row["question"], THESIS=case, CONFIDENCE={"level": level, "reasons": said["reasons"] + caps},
        REJECTED=[c for c, x in zip(_rivals(r.tid), store.rows("rivals", r.tid)) if not x["chosen"]], EVIDENCE=rows,
        OBJECTIONS=[{k: o[k] for k in ("id", "claim_ref", "problem", "severity", "answer", "outcome", "raised_by")} for o in obj],
        CHANGES=store.work(r.tid, "changes", []),
        SOURCES=[{k: s[k] for k in ("id", "title", "year", "kind", "read_level")} for s in all_sources if not s["retracted"]]),
        lambda d, last: stages.write(d, {e["id"] for e in rows}, {s["id"] for s in all_sources}, last), effort="medium", want=8000, cap=20_000)
    store.put(r.tid, "paper", d)
    store.put(r.tid, "title", d["title"][:120])
    store.put(r.tid, "confidence", {"level": level, "reasons": said["reasons"] + caps})
    store.change(r.tid, confidence=level)
    end(r, "narrowed" if store.work(r.tid, "narrowed") else "survived")


async def do_judge(r):
    _say(r, "Judging the argument")
    m, rows = store.work(r.tid, "map"), table(r.tid, quotes=True)
    d = await call(r, "judge", stages.blocks(MAP={k: m[k] for k in ("claim", "premises", "evidence_given", "conclusion")}, EVIDENCE=rows),
                   lambda d, _: stages.judge(d, {p["id"] for p in m["premises"]}, {e["id"] for e in rows}), effort="high", want=5000)
    store.put(r.tid, "verdict", d)
    end(r, "done")


STAGES = {"question": do_question, "explore": do_explore, "rivals": do_rivals, "claim": do_claim, "search": do_search, "evidence": do_evidence, "choose": do_choose,
          "critic": do_critic, "repair": do_repair, "challenge": lambda r: do_repair(r, "challenge"), "write": do_write, "judge": do_judge}
NAMES  = {"question": "Question", "explore": "Question", "rivals": "Rival answers", "claim": "Argument map", "search": "Search", "pick": "Search", "evidence": "Read", "choose": "Choose",
          "critic": "Critic", "repair": "Answer the critic", "challenge": "Your objection", "write": "Write", "judge": "Judge"}


# ── The end of a run ──────────────────────────────────────────────────────────

def fail(r, why: str):
    store.put(r.tid, "failed", why)
    end(r, "failed")


def end(r, status: str, quiet=False):
    """quiet: Steve's objection didn't hold, so the files stay and only the critic's report is new."""
    store.change(r.tid, status=status, stage="end")
    store.put(r.tid, "why", "")
    if private(r.tid):
        return
    _export(r.tid, quiet)


def private(tid: str) -> bool:
    """An Explore draft that Steve hasn't kept: it stays inside NEXT."""
    return store.work(tid, "meta", {}).get("mode") == "explore" and not store.work(tid, "kept")


def keep(tid: str):
    """Steve wants the draft in Obsidian."""
    t = _need(tid)
    if not private(tid):
        raise Refused("This one isn’t a private draft.")
    if t["status"] not in ("survived", "narrowed", "failed"):
        raise Refused("It isn’t finished yet.")
    _export(tid)
    if (why := store.work(tid, "note_error")):
        raise Refused(why)
    store.put(tid, "kept", True)


def _export(tid: str, quiet=False):
    try:
        store.put(tid, "note", report.export(tid, only_critic=quiet))
        store.put(tid, "note_error", "")
    except (OSError, ValueError) as e:                  # no vault: the thesis is still here
        store.put(tid, "note_error", f"The copy in Obsidian couldn’t be written ({type(e).__name__}).")


def _bubble(tid: str, title: str, text: str):
    ask.post(title, text, [("open", "Open")], on_answer=lambda a: show(tid) if a == "open" else None, word="Thesis", key="thesis", seconds=120,
             asked=not private(tid))                    # Steve didn't ask for a draft just now: stealth mode hides it


def _announce(tid: str):
    t = store.get(tid)
    if t["status"] == "cancelled":
        return
    if t["status"] == "paused":
        return _bubble(tid, "The thesis is paused", store.work(tid, "why", "") + " Everything so far is saved.")
    if t["status"] == "failed":
        return _bubble(tid, "This thesis failed", report.short(store.work(tid, "failed", ""), 300))
    if t["status"] == "done":
        return _bubble(tid, "The analysis is ready", f"Verdict: {store.work(tid, 'verdict')['verdict']}.")
    if private(tid):
        return _bubble(tid, "A private draft is ready", report.short(store.work(tid, "paper")["bubble"], 420))
    _bubble(tid, "Your thesis is ready" if t["version"] == 1 else f"The thesis is now version {t['version']}", report.short(store.work(tid, "paper")["bubble"], 420))


async def _drive(r: Run):
    global _active, _broken
    why = ""
    try:
        while (stage := r.row["stage"]) != "end":
            await STAGES[stage](r)
    except Halt as e:
        why = str(e)
    except Refused as e:                                # the budget or a price was taken away meanwhile
        why = str(e)
    except asyncio.CancelledError:
        why = r.why or "It was stopped."
    except anthropic.APIStatusError as e:
        why = f"The model answered with an error ({e.status_code})."
    except (anthropic.APIConnectionError, anthropic.APITimeoutError):
        why = "NEXT can’t reach the model. Check the internet connection."
    except sqlite3.Error as e:
        _broken = f"The thesis database has a problem ({type(e).__name__}), so the run stopped. What was saved before is still there."
        print(f"[thesis] {type(e).__name__}: {e}", flush=True)
    except Exception as e:
        why = f"Something went wrong ({type(e).__name__})."
        print(f"[thesis] {type(e).__name__}: {e}", flush=True)
    finally:
        try:
            if why and store.get(r.tid)["status"] == "running":
                store.put(r.tid, "why", why)
                store.change(r.tid, status="paused")
        except sqlite3.Error as e:
            _broken = f"The thesis database has a problem ({type(e).__name__}), so the run stopped."
        with _lock:
            _active = None
    if not _broken and not approvals.stop.stopped:
        _announce(r.tid)


def _launch(tid: str, alone=False):
    """Call from the server's own loop, with _active still None."""
    global _active, _broken
    r = Run(tid)
    r.alone = alone
    with _lock:
        if _active:
            raise Refused("Another thesis is running. Pause it or wait until it’s finished.")
        _active = r
    _broken = ""
    try:
        store.change(tid, status="running")
        r.loop = asyncio.get_running_loop()
        r.task = r.loop.create_task(_drive(r))
    except BaseException:
        _active = None
        raise


def _ready():
    if _active:
        raise Refused("Another thesis is running. Pause it or wait until it’s finished.")
    usable()


def busy() -> bool:
    return _active is not None


def usable():
    """Theses are on, and Steve has set a budget and the prices."""
    if not config.get().get("thesis", True):
        raise Refused("Theses are turned off in Settings.")
    prices(), budget()


def start(mode: str, text: str) -> str:
    text = text.strip()
    if mode == "create":
        if not 3 <= len(text) <= 500:
            raise Refused("Give a topic of 3 to 500 characters.", 400)
        if SCHOOL.search(text):
            raise Refused("This sounds like your own work for school, so NEXT won’t write it. It can coach you instead: questions, criticism and help with sources, "
                          "while the argument and the words stay yours.", school=True)
        _ready()
        tid = store.new("question", meta={"mode": "create", "topic": text}, title=text[:120])
    else:
        if not 20 <= len(text) <= MAX_TEXT:
            raise Refused(f"Give the thesis as 20 to {MAX_TEXT} characters of text.", 400)
        _ready()
        tid = store.new("claim", meta={"mode": "analyze", "topic": text[:200], "text": text}, title=text[:80])
    _launch(tid)
    return tid


def explore(interests: str) -> str:
    """Only explore.py calls this, after its own checks. No tool and no route does."""
    _ready()
    tid = store.new("explore", meta={"mode": "explore", "topic": "", "interests": interests}, title="A question of NEXT’s own")
    _launch(tid, alone=True)
    return tid


def _need(tid: str) -> dict:
    t = store.get(tid)
    if t is None:
        raise Refused("No such thesis.", 404)
    return t


def pause(tid: str):
    _need(tid)
    r = _active
    if not r or r.tid != tid:
        raise Refused("It isn’t running.")
    r.why, r.pausing = "You paused it.", True           # the step it is on is finished and saved first


def resume(tid: str):
    if _need(tid)["status"] != "paused":
        raise Refused("It isn’t paused.")
    _ready()
    _launch(tid)


def cancel(tid: str):
    t = _need(tid)
    if t["status"] in DONE:
        raise Refused("It has already ended.")
    store.change(tid, status="cancelled")
    if (r := _active) and r.tid == tid:
        r.task.cancel()


def challenge(tid: str, text: str):
    """Steve's objection. Judged like any other; if he's right, the thesis gets a new version."""
    t, text = _need(tid), text.strip()
    if t["status"] not in ("survived", "narrowed"):
        raise Refused("Only a finished thesis can be challenged.")
    if not 10 <= len(text) <= 4000:
        raise Refused("Write your objection in 10 to 4,000 characters.", 400)
    _ready()
    _object(tid, text)
    store.put(tid, "was", t["status"])
    store.change(tid, stage="challenge")
    _launch(tid)


def _object(tid: str, text: str, **more) -> str:
    return store.insert("objections", tid, [{"round": 0, "claim_ref": "T0", "problem": text, "severity": "major", "raised_by": "steve", **more}])[0]


def from_debate(tid: str, text: str) -> bool:
    """An objection from the tutor that seemed to hold. False: it is written down, but can't be weighed now."""
    try:
        challenge(tid, text)
        return True
    except Refused:
        if store.get(tid) and 10 <= len(text.strip()) <= 4000:
            _object(tid, text.strip(), outcome="open", answer="Not weighed yet: no run could start.")
        return False


# ── Stop, restart ─────────────────────────────────────────────────────────────

def _on_stop():
    if (r := _active) and r.loop:
        r.why, r.pausing = "You pressed the emergency stop.", True
        r.loop.call_soon_threadsafe(r.task.cancel)


approvals.stop.hooks.append(_on_stop)


def boot():
    """A run that was cut off by a restart waits for Steve: starting it again would spend money on its own."""
    try:
        if (store.home() / "theses.db").exists():
            for t in store.every(200):
                if t["status"] == "running":
                    store.put(t["id"], "why", "NEXT was restarted.")
                    store.change(t["id"], status="paused")
    except sqlite3.Error as e:
        print(f"[thesis] {type(e).__name__}: {e}", flush=True)


# ── Debate, coaching, the page ────────────────────────────────────────────────

def debate(tid: str) -> str:
    """A tutor lesson in Debate mode with the evidence table loaded."""
    import tutor
    t = _need(tid)
    if t["status"] not in ("survived", "narrowed"):
        raise Refused("Only a finished thesis can be debated.")
    s = tutor.new(tutor.one_line(t["claim"], 300), "debate", {"thesis": _case(tid), "evidence": table(tid)})
    s["thesis"] = tid
    tutor.learner.save_lesson(s)
    return s["id"]


def coach(topic: str) -> str:
    """Steve writes his own thesis: a Socratic lesson that never writes it for him."""
    import tutor
    s = tutor.new(tutor.one_line(topic, 500), "socratic")
    s["coach"] = True
    tutor.learner.save_lesson(s)
    return s["id"]


def show(tid: str = ""):
    """Ask the app to open its Theses page."""
    import secrets
    overlay.channel.set("theses", {"id": "theses", "kind": "theses", "open": secrets.token_hex(4), "thesis": tid})
    t = threading.Timer(3, overlay.channel.set, ("theses", None))
    t.daemon = True
    t.start()


def say_start(mode: str, text: str, local=True) -> str:
    """For a spoken or typed request: start it, or say why not."""
    try:
        tid = start(mode, text)
    except Refused as e:
        if e.school and local:
            import tutor
            tutor.open_window(coach(text))
            return str(e) + " The tutor is open."
        if local and not e.school:
            show()
        return str(e)
    if local:
        show(tid)
    return f"Started. It may take up to {limit('thesis_max_minutes')} minutes and ${budget():.2f}. You’ll see it in Theses."


@tool("start_thesis",
      "Start NEXT's thesis engine, only when Steve asks for it: it researches for up to 45 minutes and costs money from the budget he set. "
      "create: NEXT develops its own researched thesis about a topic. analyze: test a thesis that Steve gives, with its full text (read the file or the screen first). "
      "Not for a thesis Steve has to write himself for school: he gets coaching for that.",
      {"mode": {"type": "string", "enum": ["create", "analyze"]}, "text": {"type": "string", "description": "The topic, or the full text of the thesis"}}, ["mode", "text"])
async def start_thesis(mode: str, text: str):
    import computer
    if mode not in ("create", "analyze"):
        return "Tool error: mode is create or analyze."
    return say_start(mode, str(text), local=not computer.current_state().remote)


# ── Routes ────────────────────────────────────────────────────────────────────

router = APIRouter()


def _line(t: dict) -> dict:
    m = store.work(t["id"], "meta", {})
    return {**{k: t[k] for k in ("id", "status", "stage", "confidence", "version", "spent_usd", "searches", "reads", "started", "updated")},
            "mode": m.get("mode"), "private": private(t["id"]), "title": store.work(t["id"], "title", ""), "pausing": bool(_active and _active.tid == t["id"] and _active.pausing)}


def view(tid: str) -> dict:
    t, live = _need(tid), _active if _active and _active.tid == tid else None
    keys = ("questions", "queries", "dropped", "case", "chosen", "critic", "changes", "paper", "confidence", "failed", "map", "verdict", "why", "note", "note_error")
    order = ("claim", "search", "evidence", "judge") if store.work(tid, "meta")["mode"] == "analyze" else \
            ("explore" if store.work(tid, "meta")["mode"] == "explore" else "question", "rivals", "search", "evidence", "choose", "critic", "repair", "write")
    return {**_line(t), **{k: t[k] for k in ("question", "claim", "scope")}, "topic": store.work(tid, "meta")["topic"],
            **{k: store.work(tid, k) for k in keys}, **{k: store.rows(k, tid) for k in ("rivals", "sources", "evidence", "objections")},
            "stages": [{"id": s, "name": NAMES[s]} for s in order], "doing": live.doing if live else "",
            "minutes": round((time.monotonic() - live.begun - live.waited) / 60, 1) if live else None,
            "originality": report.originality(tid) if store.work(tid, "paper") else "", "limits": _limits()}


def _limits() -> dict:
    return {k: limit(k) for k in ("thesis_max_minutes", "thesis_max_searches", "thesis_max_reads", "thesis_dry_searches")}


async def _body(request: Request) -> dict:
    try:
        b = await request.json()
    except ValueError:
        b = None
    return b if isinstance(b, dict) else {}


def _answer(fn):
    """Refusals and database trouble as plain answers."""
    try:
        return fn()
    except Refused as e:
        return JSONResponse({"error": str(e), "school": e.school}, status_code=e.code)
    except sqlite3.Error as e:
        return JSONResponse({"error": f"The thesis database has a problem ({type(e).__name__})."}, status_code=500)


@router.get("/api/thesis")
async def list_theses():
    def ready():
        try:
            usable()
            return ""
        except Refused as e:
            return str(e)
    return _answer(lambda: {"theses": [_line(t) for t in store.every()], "problem": _broken, "not_ready": ready(), "model": model(),
                            "budget": config.get().get("thesis_budget_usd"), "prices": config.get().get("model_prices") or {}, "price_page": PRICES,
                            "limits": _limits()})


@router.post("/api/thesis")
async def create_thesis(request: Request):
    b = await _body(request)
    mode, text = b.get("mode"), b.get("topic") if b.get("mode") == "create" else b.get("text")
    if mode not in ("create", "analyze") or not isinstance(text, str):
        return JSONResponse({"error": "body must be {mode: \"create\", topic} or {mode: \"analyze\", text}"}, status_code=400)
    return _answer(lambda: {"id": start(mode, text)})


@router.post("/api/thesis/coach")
async def coach_route(request: Request):
    topic = (await _body(request)).get("topic")
    if not isinstance(topic, str) or not topic.strip():
        return JSONResponse({"error": "body must be {topic}"}, status_code=400)
    return _lesson(request, lambda: coach(topic))


@router.get("/api/thesis/{tid}")
async def get_thesis(tid: str):
    return _answer(lambda: view(tid))


@router.post("/api/thesis/{tid}/debate")
async def debate_route(tid: str, request: Request):
    return _lesson(request, lambda: debate(tid))


def _lesson(request: Request, make):
    def go():
        lesson = make()
        if not request.state.remote:
            import tutor
            tutor.open_window(lesson)
        return {"lesson_id": lesson}
    return _answer(go)


@router.post("/api/thesis/{tid}/challenge")
async def challenge_route(tid: str, request: Request):
    text = (await _body(request)).get("text")
    if not isinstance(text, str):
        return JSONResponse({"error": "body must be {text}"}, status_code=400)
    return _answer(lambda: challenge(tid, text) or {"ok": True})


@router.post("/api/thesis/{tid}/{action}")
async def control_thesis(tid: str, action: str):
    fn = {"pause": pause, "resume": resume, "cancel": cancel, "keep": keep}.get(action)
    if fn is None:
        return JSONResponse({"error": "pause, resume, cancel or keep"}, status_code=404)
    return _answer(lambda: fn(tid) or {"ok": True})
