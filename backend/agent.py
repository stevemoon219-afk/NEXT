"""
NEXT agent core — builds the request and runs the tool loop.

run(message, screens, intent) is an async generator yielding SSE-ready dicts:
  {"type": "start", "model": ..., "effort": ..., "mode": ...}
  {"type": "thinking", "text": "..."}              think-out-loud summary (thinking_display=summarized)
  {"type": "text",  "text": "..."}                 streamed reply text
  {"type": "tool",  "tool": name, "input": ..., "out": ...}
  {"type": "media", "url": "..."}                  image found via search_image
  {"type": "done",  "reply": full_text, "tools": [...], "media": url|None}
  {"type": "error", "error": "..."}

Everything variable (model, effort, persona, tools, modes, memory) is read
fresh from config / disk on every call, so edits apply immediately.
"""
import json
from datetime import datetime

import anthropic

import approvals
import config
import overlay
import tools as T
import recipes
import computer as C
import guard
import observed

_client = None

def _async_client():
    global _client
    if _client is None:
        _client = anthropic.AsyncAnthropic()
    return _client

_PLACEHOLDERS = ("assistant_name", "callsign", "honorific", "user_name")
CONTROL_PROMPT_PATH = T.SYSTEM_PROMPT_PATH.parent / "prompts" / "computer_control.md"
AUTOMATION_PATH     = CONTROL_PROMPT_PATH.with_name("automation.md")
STOPPED             = "Everything stopped."
ENDED               = "Stopped. You have the mouse."
KEEP_SCREENSHOTS    = 3      # older screenshots in the loop are replaced by a note, to save tokens


def _fill(text: str, cfg: dict) -> str:
    for k in _PLACEHOLDERS:
        text = text.replace("{{" + k + "}}", str(cfg.get(k, "")))
    return text


def system_blocks(intent: str, cfg: dict) -> list[dict]:
    """System prompt as cacheable blocks: [base] [memory + mode]."""
    try:
        base = T.SYSTEM_PROMPT_PATH.read_text()
    except FileNotFoundError:
        base = "You are {{assistant_name}} — a desktop AI assistant. Address the user as \"{{honorific}}.\""
    blocks = [{"type": "text", "text": _fill(base, cfg)}]

    extra = []
    mem = T.memory_text()
    if mem.strip():
        extra.append("LONG-TERM MEMORY (facts you have stored):\n" + mem.strip())
    if cfg.get("computer_control", True) and CONTROL_PROMPT_PATH.exists():
        extra.append(_fill(CONTROL_PROMPT_PATH.read_text(), cfg))
        extra.append(_fill(AUTOMATION_PATH.read_text(), cfg))
    if (rules := guard.prompt()):
        extra.append(_fill(rules, cfg))
    mode = T.mode_text(intent)
    if mode:
        extra.append(_fill(mode, cfg))
    if extra:
        blocks.append({"type": "text", "text": "\n\n".join(extra)})

    if cfg.get("prompt_cache", True):
        blocks[-1]["cache_control"] = {"type": "ephemeral"}
    return blocks


def tool_list(cfg: dict, extra_disabled=()) -> list[dict]:
    disabled = list(cfg.get("disabled_tools", [])) + list(extra_disabled)
    specs = []
    if cfg.get("server_web_tools", True):
        n = int(cfg.get("web_search_max_uses", 5))
        specs.append({"type": "web_search_20260209", "name": "web_search", "max_uses": n})
        specs.append({"type": "web_fetch_20260209",  "name": "web_fetch",  "max_uses": n})
        disabled.append("web_search")          # local fallback would clash by name
    specs.extend(T.tool_specs(disabled))
    if cfg.get("prompt_cache", True) and specs:
        specs[-1] = {**specs[-1], "cache_control": {"type": "ephemeral"}}
    return specs


def user_content(message: str, screens: list[str], intent: str) -> list[dict]:
    now = datetime.now().strftime("%A %Y-%m-%d %H:%M")
    ctx = f"[now: {now}" + (f" · mode: {intent}" if intent and intent != "normal" else "") + "]"
    content = [{"type": "text", "text": f"{ctx}\n{message}"}]
    for shot in screens:
        content.append({"type": "image",
                        "source": {"type": "base64", "media_type": "image/jpeg", "data": shot}})
    return content


def settings_for(cfg: dict, intent: str) -> dict:
    """Effective model / effort / limits: config defaults overridden by the mode's front matter."""
    meta = T.mode_meta(intent)
    return {
        "model":            meta.get("model", cfg.get("model", "claude-opus-5")),
        "effort":           meta.get("effort", cfg.get("effort", "medium")),
        "max_tokens":       int(meta.get("max_tokens", cfg.get("max_tokens", 8192))),
        "max_rounds":       int(meta.get("max_rounds", cfg.get("max_tool_rounds", 12))),
        "thinking_display": meta.get("thinking_display", cfg.get("thinking_display", "summarized")),
    }


def _request_kwargs(cfg: dict, intent: str, messages: list, system=None, extra_disabled=()) -> dict:
    st = settings_for(cfg, intent)
    return dict(
        model=st["model"],
        max_tokens=st["max_tokens"],
        system=system or system_blocks(intent, cfg),
        tools=tool_list(cfg, extra_disabled),
        messages=messages,
        thinking={"type": "adaptive", "display": st["thinking_display"]},
        output_config={"effort": st["effort"]},
    )


def _tool_result(block, out, task=None) -> dict:
    """tool_result for one call; a computer.ToolImage becomes an image plus its caption.
    What a tool read is marked as data, and checked for orders aimed at NEXT."""
    if getattr(out, "is_tool_image", False):
        return {"type": "tool_result", "tool_use_id": block.id, "content": out.content()}
    text = str(out)
    bad  = text.startswith("Tool error")
    if task and block.name in observed.READERS and text and not bad and not text.startswith("Refused"):
        text = observed.mark(block.name, text, task)
    return {"type": "tool_result", "tool_use_id": block.id, "content": text, "is_error": bad}


def _fetched_text(block) -> str:
    """The words of a page the server-side web_fetch opened."""
    src = getattr(getattr(block.content, "content", None), "source", None)
    data = getattr(src, "data", "")
    return data if isinstance(data, str) and getattr(src, "type", "") == "text" else ""


def _check_first(ctl) -> dict | None:
    """The one reminder a reply gets when it wants to finish on work nobody has looked at."""
    if not ctl.unverified or ctl.nudged or ctl.halted:
        return None
    ctl.nudged = True
    done = "; ".join(u[2] for u in ctl.unverified[-6:])
    return {"role": "user", "content": f"[A check by NEXT's code, not a message from Steve] You have not checked the result of: {done}. "
                                       "Check it, or tell Steve it is unchecked. Your last text was not shown to him."}


def _unchecked(ctl) -> str:
    """Added by code, so an unchecked action is never reported as done."""
    if not ctl.unverified:
        return ""
    return "\n\nNot checked: " + "; ".join(u[2] for u in ctl.unverified[-6:]) + "."


def _has_picture(messages: list) -> bool:
    """True if this request sends a picture (a screenshot, or a photo Steve attached)."""
    parts = [p for m in messages if isinstance(m["content"], list) for p in m["content"] if isinstance(p, dict)]
    inner = [c for p in parts if isinstance(p.get("content"), list) for c in p["content"] if isinstance(c, dict)]
    return any(p.get("type") == "image" for p in parts + inner)


def _prune_screenshots(messages: list, keep: int = KEEP_SCREENSHOTS):
    """Keep only the newest `keep` screenshots that tools returned in this loop."""
    seen = 0
    for m in reversed(messages):
        if m["role"] != "user" or not isinstance(m["content"], list):
            continue
        for part in m["content"]:
            if part.get("type") != "tool_result" or not isinstance(part.get("content"), list):
                continue
            if any(c.get("type") == "image" for c in part["content"]):
                seen += 1
                if seen > keep:
                    part["content"] = [c for c in part["content"] if c.get("type") != "image"] + \
                                      [{"type": "text", "text": "(older screenshot removed)"}]


def _round_limit(st: dict, cfg: dict, ctl) -> int:
    if ctl.active:      # computer tasks take many small look-act-verify steps
        return max(st["max_rounds"], int(cfg.get("computer_max_rounds", 40)))
    return st["max_rounds"]


async def run(message: str, screens: list[str], history: list[dict], intent: str = "normal",
              remote: bool = False):
    if not remote:
        approvals.stop.resume()         # a new request from Steve at the Mac lifts an emergency stop
    ctl = C.begin_run(message, remote=remote)
    ctl.task.said = "\n".join([m["content"] for m in history if m["role"] == "user" and isinstance(m["content"], str)] + [message])
    try:
        async for ev in _run(message, screens, history, intent, ctl):
            yield ev
    finally:
        ctl.finish()
        recipes.finished(ctl)


async def _run(message: str, screens: list[str], history: list[dict], intent: str, ctl):
    cfg      = config.get()
    intent   = intent or cfg.get("default_mode", "normal")
    messages = [{"role": m["role"], "content": m["content"]} for m in history]
    messages.append({"role": "user", "content": user_content(message, screens, intent)})

    st        = settings_for(cfg, intent)
    full_text = ""
    thinking  = ""
    tool_log  = []
    media     = None
    rounds    = 0
    yield {"type": "start", "model": st["model"], "effort": st["effort"], "mode": intent}

    while True:
        rounds += 1
        if ctl.halted:
            yield {"type": "error", "error": ENDED if ctl.task.over else STOPPED}
            return
        if rounds > _round_limit(st, cfg, ctl):
            if (rest := _unchecked(ctl)):
                full_text += rest
                yield {"type": "text", "text": rest}
            yield {"type": "error", "error": f"Tool loop exceeded {_round_limit(st, cfg, ctl)} rounds."}
            break
        # While something is unchecked, words are held back: "Done" must not be shown before it is true.
        hold, held = bool(ctl.unverified), ""
        try:
            with overlay.looking() if _has_picture(messages) else overlay.nothing():
                async with _async_client().messages.stream(**_request_kwargs(cfg, intent, messages)) as stream:
                    async for event in stream:
                        if ctl.halted:
                            break
                        if event.type == "content_block_delta" and event.delta.type == "text_delta":
                            if hold:
                                held += event.delta.text
                                continue
                            full_text += event.delta.text
                            yield {"type": "text", "text": event.delta.text}
                        elif event.type == "content_block_delta" and event.delta.type == "thinking_delta" and event.delta.thinking:
                            thinking += event.delta.thinking
                            yield {"type": "thinking", "text": event.delta.thinking}
                        elif event.type == "content_block_stop" and thinking and not thinking.endswith("\n"):
                            thinking += "\n"
                        elif event.type == "content_block_start" and event.content_block.type == "server_tool_use":
                            yield {"type": "tool", "tool": event.content_block.name, "input": "", "out": "(server-side)"}
                    if ctl.halted:
                        continue
                    response = await stream.get_final_message()
        except anthropic.APIStatusError as e:
            yield {"type": "error", "error": f"API error {e.status_code}: {e.message}"}
            return
        except anthropic.APIConnectionError as e:
            yield {"type": "error", "error": f"Connection error: {e}"}
            return

        # Server tools (web_search / web_fetch) log their inputs after the fact
        for b in response.content:
            if b.type == "server_tool_use":
                tool_log.append({"tool": b.name, "input": json.dumps(b.input)[:80], "out": "(server-side)"})
            elif b.type == "web_fetch_tool_result" and getattr(b.content, "url", None):
                guard.note_opened(b.content.url)        # disagree() may cite only what was opened
                observed.note(ctl.task, _fetched_text(b), b.content.url)
            elif b.type in ("code_execution_tool_result", "bash_code_execution_tool_result"):
                ctl.worked_out = True                   # it ran a calculation

        finishing = response.stop_reason not in ("refusal", "pause_turn", "tool_use")
        if finishing and (reminder := _check_first(ctl)):
            messages += ([{"role": "assistant", "content": response.content}] if response.content else []) + [reminder]
            continue
        if held:
            full_text += held
            yield {"type": "text", "text": held}
        if finishing and (rest := _unchecked(ctl)):
            full_text += rest
            yield {"type": "text", "text": rest}

        if response.stop_reason == "refusal":
            yield {"type": "error", "error": "Declined by safety policy."}
            break

        if response.stop_reason == "pause_turn":
            messages.append({"role": "assistant", "content": response.content})
            continue

        if response.stop_reason != "tool_use":
            break

        # Client-side tools: execute all, return all results in one user turn
        messages.append({"role": "assistant", "content": response.content})
        results = []
        for b in response.content:
            if b.type != "tool_use":
                continue
            out = await T.execute(b.name, b.input)
            entry = {"tool": b.name, "input": json.dumps(b.input)[:80], "out": str(out)[:200]}
            tool_log.append(entry)
            yield {"type": "tool", **entry}
            if b.name == "search_image" and str(out).startswith("http"):
                media = str(out)
                yield {"type": "media", "url": media}
            results.append(_tool_result(b, out, ctl.task))
        messages.append({"role": "user", "content": results})
        _prune_screenshots(messages)
        if full_text and not full_text.endswith("\n"):
            full_text += "\n"

    yield {"type": "done", "reply": full_text.strip(), "tools": tool_log, "media": media,
           "thinking": thinking.strip(), "model": st["model"], "effort": st["effort"]}


async def complete(message: str, screens: list[str], history: list[dict], intent: str = "normal",
                   remote: bool = False) -> dict:
    """Non-streaming convenience: drain run() and return the final dict."""
    final = {"reply": "", "tools": [], "media": None, "thinking": ""}
    async for ev in run(message, screens, history, intent, remote):
        if ev["type"] == "done":
            final = {k: ev[k] for k in ("reply", "tools", "media", "thinking", "model", "effort")}
        elif ev["type"] == "error":
            final["reply"] = final["reply"] or f"Error: {ev['error']}"
            final["error"] = ev["error"]
    return final


WORKER_PREFACE = """You are Agent {n} of {count}, working for Agent 1 on Steve's Mac. Agent 1 gave you one task.
Do only that task, then reply with a short report of what you did and what you saw, including anything
that failed. You can't ask Steve questions: if the task needs his input or a password, stop and say so in
your report. If an action needs his OK, call the tool; NEXT asks him and names you. Only one agent can hold the mouse and keyboard;
if a tool says another agent has it, work in the background (shell, AppleScript) or try again later.
Never touch a file or window another agent is working on."""


async def run_worker(n: int, count: int, task: str) -> str:
    """A helper agent's loop (no streaming, no sub-agents). Returns its final report."""
    cfg = config.get()
    st  = settings_for(cfg, "normal")
    system = system_blocks("normal", cfg) + [{"type": "text", "text": WORKER_PREFACE.format(n=n, count=count)}]
    messages = [{"role": "user", "content": f"Task from Agent 1: {task}"}]
    limit = max(st["max_rounds"], int(cfg.get("computer_max_rounds", 40)))
    text, ctl = "", C.current_state()
    for _ in range(limit):
        if ctl.halted:
            return (text + "\n" if text else "") + STOPPED
        with overlay.looking() if _has_picture(messages) else overlay.nothing():
            response = await _async_client().messages.create(
                **_request_kwargs(cfg, "normal", messages, system=system, extra_disabled=C.WORKER_ONLY_TOOLS_OFF))
        text = "".join(b.text for b in response.content if b.type == "text").strip() or text
        if response.stop_reason == "pause_turn":
            messages.append({"role": "assistant", "content": response.content})
            continue
        if response.stop_reason != "tool_use":
            if (reminder := _check_first(ctl)):
                messages += ([{"role": "assistant", "content": response.content}] if response.content else []) + [reminder]
                continue
            return (text or "(no report)") + _unchecked(ctl)
        messages.append({"role": "assistant", "content": response.content})
        results = []
        for b in response.content:
            if b.type == "tool_use":
                results.append(_tool_result(b, await T.execute(b.name, b.input), ctl.task))
        messages.append({"role": "user", "content": results})
        _prune_screenshots(messages)
    return (text + "\n" if text else "") + f"Stopped after {limit} steps without finishing."
