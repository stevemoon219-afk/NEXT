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

import config
import tools as T

_client = None

def _async_client():
    global _client
    if _client is None:
        _client = anthropic.AsyncAnthropic()
    return _client

_PLACEHOLDERS = ("assistant_name", "callsign", "honorific", "user_name")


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
    mode = T.mode_text(intent)
    if mode:
        extra.append(_fill(mode, cfg))
    if extra:
        blocks.append({"type": "text", "text": "\n\n".join(extra)})

    if cfg.get("prompt_cache", True):
        blocks[-1]["cache_control"] = {"type": "ephemeral"}
    return blocks


def tool_list(cfg: dict) -> list[dict]:
    disabled = list(cfg.get("disabled_tools", []))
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


def _request_kwargs(cfg: dict, intent: str, messages: list) -> dict:
    st = settings_for(cfg, intent)
    return dict(
        model=st["model"],
        max_tokens=st["max_tokens"],
        system=system_blocks(intent, cfg),
        tools=tool_list(cfg),
        messages=messages,
        thinking={"type": "adaptive", "display": st["thinking_display"]},
        output_config={"effort": st["effort"]},
    )


async def run(message: str, screens: list[str], history: list[dict], intent: str = "normal"):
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
        if rounds > st["max_rounds"]:
            yield {"type": "error", "error": f"Tool loop exceeded {st['max_rounds']} rounds."}
            break
        try:
            async with _async_client().messages.stream(**_request_kwargs(cfg, intent, messages)) as stream:
                async for event in stream:
                    if event.type == "content_block_delta" and event.delta.type == "text_delta":
                        full_text += event.delta.text
                        yield {"type": "text", "text": event.delta.text}
                    elif event.type == "content_block_delta" and event.delta.type == "thinking_delta" and event.delta.thinking:
                        thinking += event.delta.thinking
                        yield {"type": "thinking", "text": event.delta.thinking}
                    elif event.type == "content_block_stop" and thinking and not thinking.endswith("\n"):
                        thinking += "\n"
                    elif event.type == "content_block_start" and event.content_block.type == "server_tool_use":
                        yield {"type": "tool", "tool": event.content_block.name, "input": "", "out": "(server-side)"}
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
            results.append({"type": "tool_result", "tool_use_id": b.id,
                            "content": str(out), "is_error": str(out).startswith("Tool error")})
        messages.append({"role": "user", "content": results})
        if full_text and not full_text.endswith("\n"):
            full_text += "\n"

    yield {"type": "done", "reply": full_text.strip(), "tools": tool_log, "media": media,
           "thinking": thinking.strip(), "model": st["model"], "effort": st["effort"]}


async def complete(message: str, screens: list[str], history: list[dict], intent: str = "normal") -> dict:
    """Non-streaming convenience: drain run() and return the final dict."""
    final = {"reply": "", "tools": [], "media": None, "thinking": ""}
    async for ev in run(message, screens, history, intent):
        if ev["type"] == "done":
            final = {k: ev[k] for k in ("reply", "tools", "media", "thinking", "model", "effort")}
        elif ev["type"] == "error":
            final["reply"] = final["reply"] or f"Error: {ev['error']}"
            final["error"] = ev["error"]
    return final
