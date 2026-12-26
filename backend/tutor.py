"""
The tutor: one real lesson at a time, in its own window. docs/overlay-spec.md section 6.

The backend owns the step. The model fills in the current step through the lesson_step tool and
never decides what comes next. A lesson is one JSON record in ~/.next/learner.db, saved after
every step, so it survives a restart. Each model call is built fresh from that record.

  goal -> diagnose -> hook -> teach -> try -> respond -> transfer -> close
                                ^               |
                                |---- wrong ----|
"""
from __future__ import annotations

import asyncio
import copy
import json
import re
import secrets
import threading
import time

import anthropic
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse

import agent
import approvals
import ax
import calc
import computer as C
import config
import explain
import learner
import overlay
import tools as T

PROMPTS = T.SYSTEM_PROMPT_PATH.parent / "prompts"
STEPS   = ("goal", "diagnose", "hook", "teach", "try", "respond", "transfer", "close")
MODES   = ("explain", "derive", "socratic", "practice", "check", "teachback", "debate")
ACTIONS = ("next", "hint", "another_way", "why", "disagree", "quiz", "skip", "mode", "resume", "end")
SUBJECTS = ("math", "physics", "programming", "engineering", "history_social", "philosophy", "language", "other")
MISSES_TO_STEP_BACK = 3     # wrong answers on one idea before its prerequisite is tested
CHAIN       = 3             # practice and Socratic lessons want this many right answers before the transfer
HINTS       = ("a question that points at the next thought", "the principle that applies, in one or two sentences",
               "the first step, worked out", "a complete worked example of the same kind with different numbers",
               "the full solution, step by step")
MAX_ROUNDS, MAX_RETRIES, MAX_TOKENS, TEACH_WORDS = 10, 2, 16000, 190
EFFORT      = {"respond": "medium", "teach": "medium"}      # the rest use "low". "high" graded no better and took longer
MAX_TEXT, MAX_IMAGES, MAX_IMAGE = 8000, 3, 7_000_000

_locks: dict[str, asyncio.Lock] = {}
_photos: dict[str, list[str]] = {}      # photos of the open question. Memory only: gone with the next question


# ── What the model returns ────────────────────────────────────────────────────

_NULL_STR = {"type": ["string", "null"]}
LESSON_STEP = {
    "name": "lesson_step",
    "description": "Return the finished lesson step. This is the only way Steve sees anything. Call it once, by itself, "
                   "after every other tool has returned.",
    "eager_input_streaming": True,
    "input_schema": explain._object(
        grade={"type": ["string", "null"], "enum": ["correct", "partly", "wrong", None]},
        misconception=_NULL_STR,
        say={"type": "string", "description": "What Steve reads. Math as LaTeX between $ signs."},
        diagram=explain._object(type={"type": "string", "enum": ["plot", "free_body", "svg_steps", "none"]},
                                spec={"type": "object", "description": "Data for the diagram, {} for none"}),
        question={"anyOf": [explain._object(
            text={"type": "string"}, kind={"type": "string", "enum": ["number", "choice", "text", "proof"]},
            choices={"type": "array", "items": {"type": "string"}}), {"type": "null"}]},
        claims={"type": "array", "items": explain._object(
            text={"type": "string"}, status={"type": "string", "enum": ["derived", "sourced", "uncertain"]}, url=_NULL_STR)},
        live_test={"type": "boolean"}),
}
PLAN_SCHEMA = explain._object(
    title={"type": "string"}, goal={"type": "string"}, subject={"type": "string", "enum": list(SUBJECTS)},
    concept={"type": "string"}, prerequisites={"type": "array", "items": {"type": "string"}},
    mode={"type": "string", "enum": list(MODES)}, homework={"type": "boolean"}, fast_changing={"type": "boolean"},
    live_test={"type": "boolean"})


class Bad(ValueError):
    """The model's step can't be used. The text goes back to the model."""


# "\frac" written with one backslash in JSON arrives as a form feed and "rac".
_MATH   = re.compile(r"\$\$.*?\$\$|\$[^$\n]*(?:\n[^$\n]*)?\$", re.S)
_BROKEN = {"\f": r"\f", "\b": r"\b", "\r": r"\r", "\v": r"\v", "\t": r"\t"}


def mend(text: str) -> str:
    def fix(m):
        out = "".join(_BROKEN.get(c, c) for c in m.group(0))
        return re.sub(r"\n(?=(?:abla|eq|u|ot|eg|i)\b)", r"\\n", out)
    return _MATH.sub(fix, text)


def draw(diagram) -> dict | None:
    """Check a diagram and compute what the page draws. The model sends data, never code."""
    if not isinstance(diagram, dict) or diagram.get("type") in (None, "none"):
        return None
    kind, spec = diagram["type"], diagram.get("spec") or {}
    try:
        if kind == "plot":
            return {"type": "plot", **calc.plot(spec)}
        if kind == "free_body":
            forces = [{"name": str(f["name"])[:24], "size": calc._numbers([f["size"]], 1)[0], "angle": calc._numbers([f["angle"]], 1)[0]}
                      for f in spec["forces"]]
            if not 1 <= len(forces) <= 8 or any(f["size"] < 0 for f in forces):
                raise Bad("free_body needs 1 to 8 forces with sizes of 0 or more.")
            return {"type": "free_body", "body": str(spec.get("body") or "")[:24], "forces": forces}
        if kind == "svg_steps":
            steps = [{"title": str(s["title"])[:40], "text": str(s.get("text") or "")[:120]} for s in spec["steps"]]
            if not 2 <= len(steps) <= 6:
                raise Bad("svg_steps needs 2 to 6 steps.")
            return {"type": "svg_steps", "steps": steps}
    except calc.CalcError as e:
        raise Bad(f"The diagram can't be drawn: {e}") from None
    except (KeyError, TypeError, AttributeError):
        raise Bad(f"The spec for {kind} is incomplete.") from None
    raise Bad(f"Unknown diagram type {kind}.")


def words(text: str) -> int:
    return len(re.findall(r"[^\W_]+(?:['’-][^\W_]+)*", _MATH.sub(" ", re.sub(r"```.*?```", " ", text, flags=re.S))))


def read_step(raw: dict, step: str, asks: bool, grading: bool, sources: dict) -> dict:
    """Validate one lesson_step call. Raises Bad with a reason the model can act on."""
    if not isinstance(raw, dict) or not isinstance(raw.get("say"), str) or not raw["say"].strip():
        raise Bad("say must be a non-empty string.")
    say = explain.clean(mend(raw["say"]).strip())
    if step == "teach" and (n := words(say)) > TEACH_WORDS:
        raise Bad(f"say has {n} words. Teach one idea in at most 150.")
    q = raw.get("question")
    if q is not None:
        if not isinstance(q, dict) or not str(q.get("text") or "").strip():
            raise Bad("question.text is missing.")
        kind = q.get("kind") if q.get("kind") in ("number", "choice", "text", "proof") else "text"
        choices = [mend(str(c)) for c in q.get("choices") or [] if str(c).strip()][:5] if kind == "choice" else []
        if kind == "choice" and len(choices) < 2:
            raise Bad("A choice question needs 2 to 5 choices.")
        q = {"text": explain.clean(mend(str(q["text"])).strip()), "kind": kind, "choices": choices}
    live = raw.get("live_test") is True
    if asks and q is None and not live:
        raise Bad(f"The {step} step needs a question.")
    grade = raw.get("grade") if grading and raw.get("grade") in ("correct", "partly", "wrong") else None
    claims = []
    for c in (raw.get("claims") or [])[:8]:
        if not isinstance(c, dict) or not str(c.get("text") or "").strip():
            continue
        url, status = c.get("url"), c.get("status")
        source = sources.get(str(url).rstrip("/")) if url else None
        if status not in ("derived", "sourced", "uncertain") or (status == "sourced" and not source):
            status = "uncertain"                        # a source nobody opened isn't a source
        claims.append({"text": mend(str(c["text"])).strip(), "status": status, "url": source["url"] if source else None,
                       "title": source["title"] if source else None, "date": source["date"] if source else None})
    return {"say": say, "diagram": draw(raw.get("diagram")), "question": q, "grade": grade,
            "misconception": (str(raw["misconception"]).strip()[:120] or None) if grade in ("partly", "wrong") and raw.get("misconception") else None,
            "claims": claims, "live_test": live}


# ── Asking the model ──────────────────────────────────────────────────────────

_SAY = re.compile(r'"say"\s*:\s*"((?:[^"\\]|\\.)*)')


def say_so_far(raw: str) -> str:
    m = _SAY.search(raw)
    if not m:
        return ""
    body = re.sub(r"\\u[0-9a-fA-F]{0,3}$", "", m.group(1))
    try:
        return re.sub("[\ud800-\udfff]", "", json.loads(f'"{body}"', strict=False))
    except ValueError:
        return ""


def one_line(text, n=80) -> str:
    return re.sub(r"[\s<>{}]+", " ", str(text)).strip()[:n]


def subject_rules() -> str:
    """prompts/modes/teach.md without its STRUCTURE section, which is for the whiteboard."""
    return re.split(r"\n+STRUCTURE:", T.mode_text("teach"))[0].strip()


def system_prompt(s: dict, step: str) -> str:
    head = (PROMPTS / "tutor.md").read_text()
    for k, v in {"{step}": step, "{topic}": one_line(s["title"]), "{mode}": s["mode"]}.items():
        head = head.replace(k, v)
    if s.get("coach") or s.get("thesis"):
        import thesis.stages
        head += "\n\n" + thesis.stages.prompt("coach" if s.get("coach") else "debate")
    record = learner.record(s["concept"]["id"]) if s.get("concept") else None
    return "\n\n".join([head.strip(), (PROMPTS / "tutor_rules.md").read_text().strip(), subject_rules(),
                        "WHAT STEVE HAS SHOWN ON THIS IDEA BEFORE\n" + explain.data_block("RECORD", record or {"evidence": []})])


def digest(s: dict) -> dict:
    """The lesson so far, for the model."""
    turns = []
    for t in s["turns"][-16:]:
        if t["who"] == "steve":
            turns.append({"steve": t["text"], **({"photo": True} if t.get("photo") else {})})
        else:
            turns.append({"next": t["say"], "step": t["step"], **({"kind": t["kind"]} if t.get("kind") else {}),
                          **({"question": t["question"]["text"]} if t.get("question") else {}),
                          **({"grade": t["grade"], "misconception": t.get("misconception")} if t.get("grade") else {})})
    return {"asked_for": s["topic"], "goal": s["goal"], "subject": s["subject"], "homework": s["homework"],
            "difficulty_1_to_5": s["difficulty"], "screen": s.get("context"), "turns": turns}


def tool_list(s: dict, cfg: dict) -> list[dict]:
    out = [{**T.REGISTRY["calculate"]["spec"], "eager_input_streaming": True}, LESSON_STEP]
    if cfg.get("server_web_tools", True) and (s["fast"] or s["subject"] == "history_social"):
        out.insert(0, {"type": "web_search_20260209", "name": "web_search", "max_uses": 3})
    if s["subject"] == "programming":
        out.insert(0, {"type": "code_execution_20260120", "name": "code_execution"})
    return out


def _sources(content, into: dict):
    for b in content:
        if b.type == "web_search_tool_result" and isinstance(b.content, list):
            for r in b.content:
                into[r.url.rstrip("/")] = {"url": r.url, "title": (r.title or "")[:120], "date": getattr(r, "page_age", None)}


def _runs(content, files: dict) -> list[dict]:
    """Code that really ran in the sandbox, with its real output."""
    out, calls = [], {}
    for b in content:
        if b.type == "server_tool_use":
            calls[b.id] = i = b.input or {}
            if i.get("file_text") and i.get("path"):
                files[str(i["path"])] = str(i["file_text"])
        elif b.type in ("bash_code_execution_tool_result", "code_execution_tool_result"):
            r = b.content
            if not hasattr(r, "stdout"):
                continue
            i    = calls.get(b.tool_use_id, {})
            cmd  = str(i.get("command") or i.get("code") or "")
            code = next((t for p, t in files.items() if p.rsplit("/", 1)[-1] in cmd), cmd)
            out.append({"code": code[:4000], "output": ((r.stdout or "") + (r.stderr or ""))[-4000:], "failed": bool(r.return_code)})
    return out


class Stopped(Exception):
    pass


async def ask(s: dict, step: str, task: str, *, asks=False, grading=False, images=(), ctl=None):
    """One model step. Yields page events, and last {"type": "_reply", "reply": {...}}."""
    cfg   = config.get()
    parts = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": d}} for d in images]
    parts.append({"type": "text", "text": explain.data_block("LESSON", digest(s)) + "\n\n" + task})
    messages, sources, files, runs = [{"role": "user", "content": parts}], dict(s["sources"]), {}, []
    kw = dict(model=cfg.get("model"), max_tokens=MAX_TOKENS, system=system_prompt(s, step), tools=tool_list(s, cfg),
              thinking={"type": "adaptive"}, output_config={"effort": EFFORT.get(step, "low")})
    retries, container, searched, asked_grade = 0, None, False, False
    for _ in range(MAX_ROUNDS):
        raw, blocks, shown = {}, {}, ""
        try:
            with overlay.looking() if images else overlay.nothing():
                async with agent._async_client().messages.stream(**kw, messages=messages, **({"container": container} if container else {})) as stream:
                    async for ev in stream:
                        if ctl and ctl.halted:
                            raise Stopped
                        if ev.type == "content_block_start":
                            b = ev.content_block
                            if b.type == "tool_use":
                                raw[b.id], blocks[ev.index] = "", b
                                if b.name != "lesson_step":
                                    yield {"type": "tool", "tool": b.name}
                            elif b.type == "server_tool_use":
                                searched = searched or b.name == "web_search"
                                yield {"type": "tool", "tool": b.name}
                        elif ev.type == "content_block_delta" and ev.delta.type == "input_json_delta" and ev.index in blocks:
                            b = blocks[ev.index]
                            raw[b.id] += ev.delta.partial_json
                            if b.name == "lesson_step":
                                text = mend(say_so_far(raw[b.id]))
                                if len(text) > len(shown) and text.startswith(shown):
                                    yield {"type": "text", "text": text[len(shown):]}
                                    shown = text
                    response = await stream.get_final_message()
        except ValueError:                              # streamed tool input isn't checked by the API: the SDK can choke on it
            retries += 1
            if retries > MAX_RETRIES:
                raise LessonError("The model didn’t return a usable step. Try again.") from None
            if shown:
                yield {"type": "restart"}
            continue
        if getattr(response, "container", None):
            container = response.container.id
        _sources(response.content, sources)
        runs += _runs(response.content, files)
        if response.stop_reason == "refusal":
            raise LessonError("The model declined this step.")
        if response.stop_reason == "max_tokens":
            raise LessonError("The answer was too long and got cut off. Try again.")
        if response.stop_reason == "pause_turn":
            messages.append({"role": "assistant", "content": response.content})
            continue
        calls = [b for b in response.content if b.type == "tool_use"]
        steps = [b for b in calls if b.name == "lesson_step"]
        bad   = None
        if not calls:
            bad = "Return the step by calling lesson_step."
        elif steps and len(calls) > 1:
            bad = "Call lesson_step by itself, after you have the other results."
        elif steps:
            try:
                if s["fast"] and step in ("hook", "teach") and not sources and not searched \
                        and any(t.get("name") == "web_search" for t in kw["tools"]) and not retries:
                    raise Bad("This topic changes. Search the web first, then teach from what you found.")
                try:
                    data = json.loads(raw.get(steps[0].id) or "null")
                except ValueError:
                    raise Bad("INVALID_JSON: send the whole step again as valid JSON.") from None
                if retries >= MAX_RETRIES and isinstance(data, dict):
                    data["diagram"] = _drawable(data.get("diagram"))
                reply = read_step(data, step, asks, grading, sources)
                if grading and reply["grade"] is None and not reply["live_test"] and not asked_grade:
                    asked_grade = True
                    raise Bad("grade is null. That means he made no attempt at all. If he did, send the same step again with its grade.")
                s["sources"] = dict(list(sources.items())[-30:])
                # Output shown before he has answered would give the answer away.
                reply["runs"] = runs[-2:] if step in ("hook", "teach", "respond") and not (grading and reply["grade"] is None) else []
                yield {"type": "_reply", "reply": reply}
                return
            except Bad as e:
                bad = str(e)
        if bad:
            retries += 1
            if retries > MAX_RETRIES:
                raise LessonError("The model didn’t return a usable step. Try again.")
            if shown:
                yield {"type": "restart"}
        messages.append({"role": "assistant", "content": response.content})
        if not calls:
            messages.append({"role": "user", "content": bad})
            continue
        results = []
        for b in calls:
            if b.name == "lesson_step":
                results.append({"type": "tool_result", "tool_use_id": b.id, "is_error": True, "content": bad})
            elif b.name == "calculate":
                try:
                    given = json.loads(raw.get(b.id) or "{}")
                except ValueError:
                    given = {}
                results.append(agent._tool_result(b, await T.execute("calculate", given)))
            else:
                results.append({"type": "tool_result", "tool_use_id": b.id, "is_error": True, "content": "That tool isn't available here."})
        messages.append({"role": "user", "content": results})
    raise LessonError("This step took too many tries. Try again.")


def _drawable(diagram):
    try:
        draw(diagram)
        return diagram
    except Bad:
        return None


class LessonError(Exception):
    pass


# ── The lesson record ─────────────────────────────────────────────────────────

LIVE  = re.compile(r"lockdown browser|respondus|proctor|bluebook|take (?:the )?(?:quiz|test|exam)|quiz in progress|exam in progress|"
                   r"time (?:left|remaining)|submit (?:quiz|test|exam)|시험 ?중|남은 ?시간", re.I)
HOMEWORK = re.compile(r"\b(homework|assignment|problem set|pset|hand in|turn in|due (?:today|tomorrow|on))\b|숙제|과제", re.I)
SOLUTION = re.compile(r"^\W*(?:please |just |ok(?:ay)? |can you |could you )*(?:show|give|tell) (?:me |us )?(?:the )?(?:full |whole |complete |entire )?"
                      r"(?:solution|answer)\b.{0,20}$|^\W*(?:i give up|solve it(?: for me)?)\W*$", re.I)
ASKED_MODE = (("check", r"check my|grade my|what'?s wrong with my|find (?:the|my) mistake"), ("debate", r"\bdebate\b|argue (?:with|against)"),
              ("teachback", r"teach (?:it|this) back|let me (?:explain|teach)"), ("socratic", r"\bsocratic"),
              ("practice", r"\bpractice\b|\bdrill\b|quiz me|give me problems"))


def pick_mode(topic: str, plan: dict) -> str:
    """His own words first. Math and physics are derived unless he wants something else."""
    for mode, words_ in ASKED_MODE:
        if re.search(words_, topic, re.I):
            return mode
    if plan["mode"] in ("explain", "socratic") and plan["subject"] in ("math", "physics"):
        return "derive"
    return plan["mode"]


def new(topic: str, mode: str | None = None, context: dict | None = None) -> dict:
    s = {"id": "les_" + secrets.token_hex(5), "topic": topic, "title": one_line(topic, 60), "mode": mode or "explain",
         "mode_chosen": bool(mode), "goal": "", "subject": "other", "concept": None, "homework": False, "fast": False, "context": context,
         "step": "goal", "waiting": "continue", "then": "goal", "question": None, "asked": None, "asked_at": None, "answer": "",
         "hints": 0, "tries": 0, "misses": 0, "streak": 0, "difficulty": 2, "remedial": False, "graded": None,
         "learned": False, "solved": None, "mistakes": [], "explained": 0, "sources": {}, "turns": [],
         "review": None, "note": None, "started": learner.now().isoformat(timespec="seconds"), "ended": None}
    learner.save_lesson(s)
    return s


def push(s: dict, step: str, reply: dict, kind: str | None = None):
    s["turns"].append({"who": "next", "step": step, "kind": kind, "at": learner.now().isoformat(timespec="seconds"),
                       **{k: reply.get(k) for k in ("say", "diagram", "question", "grade", "misconception", "claims", "runs")}})


def local(s: dict, step: str, say: str, question=None, kind=None):
    push(s, step, {"say": say, "question": question, "claims": [], "runs": []}, kind)


def pose(s: dict, question: dict, asked: str):
    """A new question: hints, tries and the photo of the last one are over."""
    s.update(question=question, asked=asked, asked_at=time.time(), hints=0, tries=0, waiting="answer", then=None)
    if asked != "why":
        s["graded"] = None
        _photos.pop(s["id"], None)


def wait_for_next(s: dict, then: str):
    s.update(question=None, asked=None, waiting="continue", then=then)


def first_step(s: dict) -> str:
    if s["mode"] in ("check", "teachback"):
        return "try"
    if s["mode"] != "debate" and not learner.is_fresh(s["concept"]["id"]):
        return "diagnose"
    return after_diagnose(s)


def after_diagnose(s: dict) -> str:
    if s["remedial"]:
        return "teach"
    return "try" if s["mode"] == "practice" else "hook"


def settle(s: dict, step: str, reply: dict):
    """The step is done: decide what the lesson waits for. Only this and graded() move a lesson."""
    s["step"] = step
    push(s, step, reply)
    if reply.get("live_test"):
        return pause(s)
    if step in ("diagnose", "try", "transfer"):
        pose(s, reply["question"], step)
    elif step == "hook":
        wait_for_next(s, "try" if s["mode"] == "socratic" else "teach")
    elif step == "teach":
        s["explained"] += 1
        s["remedial"] = False
        wait_for_next(s, "try")


def pause(s: dict):
    s["waiting"] = "paused"
    local(s, s["step"], "This looks like a test or quiz that’s still open, so I’ll stop here. Once you’ve handed it in, "
                        "I’ll gladly teach the whole topic.", kind="paused")


_BEFORE = ("step", "question", "asked", "asked_at", "hints", "tries", "misses", "streak", "difficulty", "remedial", "learned", "solved", "mistakes")


def graded(s: dict, reply: dict, evidence: int | None = None):
    """Apply a grade. Correct is the only way from respond to transfer."""
    grade, asked = reply["grade"], s["asked"]
    before = {k: copy.deepcopy(s[k]) for k in _BEFORE}
    question = s["question"]
    s["step"] = "respond"
    s["tries"] += 1
    clean = s["hints"] == 0 and s["tries"] == 1
    if grade == "correct":
        s["misses"] = 0
        if asked != "why":
            s["difficulty"] = min(5, s["difficulty"] + 1)
            s["solved"] = {"problem": question["text"], "answer": s["answer"] or "(photo)", "clean": clean}
        if asked == "transfer":
            s["learned"] = clean
            wait_for_next(s, "close")
        elif asked == "try" and s["mode"] in ("practice", "socratic") and s["streak"] + 1 < CHAIN:
            s["streak"] += 1
            wait_for_next(s, "try")
        elif asked == "try" and reply.get("question"):
            pose(s, reply["question"], "why")           # right: now, why does it work?
        else:
            wait_for_next(s, "transfer")
    else:
        s["misses"] += 1
        if reply.get("misconception") and reply["misconception"] not in s["mistakes"]:
            s["mistakes"].append(reply["misconception"])
        if s["misses"] >= MISSES_TO_STEP_BACK:          # a fourth explanation won't help: is the ground under it solid?
            s.update(misses=0, remedial=True, streak=0)
            wait_for_next(s, "diagnose")
        elif grade == "partly":                         # the same problem again, now that he knows what's missing
            s.update(question=reply.get("question") or question, waiting="answer", then=None)
        else:
            s.update(streak=0, difficulty=max(1, s["difficulty"] - 1))
            wait_for_next(s, "try" if s["mode"] == "socratic" else "teach")
    s["graded"] = {"before": before, "grade": grade, "evidence": evidence}


# ── What each step is told ────────────────────────────────────────────────────

def task_for(s: dict, step: str) -> str:
    if step == "diagnose":
        if s["remedial"]:
            pre = ", ".join(p.replace("_", " ") for p in s["concept"]["prerequisites"]) or "the idea underneath this one"
            return (f"He has now missed this idea three times. Do not explain it again. Test what it rests on: {pre}. "
                    "Ask 1 to 3 short questions about that only, together in question.text.")
        return "Ask 1 to 3 short questions, together in question.text (number them if there is more than one). say is one short sentence: what they are for."
    if step == "hook":
        return ("At most 70 words: one concrete situation that makes him want the idea. Use what his diagnostic answers show, if there are any. "
                "Do not name the rule, derive it or correct him yet, and ask nothing.")
    if step == "teach":
        extra = ""
        if s["explained"] or s["mistakes"]:
            extra = (f" He has seen {s['explained']} explanation(s) already; they are in the turns. Yours must work differently: another "
                     "representation, another starting point or another example, not other words.")
        if s["mistakes"]:
            extra += f" Aim it straight at this misconception: {s['mistakes'][-1]}."
        if s["remedial"]:
            extra += " Start from the prerequisite his last answers were about, and build up from there."
        return "Teach one idea. Ask nothing: the task comes next." + extra
    if step == "try":
        how = {"teachback": "Ask him to teach you the idea in his own words, with one example.",
               "debate": ("Say in one sentence what the thesis claims and what it rests on. Then ask for his strongest objection to it." if s.get("thesis")
                          else "Put your strongest objection to him and ask him to answer it."),
               "socratic": "Ask the next question of the chain. Each one is a small step beyond what he just said."}.get(
                   s["mode"], "Give one new problem, unlike any in the turns, at the given difficulty.")
        return how + " Solve it yourself with calculate first and make sure it has one clear answer, but do not show that. say is one short sentence and gives no method."
    if step == "transfer":
        return ("Pose one problem that needs the same idea in a setting unlike everything in the turns. Do not say which idea it needs. "
                "Solve it yourself first, but do not show that. say is one short sentence and gives no method.")
    if step == "close":
        return ("Exactly three lines in say, separated by line breaks: the idea, "
                + (f"his mistake to watch for ({s['mistakes'][-1]})" if s["mistakes"] else "the mistake people make most here")
                + ", the next step. Do not give a review date; NEXT adds it.")
    raise ValueError(step)


def grade_task(s: dict) -> str:
    q = s["question"]
    head = (f"He answered this question: {json.dumps(q['text'], ensure_ascii=False)}\nHis answer is the last turn"
            + (" and the attached photo." if s["turns"][-1].get("photo") else ".") +
            " Solve the question yourself first, with calculate, and only then read his answer line by line."
            " At most 110 words. A correct method that differs from yours is correct. The right result from wrong reasoning is not.")
    if s["asked"] == "why":
        return head + (" This was the question about why it works. Grade the reasoning: it is correct if the key reason is there, even if"
                       " short or informal. question is null if it is correct, otherwise one sharper question.")
    end = " If it is correct, " + ("ask in question why the method works, not for another result."
                                   if s["asked"] == "try" and not (s["mode"] in ("practice", "socratic") and s["streak"] + 1 < CHAIN)
                                   else "say what made it work in one sentence, and question is null.")
    return head + end + (" If it is wrong, quote his first wrong line and name the misconception, but do not give the answer or teach it again: that is the next step."
                         " If it is partly right, say what is missing without filling it in, and question is null.")


def hint_task(s: dict, level: int) -> str:
    return (f"He asked for a hint on the open question: {json.dumps(s['question']['text'], ensure_ascii=False)}\n"
            f"Give hint {level} of 5, which is {HINTS[level - 1]}. " +
            ("" if level == 5 else "Go no further than that: do not give the answer. ") + "question and grade are null.")


# ── Running a lesson ──────────────────────────────────────────────────────────

async def _reply(gen, box: dict):
    async for ev in gen:
        if ev["type"] == "_reply":
            box["reply"] = ev["reply"]
        else:
            yield ev


async def plan(s: dict):
    known = [c["id"] for c in learner.concepts()][:60]
    content = explain.data_block("SCREEN", s["context"] or {}) + "\nKNOWN: " + json.dumps(known) + "\nHe asked for: " + json.dumps(s["topic"], ensure_ascii=False)
    r = await agent._async_client().messages.create(
        **explain.request_kwargs((PROMPTS / "tutor_plan.md").read_text(), content, PLAN_SCHEMA, 900))
    if r.stop_reason != "end_turn":
        raise LessonError("The model didn’t return a usable plan. Try again.")
    p = json.loads("".join(b.text for b in r.content if b.type == "text"))
    if not s["mode_chosen"]:
        s["mode"] = pick_mode(s["topic"], p)
    s.update(title=one_line(p["title"], 60) or s["title"], goal=mend(p["goal"].strip())[:300], subject=p["subject"], fast=p["fast_changing"],
             homework=p["homework"] or bool(HOMEWORK.search(s["topic"])) or bool(s.get("coach")),
             concept={"id": learner.concept_id(p["concept"]), "name": learner.concept_id(p["concept"]).replace("_", " "),
                      "subject": p["subject"], "prerequisites": [learner.concept_id(x) for x in p["prerequisites"][:3]]})
    screen = json.dumps((s["context"] or {}).get("CONTEXT") or {}, ensure_ascii=False)
    live = p["live_test"] or bool(LIVE.search(screen))
    s["step"] = "goal"
    local(s, "goal", s["goal"])
    s["then"] = first_step(s)
    if live:
        pause(s)


async def run_to(s: dict, step: str, ctl):
    """Run steps until the lesson needs Steve."""
    if step == "goal":
        yield {"type": "tool", "tool": "plan"}
        await plan(s)
        learner.save_lesson(s)
        yield {"type": "lesson", "lesson": view(s)}
        if s["waiting"] == "paused":
            return
        step = s["then"]
    if step == "try" and s["mode"] == "check" and not s["explained"] and not s["graded"]:
        s["step"] = "try"
        q = {"text": "Show me your work: the problem and every line you wrote. Type it, or add a photo.", "kind": "proof", "choices": []}
        local(s, "try", "I’ll look for the first step that goes wrong.", q)
        pose(s, q, "try")
        learner.save_lesson(s)
        return
    box = {}
    async for ev in _reply(ask(s, step, task_for(s, step), asks=step in ("diagnose", "try", "transfer"), ctl=ctl), box):
        yield ev
    r = box["reply"]
    if step not in ("diagnose", "try", "transfer"):
        r["question"] = None
    settle(s, step, r)
    if step == "close":
        finish(s)
    learner.save_lesson(s)


async def on_answer(s: dict, text: str, images: list[str], ctl):
    turn = {"who": "steve", "text": text, "photo": bool(images), "at": learner.now().isoformat(timespec="seconds")}
    if s["waiting"] == "answer" and not images and SOLUTION.search(text):
        async for ev in on_hint(s, ctl, direct=True):
            yield ev
        return
    s["turns"].append(turn)
    if s["waiting"] == "answer" and s["asked"] == "diagnose":
        async for ev in run_to(s, after_diagnose(s), ctl):
            yield ev
        return
    box = {}
    if s["waiting"] != "answer":                        # a remark or a question between two steps
        async for ev in _reply(ask(s, s["step"], "His last turn is a question or remark about this step. Answer it briefly and correctly. "
                                   "Do not move on. question and grade are null.", images=images, ctl=ctl), box):
            yield ev
        box["reply"]["question"] = None
        push(s, s["step"], box["reply"], "aside")
        learner.save_lesson(s)
        return
    if images:
        _photos[s["id"]] = images
    async for ev in _reply(ask(s, "respond", grade_task(s), grading=True, images=images or _photos.get(s["id"], ()), ctl=ctl), box):
        yield ev
    r = box["reply"]
    if r["live_test"]:
        push(s, "respond", r)
        pause(s)
    elif r["grade"] is None:                            # not an attempt: the question stays open
        r["question"] = None
        push(s, s["step"], r, "aside")
    else:
        push(s, "respond", r)
        evidence = None
        if s["asked"] != "why":
            s["answer"] = text
            evidence = learner.add_evidence(
                s["concept"], lesson_id=s["id"], problem=s["question"]["text"], answer=text or "(photo)", grade=r["grade"],
                hints_used=s["hints"], misconception=r["misconception"], minutes=round(min(60.0, (time.time() - (s["asked_at"] or time.time())) / 60), 2))
        weigh = s.get("thesis") and s["asked"] != "why" and r["grade"] in ("correct", "partly")
        graded(s, r, evidence)
        if weigh:                                       # he may have found a flaw: NEXT decides that apart from the debate
            import thesis.run
            started = thesis.run.from_debate(s["thesis"], text)
            local(s, "respond", "I’m weighing your objection against the evidence now. If it holds, the thesis gets a new version with your name on the change. "
                  "Theses shows the result." if started else "I’ve written your objection down in Theses. It can’t be weighed right now.", kind="aside")
    learner.save_lesson(s)


async def on_hint(s: dict, ctl, direct=False):
    if s["waiting"] != "answer" or s["asked"] == "diagnose":
        raise LessonError("There’s no open problem to give a hint for.")
    most  = 4 if s["homework"] and not s["tries"] else 5        # homework: his own attempt comes first
    if s.get("coach"):
        most, direct = 2, False                             # his own thesis: no step of it is ever worked out for him
    level = most if direct and most == 5 else min(most, s["hints"] + 1)
    box = {}
    async for ev in _reply(ask(s, s["step"], hint_task(s, level), ctl=ctl), box):
        yield ev
    r = box["reply"]
    r["question"] = None
    if direct and most == 4:
        r["say"] = "This is homework, so try it once yourself first. Here is a hint.\n\n" + r["say"]
    push(s, s["step"], r, "hint")
    s["hints"] = level
    if level == 5:                                      # solved for him: it proves nothing, so a new problem follows
        s["streak"] = 0
        wait_for_next(s, "transfer" if s["asked"] == "transfer" else "try")
    learner.save_lesson(s)


async def on_side(s: dict, action: str, ctl):
    """Another way, or why: more explanation without moving the lesson."""
    if s["step"] in ("goal", "diagnose", "close") or s["waiting"] == "paused":
        raise LessonError("There’s nothing to explain yet at this step.")
    open_q = " A question is open. Do not solve it or give its answer away." if s["waiting"] == "answer" else ""
    task = ("Explain the current idea another way: a different representation, starting point or example than every explanation in the turns."
            if action == "another_way" else "He asks why. Give the reason behind your last statement, one level deeper, from something more basic.")
    box = {}
    async for ev in _reply(ask(s, s["step"], task + open_q + " question and grade are null.", ctl=ctl), box):
        yield ev
    box["reply"]["question"] = None
    push(s, s["step"], box["reply"], action)
    s["explained"] += action == "another_way"
    if s["waiting"] == "answer":
        s["hints"] = max(1, s["hints"])                 # help while a problem is open is a hint
    learner.save_lesson(s)


async def on_disagree(s: dict, text: str, ctl):
    if not s["turns"] or s["step"] in ("goal", "diagnose"):
        raise LessonError("There’s nothing to disagree with yet.")
    s["turns"].append({"who": "steve", "text": text or "I disagree.", "photo": False, "at": learner.now().isoformat(timespec="seconds")})
    g = s["graded"]
    task = ("He says you are wrong. Forget your earlier result and solve the matter again from the start, with calculate. Then say who is right "
            "and show the line that settles it. Do not give in to be polite, and do not defend yourself out of habit. If you were wrong, say exactly "
            "what was wrong and correct every later statement that depended on it. question is null.")
    if g:
        task += (f" His last graded answer got “{g['grade']}” for the question {json.dumps(g['before']['question']['text'], ensure_ascii=False)}. "
                 "Set grade to what that answer deserves after your recheck, even if it is the same.")
    if s["waiting"] == "answer" and not (g and s["asked"] == g["before"]["asked"]):
        task += " A question is open. Do not give its answer away."
    box = {}
    async for ev in _reply(ask(s, "respond", task, grading=bool(g), images=_photos.get(s["id"], ()) if g else (), ctl=ctl), box):
        yield ev
    r = box["reply"]
    r["question"] = None
    push(s, "respond", r, "recheck")
    if g and r["grade"] and r["grade"] != g["grade"]:
        s.update(copy.deepcopy(g["before"]))            # as if the first grade had never been given
        if g["evidence"]:
            learner.change_grade(g["evidence"], r["grade"], r["misconception"])
        graded(s, r, g["evidence"])
    learner.save_lesson(s)


async def on_action(s: dict, action: str, body: dict, ctl):
    if action == "next":
        if s["waiting"] != "continue":
            raise LessonError("This step is waiting for your answer.")
        gen = run_to(s, s["then"], ctl)
    elif action == "hint":
        gen = on_hint(s, ctl)
    elif action in ("another_way", "why"):
        gen = on_side(s, action, ctl)
    elif action == "disagree":
        gen = on_disagree(s, str(body.get("text") or "").strip()[:MAX_TEXT], ctl)
    elif action == "quiz":
        if not s["goal"]:
            raise LessonError("The lesson hasn’t started yet.")
        if s["waiting"] == "paused":
            raise LessonError("The lesson is paused.")
        gen = run_to(s, "try", ctl)
    elif action == "skip":
        gen = skip(s, ctl)
    elif action == "mode":
        if body.get("mode") not in MODES:
            raise LessonError("Unknown mode.")
        s.update(mode=body["mode"], mode_chosen=True, streak=0)
        learner.save_lesson(s)
        return
    elif action == "resume":
        if s["waiting"] == "paused":
            s["waiting"] = "answer" if s["question"] else "continue"
            learner.save_lesson(s)
        return
    else:
        finish(s)
        learner.save_lesson(s)
        return
    async for ev in gen:
        yield ev


async def skip(s: dict, ctl):
    """Past a step, never past the proof: a skipped problem is replaced, a skipped transfer isn't learned."""
    if s["waiting"] == "continue":
        step = s["then"]
    elif s["asked"] == "diagnose":
        step = after_diagnose(s)
    elif s["asked"] == "transfer":
        step = "close"
    else:
        step = "try"
    async for ev in run_to(s, step, ctl):
        yield ev


def finish(s: dict):
    """End the lesson: schedule the review and write the note."""
    if s["ended"]:
        return
    s.update(step="close", waiting="done", then=None, question=None, asked=None, ended=learner.now().isoformat(timespec="seconds"))
    _photos.pop(s["id"], None)
    last = next((t["grade"] for t in reversed(s["turns"]) if t.get("grade")), None)
    if last and s["concept"]:
        # One change of box per lesson, from how it ended.
        s["review"] = learner.schedule(s["concept"]["id"], "clean" if s["learned"] else "wrong" if last == "wrong" else "helped")
    if s["explained"] or last:
        try:
            s["note"] = write_note(s)
        except Exception as e:                          # no vault: the lesson still ends
            print(f"[tutor] no note: {type(e).__name__}", flush=True)


def write_note(s: dict) -> str:
    day  = learner.now().date().isoformat()
    slug = re.sub(r"[^\w]+", "-", s["title"].lower()).strip("-")[:50] or "lesson"
    rel, n = f"AI/lessons/{day}-{slug}.md", 2
    while T._obsidian_path(rel).exists():
        rel, n = f"AI/lessons/{day}-{slug}-{n}.md", n + 1
    closing = next((t["say"] for t in reversed(s["turns"]) if t["who"] == "next" and t["step"] == "close"), "")
    solved  = s["solved"]
    body = [f"---\ndate: {day}\nsubject: {s['subject']}\nconcept: {s['concept']['id']}\nlearned: {str(s['learned']).lower()}\n---",
            f"# {s['title']}", "## Idea\n" + (closing or s["goal"]),
            "## Mistake to watch for\n" + ("\n".join(f"- {m}" for m in s["mistakes"]) or "None this time."),
            "## Solved problem\n" + (f"{solved['problem']}\n\n**Steve’s answer:** {solved['answer']}"
                                     + ("" if solved["clean"] else "\n\n(Solved with help.)") if solved else "None yet."),
            "## Next review\n" + (s["review"] or "Not scheduled.")]
    T._obsidian_write(rel, "\n\n".join(body) + "\n")
    return rel


def view(s: dict) -> dict:
    keys = ("id", "topic", "title", "goal", "subject", "mode", "homework", "step", "waiting", "then", "question", "asked", "hints",
            "learned", "mistakes", "turns", "review", "note", "started", "ended")
    return {**{k: s[k] for k in keys}, "steps": list(STEPS), "photo_kept": s["id"] in _photos}


# ── From a small bubble, and opening the window ───────────────────────────────

def open_window(lesson: str | None = None, frame: list | None = None, follow=None):
    """Ask the app to show the tutor. With a target's frame, the overlay also draws a tail to it."""
    item = {"id": "tutor", "kind": "tutor", "asked": True, "open": secrets.token_hex(4), "lesson": lesson, "display_id": None,
            "target": {"frame": frame} if frame and follow else None, "body": {}, "actions": []}
    overlay.channel.set("tutor", item)
    if item["target"]:
        threading.Thread(target=_tail, args=(item, follow), daemon=True).start()
    else:
        threading.Timer(8, _drop, (item["open"],)).start()


def _drop(nonce: str):
    if (overlay.channel.snapshot()["state"].get("tutor") or {}).get("open") == nonce:
        overlay.channel.set("tutor", None)


def _tail(item: dict, follow):
    """Keep the tail on the target until Steve drags the window away or the target is gone."""
    try:
        misses = 0
        while (now := overlay.channel.snapshot()["state"].get("tutor")) and now["open"] == item["open"]:
            f = follow.frame()
            misses = 0 if f else misses + 1
            if misses >= 2:
                break
            if f and f != now["target"]["frame"]:
                overlay.channel.set("tutor", {**item, "target": {"frame": f}})
            time.sleep(explain.FOLLOW_S)
    except Exception as e:
        print(f"[tutor] tail: {type(e).__name__}", flush=True)
    _drop(item["open"])


def _on_event(body: dict):
    if body["id"] == "tutor" and body["type"] == "detached":
        overlay.channel.set("tutor", None)


overlay.listeners.append(_on_event)


def from_bubble(b, open_it=True) -> str:
    """A lesson about what a bubble explains, with the same target and context."""
    t = b.target
    context = {**explain._facts(t), "explained": [b.texts[n]["text"] for n in sorted(b.texts)]}
    name = ax._name(t) if t["role"] not in ("Region", "Selection") else (t["value"] or "")
    where = f"Part of {t['window']}" if t.get("window") else "What I pointed at on my screen"
    s = new(one_line(name, 120) or one_line(where, 120), context=context)
    frame, follow = b.frame, b.follow            # the bubble's own follower: for a spot in a picture that isn't the element's frame
    b.close()
    if open_it:
        open_window(s["id"], frame, follow)
    return s["id"]


def open_tutor():
    """“Open the tutor”: about the open bubble if there is one."""
    b = explain.current()
    if b and b.kind == "teach" and b.target and b.texts:
        from_bubble(b)
    else:
        open_window()


# ── Routes ────────────────────────────────────────────────────────────────────

router = APIRouter()
_bad = lambda text, code=400: JSONResponse({"error": text}, status_code=code)


async def _json(request: Request) -> dict | None:
    try:
        body = await request.json()
        return body if isinstance(body, dict) else None
    except Exception:
        return None


@router.post("/api/tutor/start")
async def start_lesson(request: Request):
    body = await _json(request)
    if body is None or (body.get("mode") and body["mode"] not in MODES):
        return _bad("body must be {topic, mode?, from_bubble?}")
    if body.get("from_bubble"):
        b = explain.current()
        if request.state.remote or b is None or b.id != body["from_bubble"] or b.kind != "teach" or not b.target:
            return _bad("That bubble is closed.", 404)
        return {"lesson_id": from_bubble(b, open_it=False)}
    topic = body.get("topic")
    if not isinstance(topic, str) or not topic.strip() or len(topic) > 2000:
        return _bad("topic must be 1 to 2000 characters")
    return {"lesson_id": new(topic.strip(), body.get("mode"))["id"]}


@router.post("/api/tutor/open")             # Mac only, see main._LOCAL_ONLY
async def open_route():
    await asyncio.to_thread(open_tutor)
    return {"ok": True}


@router.get("/api/tutor")
def list_lessons():
    return {"lessons": learner.recent_lessons()}


@router.get("/api/tutor/{lesson_id}")
def get_lesson(lesson_id: str):
    s = learner.load_lesson(lesson_id)
    return view(s) if s else _bad("No such lesson.", 404)


def _stream(lesson_id: str, remote: bool, words_: str, make):
    """Run one request on a lesson as server-sent events. One at a time per lesson."""
    async def events():
        lock = _locks.setdefault(lesson_id, asyncio.Lock())
        if lock.locked():
            yield {"type": "error", "error": "Still working on the last step."}
            return
        async with lock:
            s = learner.load_lesson(lesson_id)
            if s["ended"]:
                yield {"type": "done", "reply": "", "lesson": view(s)}
                return
            if not remote:
                approvals.stop.resume()
            ctl = C.begin_run(words_, remote=remote)
            yield {"type": "start", "model": config.get().get("model"), "mode": s["mode"]}
            try:
                async for ev in make(s, ctl):
                    yield ev
                say = next((t["say"] for t in reversed(s["turns"]) if t["who"] == "next"), "")
                yield {"type": "done", "reply": say, "lesson": view(s)}
            except Stopped:
                yield {"type": "error", "error": agent.STOPPED}
            except LessonError as e:
                yield {"type": "error", "error": str(e)}
            except anthropic.APIStatusError as e:
                yield {"type": "error", "error": f"The model answered with an error ({e.status_code})."}
            except anthropic.APIConnectionError:
                yield {"type": "error", "error": "NEXT can’t reach the model. Check the internet connection."}
            except Exception as e:
                print(f"[tutor] {type(e).__name__}: {e}", flush=True)
                yield {"type": "error", "error": "Something went wrong with this step. Try again."}
            finally:
                ctl.finish()

    async def sse():
        async for ev in events():
            yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
    return StreamingResponse(sse(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"})


@router.post("/api/tutor/{lesson_id}/answer")
async def answer(lesson_id: str, request: Request):
    body = await _json(request)
    text, images = (body or {}).get("text") or "", (body or {}).get("images") or []
    if not isinstance(text, str) or len(text) > MAX_TEXT or not isinstance(images, list) or len(images) > MAX_IMAGES \
            or any(not isinstance(i, str) or len(i) > MAX_IMAGE for i in images) or not (text.strip() or images):
        return _bad(f"body must be {{text, images?}}: up to {MAX_TEXT} characters and {MAX_IMAGES} JPEG photos")
    if learner.load_lesson(lesson_id) is None:
        return _bad("No such lesson.", 404)
    return _stream(lesson_id, request.state.remote, text, lambda s, ctl: on_answer(s, text.strip(), images, ctl))


@router.post("/api/tutor/{lesson_id}/action")
async def action(lesson_id: str, request: Request):
    body = await _json(request)
    if body is None or body.get("action") not in ACTIONS:
        return _bad("action must be one of " + ", ".join(ACTIONS))
    if learner.load_lesson(lesson_id) is None:
        return _bad("No such lesson.", 404)
    return _stream(lesson_id, request.state.remote, "", lambda s, ctl: on_action(s, body["action"], body, ctl))


@router.get("/api/learner")
def get_learner():
    return {"concepts": learner.concepts(), "due": learner.due()}


@router.delete("/api/learner/{concept}")
def delete_concept(concept: str):
    return {"ok": True} if learner.forget(concept) else _bad("No record of that.", 404)
