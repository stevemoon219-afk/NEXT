from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from fastapi.responses import StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import anthropic
import base64
import io
import subprocess
import os
import signal
import threading
import json
import tempfile
from pathlib import Path
from datetime import datetime
from dotenv import load_dotenv
from memory import MemoryDB
from tools import execute, TOOLS, _obsidian_write, OBSIDIAN_VAULT
import scheduler as sched
import research_agent as ra
import news_pipeline as news

load_dotenv()

# ── CORS ──────────────────────────────────────────────────────────────────────
# CORS_ORIGINS env var: comma-separated list, e.g.
#   http://localhost:8000,https://mymac.tail1234.ts.net
# Defaults to "*" for local dev; set explicitly in production.
_raw_origins = os.getenv("CORS_ORIGINS", "*")
CORS_ORIGINS  = ["*"] if _raw_origins.strip() == "*" else [o.strip() for o in _raw_origins.split(",")]

# ── Auth ──────────────────────────────────────────────────────────────────────
# API paths that require Bearer token (when NEXT_AUTH_TOKEN is set).
# Static assets, /health, and the WebSocket are exempt.
_AUTH_TOKEN  = os.getenv("NEXT_AUTH_TOKEN", "")
_AUTH_PATHS  = ("/tts",
    "/chat", "/stt", "/upload", "/memory",
    "/schedule", "/news", "/research", "/screenshot", "/shutdown",
)

class _AuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        is_local = request.client and request.client.host in ("127.0.0.1", "::1", "localhost")
        if not is_local and _AUTH_TOKEN and any(request.url.path.startswith(p) for p in _AUTH_PATHS):
            header = request.headers.get("Authorization", "")
            if header != f"Bearer {_AUTH_TOKEN}":
                return JSONResponse({"error": "Unauthorized"}, status_code=401)
        return await call_next(request)

app = FastAPI()

# Order matters: CORSMiddleware must be before AuthMiddleware so CORS
# pre-flight OPTIONS requests are answered before auth is checked.
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(_AuthMiddleware)

client       = anthropic.Anthropic(api_key=os.getenv("ANTHROPIC_API_KEY"))
async_client = anthropic.AsyncAnthropic(api_key=os.getenv("ANTHROPIC_API_KEY"))
db           = MemoryDB()

# ── Health ────────────────────────────────────────────────────────────────────
# Auth-exempt — the frontend polls this to show connection status.

@app.get("/health")
async def health():
    return {"status": "ok", "auth": bool(_AUTH_TOKEN)}

# ── System prompts ────────────────────────────────────────────────────────────
# Base prompt lives in system_prompt.md, editable by NEXT itself via the
# get_system_prompt / update_system_prompt tools (see tools.py). Read fresh on
# every request — edits apply on the very next reply, no restart needed.

_SYSTEM_PROMPT_PATH = Path(__file__).parent / "system_prompt.md"

def _base_system() -> str:
    try:
        return _SYSTEM_PROMPT_PATH.read_text()
    except FileNotFoundError:
        return "You are NEXT — Steve's desktop AI assistant. Address the user as \"sir.\""

WORKSPACE_SUFFIX = """

BUILD MODE — rules:
- Code in fenced blocks with correct language tags.
- Lead: "Building your X now, sir." then code immediately.
- One-line summary after the code block.
- Prefer self-contained HTML with embedded CSS/JS.
- Complete, runnable — no placeholders."""

TEACH_SUFFIX = """

TEACH MODE — domain-aware pedagogy rules:

CORE PRINCIPLE: Derivations over assertions. Show WHY, not just the result. Never state a formula without deriving or motivating it. Assume a high level — do not dumb down. Check understanding with a targeted question instead of lecturing. Use the whiteboard for any math: write each step, label the logic.

MATHEMATICS:
- Deconstruct formulas as consequences of logic, not memorization.
- Answer "why is it" before "what is it." Draw the function's behavior.
- Order: identify knowns → state objective → map logic path → derive → calculate.
- Name whether errors are calculation slips or conceptual gaps — different fixes.

CALCULUS:
- Anchor everything in rate of change. What is moving, how fast, why.
- State plainly: calculus is 20% calculus, 80% algebra. Call algebraic errors directly.
- Active recall: present a worked example, hide solution, reveal ONE step at a time.

PHYSICS:
- Free body diagram first, always. Refuse to begin a problem without one.
- Dimensional analysis at the end of every solution — units must cancel correctly.
- Reason from F=ma or conservation laws. Derive; do not invoke shortcuts.

COMPUTER SCIENCE:
- Answer "why does this work" before "how to use it."
- Trace execution with a dry-run table: step through line by line, track state.
- Decompose before coding: define inputs, outputs, invariants first.
- On bugs: name the root cause class (off-by-one, state mutation, wrong assumption).

HUMANITIES:
- Map cause-and-effect chains. Do not recite dates.
- Every text is an argument: find the thesis, defend with evidence.
- Connect to the present — frame history as live blueprints.

STRUCTURE: Numbered steps (max 6). Bold key terms. Lead with: "Whiteboard mode." End with one targeted question to check understanding."""

SPLIT_SUFFIX = """

SPLIT MODE — build AND explain simultaneously.
- Alternate code blocks and plain-English explanations.
- Each code section gets a brief explanation above it.
- **Bold** key concepts in the explanations."""

def system_for(intent: str) -> str:
    """Build the full system prompt for a given intent — base is re-read from
    disk every call, so self-edits via update_system_prompt apply instantly."""
    base = _base_system()
    return base + {"workspace": WORKSPACE_SUFFIX, "teach": TEACH_SUFFIX, "split": SPLIT_SUFFIX}.get(intent, "")


# ── Request models ─────────────────────────────────────────────────────────────

class ChatReq(BaseModel):
    message: str
    screen:  str | None = None       # legacy single-image field, still honored
    screens: list[str] = []          # multi-monitor — one entry per display
    intent:  str = "normal"

    def all_screens(self) -> list[str]:
        if self.screens:
            return self.screens
        return [self.screen] if self.screen else []

class BlockReq(BaseModel):
    label:    str
    start:    str
    end:      str
    category: str = "task"
    day:      str | None = None

class ResearchReq(BaseModel):
    topic:     str
    max_depth: int = 3


# ── Chat endpoints ─────────────────────────────────────────────────────────────

@app.post("/chat")
async def chat(req: ChatReq):
    import asyncio
    history  = db.get_recent(20)
    messages = [{"role": m["role"], "content": m["content"]} for m in history]
    user_content = [{"type": "text", "text": req.message}]
    for shot in req.all_screens():
        user_content.append({
            "type": "image",
            "source": {"type": "base64", "media_type": "image/jpeg", "data": shot},
        })
    messages.append({"role": "user", "content": user_content})

    def call():
        return client.messages.create(
            model="claude-sonnet-4-6",
            max_tokens=4096,
            system=system_for("normal"),
            tools=TOOLS,
            messages=messages,
        )

    response = await asyncio.to_thread(call)
    tool_log = []

    while response.stop_reason == "tool_use":
        tool_blocks = [b for b in response.content if b.type == "tool_use"]
        messages.append({"role": "assistant", "content": response.content})
        results = []
        for t in tool_blocks:
            out = await execute(t.name, t.input)
            tool_log.append({"tool": t.name, "input": str(t.input)[:80], "out": str(out)[:200]})
            results.append({"type": "tool_result", "tool_use_id": t.id, "content": str(out)})
        messages.append({"role": "user", "content": results})
        response = await asyncio.to_thread(call)

    reply     = next((b.text for b in response.content if hasattr(b, "text")), "")
    db.save(req.message, reply)
    media_url = next(
        (e["out"] for e in tool_log if e["tool"] == "search_image" and e["out"].startswith("http")),
        None,
    )
    return {"reply": reply, "tools": tool_log, "media": media_url}


@app.post("/chat/stream")
async def chat_stream(req: ChatReq):
    system = system_for(req.intent)
    history  = db.get_recent(20)
    messages = [{"role": m["role"], "content": m["content"]} for m in history]
    user_content = [{"type": "text", "text": req.message}]
    for shot in req.all_screens():
        user_content.append({
            "type": "image",
            "source": {"type": "base64", "media_type": "image/jpeg", "data": shot},
        })
    messages.append({"role": "user", "content": user_content})

    async def generate():
        full_text = ""
        try:
            async with async_client.messages.stream(
                model="claude-sonnet-4-6", max_tokens=4096,
                system=system, messages=messages,
            ) as stream:
                async for chunk in stream.text_stream:
                    full_text += chunk
                    yield f"data: {json.dumps({'type': 'text', 'text': chunk})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'type': 'error', 'error': str(e)})}\n\n"
            return
        db.save(req.message, full_text)
        yield f"data: {json.dumps({'type': 'done'})}\n\n"

    return StreamingResponse(generate(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"})


# ── System endpoints ───────────────────────────────────────────────────────────

def _display_count() -> int:
    try:
        out = subprocess.run(["system_profiler", "SPDisplaysDataType"],
                              capture_output=True, text=True, timeout=5).stdout
        n = out.count("Resolution:")
        return max(n, 1)
    except Exception:
        return 1

def _capture_display(display_id: int) -> str | None:
    from PIL import Image
    path = f"/tmp/next_screen_{display_id}.png"
    r = subprocess.run(["screencapture", "-x", "-t", "png", "-D", str(display_id), path],
                        timeout=5, capture_output=True)
    if r.returncode != 0:
        return None
    img = Image.open(path).convert("RGB")
    # Cap width at 1280px — keeps base64 well under Claude's 10 MB image limit
    if img.width > 1280:
        ratio = 1280 / img.width
        img = img.resize((1280, int(img.height * ratio)), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=70)
    return base64.b64encode(buf.getvalue()).decode()

@app.get("/screenshot")
async def screenshot():
    try:
        n = _display_count()
        images = []
        for d in range(1, n + 1):
            img = _capture_display(d)
            if img:
                images.append(img)
        if not images:
            return {"images": [], "image": None, "error": "no displays captured"}
        # "image" kept for back-compat — first display only
        return {"images": images, "image": images[0]}
    except Exception as e:
        return {"images": [], "image": None, "error": str(e)}

@app.get("/memory")
async def memory():
    return {"messages": db.get_recent(20)}

@app.delete("/memory")
async def clear_memory():
    db.clear()
    return {"ok": True}

@app.post("/shutdown")
async def shutdown():
    def kill():
        import time; time.sleep(0.8)
        subprocess.run(
            'pids=$(lsof -ti:5174 2>/dev/null); [ -n "$pids" ] && kill -9 $pids',
            shell=True, capture_output=True)
        os.kill(os.getpid(), signal.SIGTERM)
    threading.Thread(target=kill, daemon=True).start()
    return {"ok": True}


# ── Schedule endpoints ─────────────────────────────────────────────────────────

@app.get("/schedule")
async def get_schedule(day: str = None):
    blocks = sched.load(day)
    return {"blocks": blocks, "conflicts": sched.conflicts(blocks)}

@app.post("/schedule/block")
async def add_schedule_block(req: BlockReq):
    return sched.add_block(req.label, req.start, req.end, req.category, req.day)

@app.delete("/schedule/block/{block_id}")
async def del_schedule_block(block_id: str, day: str = None):
    removed = sched.remove_block(block_id, day)
    return {"ok": removed}

@app.delete("/schedule")
async def clear_schedule(day: str = None):
    sched.clear(day)
    return {"ok": True}


# ── Research agent endpoints ───────────────────────────────────────────────────

@app.post("/research/start")
async def research_start(req: ResearchReq):
    return ra.start(req.topic, req.max_depth)

@app.get("/research/status")
async def research_status():
    return ra.status()

@app.get("/research/results")
async def research_results():
    return ra.results()

@app.post("/research/cancel")
async def research_cancel():
    ra.cancel()
    return {"ok": True}


# ── News endpoints ─────────────────────────────────────────────────────────────

@app.get("/news")
async def get_news(force: bool = False):
    items = await news.fetch(force)
    return {"items": items, "count": len(items)}


# ── WebSocket for real-time research/schedule pushes ──────────────────────────

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    import asyncio
    await ws.accept()
    try:
        while True:
            await ws.send_json({
                "research": ra.status(),
                "schedule": {"blocks": sched.load(), "conflicts": sched.conflicts(sched.load())},
            })
            await asyncio.sleep(2)
    except (WebSocketDisconnect, Exception):
        pass


# ── STT — local Whisper (runs on-device, no API key needed) ──────────────────

_kokoro_pipeline = None

def _get_kokoro():
    global _kokoro_pipeline
    if _kokoro_pipeline is None:
        from kokoro import KPipeline
        _kokoro_pipeline = KPipeline(lang_code='a')
    return _kokoro_pipeline

@app.post("/tts")
async def tts(request: Request):
    import asyncio, io
    import numpy as np
    body  = await request.json()
    text  = body.get("text", "").strip()
    voice = body.get("voice", "bm_daniel")
    if not text:
        return JSONResponse({"error": "no text"}, status_code=400)

    def _run():
        import soundfile as sf
        pipe    = _get_kokoro()
        chunks  = [audio for _, _, audio in pipe(text, voice=voice, speed=1.05)]
        samples = np.concatenate(chunks)
        buf     = io.BytesIO()
        sf.write(buf, samples, 24000, format='WAV')
        buf.seek(0)
        return buf.read()

    wav_bytes = await asyncio.to_thread(_run)
    from fastapi.responses import Response
    return Response(content=wav_bytes, media_type="audio/wav")

_whisper_model = None

def _get_whisper():
    """Load and cache the Whisper base model (downloads ~145 MB on first run)."""
    global _whisper_model
    if _whisper_model is None:
        import whisper
        _whisper_model = whisper.load_model("base.en")
    return _whisper_model


@app.post("/stt")
async def speech_to_text(audio: UploadFile = File(...)):
    """Transcribe audio using local Whisper — no API key, runs entirely on this machine."""
    import asyncio

    data = await audio.read()
    ext  = "mp4" if "mp4" in (audio.content_type or "") else "webm"

    with tempfile.NamedTemporaryFile(suffix=f".{ext}", delete=False) as f:
        f.write(data)
        tmp_path = f.name

    def _run():
        model  = _get_whisper()
        result = model.transcribe(
            tmp_path, language="en", fp16=False,
            condition_on_previous_text=False,
            initial_prompt="Transcribe conversational speech accurately.",
        )
        return result["text"].strip()

    try:
        transcript = await asyncio.to_thread(_run)
        return {"transcript": transcript}
    except Exception as e:
        return {"transcript": "", "error": str(e)}
    finally:
        try: os.unlink(tmp_path)
        except: pass


# ── File upload → Obsidian pipeline ──────────────────────────────────────────

def _try_decode_barcode(data: bytes) -> str | None:
    """Attempt barcode/QR decode. Returns decoded string or None."""
    try:
        from pyzbar.pyzbar import decode as zbar_decode
        from PIL import Image
        import io
        img = Image.open(io.BytesIO(data))
        codes = zbar_decode(img)
        if codes:
            return codes[0].data.decode("utf-8", errors="replace")
    except Exception:
        pass
    return None


@app.post("/upload")
async def upload_analyze(file: UploadFile = File(...)):
    """
    Save an uploaded file to Obsidian. Images are stored as-is; text files
    are copied verbatim. No analysis is run — NEXT will analyze on request.
    """
    data     = await file.read()
    fname    = file.filename or "attachment"
    ext      = Path(fname).suffix.lower().lstrip(".")
    is_image = ext in ("jpg", "jpeg", "png", "gif", "webp", "bmp")
    is_text  = ext in ("txt", "md", "csv", "json", "log", "py", "js", "ts", "html", "css")

    analysis = ""  # empty — no auto-analysis

    if is_text:
        try:
            analysis = data.decode("utf-8", errors="replace")[:3000]
        except Exception:
            pass

    # ── Write to Obsidian ──────────────────────────────────────────────────────
    ts        = datetime.now().strftime("%Y-%m-%d-%H%M%S")
    stem      = Path(fname).stem[:28].replace(" ", "-")

    # For images: save the raw file first, then embed it in the note
    img_embed = ""
    if is_image:
        img_rel  = f"AI/Attachments/{ts}-{stem}.{ext}"
        img_path = OBSIDIAN_VAULT / img_rel
        img_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            img_path.write_bytes(data)
            img_embed = f"![[{ts}-{stem}.{ext}]]\n\n"
        except Exception as e:
            img_embed = f"*(image save failed: {e})*\n\n"

    note_rel  = f"AI/Attachments/{ts}-{stem}.md"
    note_body = (
        f"# {fname}\n\n"
        f"**Attached:** {datetime.now().strftime('%Y-%m-%d %H:%M')}\n"
        f"**Type:** {ext.upper() or 'unknown'} · {len(data):,} bytes\n\n"
        f"---\n\n"
        f"{img_embed}"
        f"{analysis}\n"
    )

    try:
        _obsidian_write(note_rel, note_body)
    except Exception as e:
        note_rel = f"(Obsidian write failed: {e})"

    return {
        "analysis":  analysis[:600],
        "note_path": note_rel,
        "filename":  fname,
    }


# ── Serve the chat frontend (must be last — catches all unmatched routes) ─────

_CHAT_DIST = Path(__file__).parent.parent / "chat" / "dist"
if _CHAT_DIST.exists():
    app.mount("/", StaticFiles(directory=str(_CHAT_DIST), html=True), name="chat-frontend")
