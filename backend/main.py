from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from fastapi.responses import StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import base64
import hmac
import re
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
from tools import _obsidian_write, OBSIDIAN_VAULT, mode_names
import config as cfgmod
import agent
import scheduler as sched
import research_agent as ra
import news_pipeline as news
import vault
import approvals
import commands
import explain
import guard
import overlay
import actions
import recipes
import tutor
import thesis.explore
import thesis.run
from origin_guard import EXTENSION_ORIGIN, OriginGuard, DEV_ORIGINS

load_dotenv()

# ── CORS ──────────────────────────────────────────────────────────────────────
# CORS_ORIGINS env var: comma-separated list, e.g.
#   http://localhost:8000,https://mymac.tail1234.ts.net
# Unset, only NEXT's own pages and dev servers may call the API (see origin_guard.py).
_extra_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()]
CORS_ORIGINS   = ["*"] if "*" in _extra_origins else DEV_ORIGINS + _extra_origins

# ── Auth ──────────────────────────────────────────────────────────────────────
# API paths that require Bearer token (when NEXT_AUTH_TOKEN is set).
# Static assets and /health are exempt. The WebSocket checks for itself.
_AUTH_TOKEN  = os.getenv("NEXT_AUTH_TOKEN", "")
_AUTH_PATHS  = ("/tts", "/config", "/modes", "/vault",
    "/chat", "/stt", "/upload", "/memory",
    "/schedule", "/news", "/research", "/screenshot", "/shutdown", "/api", "/agents",
)

# These show or control the Mac's screen, so they never answer another device.
_LOCAL_ONLY  = ("/screenshot", "/api/explain", "/api/overlay", "/api/control/resume", "/api/tutor/open",
                "/api/guard", "/api/recipes", "/api/actions", "/api/thesis/explore")
# These need the token even when NEXT_AUTH_TOKEN was never set, which means: refused.
_TOKEN_ALWAYS = ("/api/approvals", "/api/control")
_LOCAL_HOSTS  = ("127.0.0.1", "::1", "localhost")


def is_remote(request) -> bool:
    """True for anything that didn't start on this Mac. Tailscale's proxy connects from
    127.0.0.1, so its headers and the host name count too. Works for WebSockets as well."""
    if not request.client or request.client.host not in _LOCAL_HOSTS:
        return True
    if "x-forwarded-for" in request.headers or "tailscale-user-login" in request.headers:
        return True
    return (request.url.hostname or "").lower().endswith(".ts.net")


def token_ok(request) -> bool:
    given = request.headers.get("Authorization", "")
    return bool(_AUTH_TOKEN) and hmac.compare_digest(given.encode(), f"Bearer {_AUTH_TOKEN}".encode())


class _AuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        request.state.remote, request.state.token_ok = is_remote(request), token_ok(request)
        if request.state.remote:
            if path.startswith(_LOCAL_ONLY):
                return JSONResponse({"error": "Only available on the Mac itself."}, status_code=403)
            needs = path.startswith(_AUTH_PATHS) if _AUTH_TOKEN else path.startswith(_TOKEN_ALWAYS)
            if needs and not request.state.token_ok:
                return JSONResponse({"error": "Unauthorized"}, status_code=401)
        return await call_next(request)

app = FastAPI()

# Order matters: CORSMiddleware must be before AuthMiddleware so CORS
# pre-flight OPTIONS requests are answered before auth is checked.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[*CORS_ORIGINS, EXTENSION_ORIGIN],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(_AuthMiddleware)
# Added last, so it runs first.
app.add_middleware(OriginGuard, api_paths=(*_AUTH_PATHS, "/health", "/ws"), extra_origins=_extra_origins)
app.include_router(commands.router)      # /api/mode
app.include_router(overlay.router)       # /api/overlay
app.include_router(explain.router)       # /api/explain
app.include_router(tutor.router)         # /api/tutor, /api/learner
app.include_router(guard.router)         # /api/guard
app.include_router(approvals.router)     # /api/approvals, /api/control
app.include_router(actions.router)       # /api/actions
app.include_router(recipes.router)       # /api/recipes
app.include_router(thesis.explore.router)
app.include_router(thesis.run.router)    # /api/thesis

app.router.on_startup.append(explain.start_hover)
app.router.on_startup.append(guard.start)
app.router.on_startup.append(recipes.start)
app.router.on_startup.append(thesis.run.boot)
app.router.on_startup.append(thesis.explore.start)

db = MemoryDB()

# ── Health ────────────────────────────────────────────────────────────────────
# Auth-exempt — the frontend polls this to show connection status.

@app.get("/health")
async def health():
    c = cfgmod.get()
    return {"status": "ok", "auth": bool(_AUTH_TOKEN), "model": c["model"], "effort": c["effort"]}

# ── Config & modes ────────────────────────────────────────────────────────────
# Prompt assembly lives in agent.py: system_prompt.md (+ placeholders) +
# prompts/modes/<intent>.md + long-term memory note. All read fresh per request.

@app.get("/config")
async def get_config():
    return cfgmod.get()

@app.patch("/config")
async def patch_config(request: Request):
    patch = await request.json()
    if not isinstance(patch, dict):
        return JSONResponse({"error": "body must be a JSON object"}, status_code=400)
    return cfgmod.update(patch)

@app.get("/modes")
async def get_modes():
    return {"modes": ["normal"] + mode_names(), "default": cfgmod.get().get("default_mode", "normal")}


# ── Request models ─────────────────────────────────────────────────────────────

class ChatReq(BaseModel):
    message: str
    screen:  str | None = None       # legacy single-image field, still honored
    screens: list[str] = []          # multi-monitor — one entry per display
    images:  list[str] = []          # user-attached photos (base64 JPEG), e.g. from the phone
    intent:  str | None = None

    def all_screens(self) -> list[str]:
        """Every image the model should see this turn: screenshots first, then attached photos."""
        shots = self.screens or ([self.screen] if self.screen else [])
        return shots + [i for i in self.images if i]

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

def _history() -> list[dict]:
    return db.get_recent(int(cfgmod.get().get("history_messages", 20)))


@app.post("/chat")
async def chat(req: ChatReq, request: Request):
    """Non-streaming, tool-capable. Same shape as before: reply / tools / media."""
    if (done := commands.handle(req.message, request.state.remote, bool(req.images))):
        return done                      # instant command: no LLM, nothing saved
    result = await agent.complete(req.message, req.all_screens(), _history(), req.intent, request.state.remote)
    if result.get("reply"):
        db.save(req.message, result["reply"])
    return result


@app.post("/chat/stream")
async def chat_stream(req: ChatReq, request: Request):
    """SSE stream. Events: text | tool | media | done | error."""
    command = commands.handle(req.message, request.state.remote, bool(req.images))   # instant command: no LLM, nothing saved
    history = [] if command else _history()

    async def generate():
        if command:
            for ev in commands.sse_events(command):
                yield f"data: {json.dumps(ev)}\n\n"
            return
        reply = ""
        try:
            async for ev in agent.run(req.message, req.all_screens(), history, req.intent, request.state.remote):
                if ev["type"] == "done":
                    reply = ev["reply"]
                yield f"data: {json.dumps(ev)}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'type': 'error', 'error': str(e)})}\n\n"
            return
        if reply:
            db.save(req.message, reply)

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
    import ax
    path = f"/tmp/next_screen_{display_id}.png"
    try:
        r = subprocess.run(["screencapture", "-x", "-t", "png", "-D", str(display_id), path],
                            timeout=5, capture_output=True)
        if r.returncode != 0:
            return None
        img = Image.open(path).convert("RGB")
        img = ax.mask_private(img, ax.display_area(display_id))
    finally:
        Path(path).unlink(missing_ok=True)
    # Cap width at 1280px — keeps base64 well under Claude's 10 MB image limit
    if img.width > 1280:
        ratio = 1280 / img.width
        img = img.resize((1280, int(img.height * ratio)), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=70)
    return base64.b64encode(buf.getvalue()).decode()

def _capture_all() -> list[str]:
    n = _display_count_cached()
    with overlay.hidden_for_capture():
        return [img for d in range(1, n + 1) if (img := _capture_display(d))]

_display_cache: dict = {"n": 0, "at": 0.0}

def _display_count_cached() -> int:
    import time
    if time.time() - _display_cache["at"] > 60:
        _display_cache.update(n=_display_count(), at=time.time())
    return _display_cache["n"]

@app.get("/screenshot")
async def screenshot():
    """Capture every display. Runs in a worker thread — screencapture and
    system_profiler take up to several seconds and must not block the event loop."""
    import asyncio
    try:
        images = await asyncio.to_thread(_capture_all)
        if not images:
            return {"images": [], "image": None, "error": "no displays captured"}
        # "image" kept for back-compat — first display only
        return {"images": images, "image": images[0]}
    except Exception as e:
        return {"images": [], "image": None, "error": str(e)}

@app.get("/memory")
async def memory():
    return {"messages": db.get_recent(20)}

@app.get("/memory/facts")
async def memory_facts():
    """Long-term memory note (My Knowledge & Prefs page)."""
    from tools import _obsidian_path
    note = cfgmod.get().get("memory_note", "AI/memory.md")
    p = _obsidian_path(note)
    text = p.read_text(errors="replace") if p.exists() else ""
    facts = [l[2:].strip() for l in text.splitlines() if l.startswith("- ")]
    return {"path": note, "content": text, "facts": facts}

@app.put("/memory/facts")
async def memory_facts_write(request: Request):
    """Overwrite the memory note. Body: {"content": "..."} or {"facts": ["...", ...]}."""
    from tools import _obsidian_path
    body = await request.json()
    note = cfgmod.get().get("memory_note", "AI/memory.md")
    p = _obsidian_path(note)
    if "facts" in body and isinstance(body["facts"], list):
        content = "\n".join(f"- {f.strip()}" for f in body["facts"] if f and f.strip()) + "\n"
    else:
        content = str(body.get("content", ""))
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content)
    return {"ok": True, "path": note, "facts": [l[2:].strip() for l in content.splitlines() if l.startswith("- ")]}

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


# ── Obsidian vault graph ──────────────────────────────────────────────────────

@app.get("/vault/graph")
async def vault_graph(force: bool = False):
    import asyncio
    return await asyncio.to_thread(vault.graph, force)

@app.get("/vault/note")
async def vault_note(path: str):
    return vault.note(path)


# ── News endpoints ─────────────────────────────────────────────────────────────

@app.get("/news")
async def get_news(force: bool = False):
    items = await news.fetch(force)
    return {"items": items, "count": len(items)}


# ── WebSocket for real-time research/schedule pushes ──────────────────────────

# ── Agent cursors — the Electron overlay long-polls this ──────────────────────

@app.get("/agents/cursors")
async def agent_cursors(since: int = -1):
    """Cursor positions (macOS points) and colours of working agents. Waits up to 20 s for a change."""
    import asyncio
    import computer
    if since == computer.cursors.version:
        return await asyncio.to_thread(computer.cursors.wait, since, 20.0)
    return computer.cursors.snapshot()


@app.get("/agents/status")
async def agent_status():
    import computer
    return {"permissions": computer.permissions(), "mouse": computer.mouse.holder(),
            "cursors": computer.cursors.snapshot()["cursors"]}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    import asyncio
    if is_remote(ws) and not token_ok(ws):
        await ws.close(code=1008)
        return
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

async def _edge_tts_bytes(text: str, voice: str, rate: str, pitch: str) -> bytes:
    import edge_tts
    communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
    buf = io.BytesIO()
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio":
            buf.write(chunk["data"])
    return buf.getvalue()


@app.post("/tts")
async def tts(request: Request):
    import asyncio
    import numpy as np
    from fastapi.responses import Response

    body   = await request.json()
    text   = body.get("text", "").strip()
    cfg    = cfgmod.get()
    engine = (body.get("engine") or cfg.get("tts_engine", "kokoro")).lower()
    voice  = body.get("voice") or cfg.get("tts_voice", "bm_daniel")
    speed  = float(body.get("speed") or cfg.get("tts_speed", 1.05))
    if not text:
        return JSONResponse({"error": "no text"}, status_code=400)

    def _run_kokoro():
        import soundfile as sf
        pipe    = _get_kokoro()
        chunks  = [audio for _, _, audio in pipe(text, voice=voice, speed=speed)]
        samples = np.concatenate(chunks)
        buf     = io.BytesIO()
        sf.write(buf, samples, 24000, format='WAV')
        buf.seek(0)
        return buf.read()

    if engine != "edge":
        try:
            wav_bytes = await asyncio.to_thread(_run_kokoro)
            return Response(content=wav_bytes, media_type="audio/wav")
        except Exception as exc:
            print(f"[TTS] Kokoro failed ({exc}), falling back to Edge TTS")

    edge_voice = body.get("edge_voice") or cfg.get("tts_edge_voice", "en-GB-RyanNeural")
    edge_rate  = body.get("edge_rate")  or cfg.get("tts_edge_rate", "+8%")
    edge_pitch = body.get("edge_pitch") or cfg.get("tts_edge_pitch", "-5Hz")
    try:
        mp3_bytes = await _edge_tts_bytes(text, edge_voice, edge_rate, edge_pitch)
        if not mp3_bytes:
            return JSONResponse({"error": "Edge TTS produced empty audio"}, status_code=502)
        return Response(content=mp3_bytes, media_type="audio/mpeg")
    except Exception as exc:
        return JSONResponse({"error": f"TTS failed: {exc}"}, status_code=502)

_whisper_model = None
_whisper_name  = None

def _get_whisper():
    """Load and cache the Whisper model named in config (re-loads if config changes)."""
    global _whisper_model, _whisper_name
    name = cfgmod.get().get("whisper_model", "small.en")
    if _whisper_model is None or _whisper_name != name:
        import whisper
        _whisper_model, _whisper_name = whisper.load_model(name), name
    return _whisper_model


def stt_prompt() -> str:
    """Whisper initial_prompt: listing expected terms strongly biases recognition toward them."""
    vocab = [v for v in cfgmod.get().get("stt_vocabulary", []) if v]
    base  = "Conversational speech with technical and scientific terms."
    return base + (" Vocabulary: " + ", ".join(vocab) + "." if vocab else "")


def apply_stt_corrections(text: str) -> str:
    """Apply exact heard→meant fixes from config (case-insensitive, whole words)."""
    import re as _re
    for heard, meant in (cfgmod.get().get("stt_corrections") or {}).items():
        if heard:
            text = _re.sub(rf"\b{_re.escape(heard)}\b", meant, text, flags=_re.I)
    return text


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
        import numpy as np, whisper
        model  = _get_whisper()
        sound  = whisper.load_audio(tmp_path)
        result = model.transcribe(
            sound, language="en", fp16=False,
            condition_on_previous_text=False,
            initial_prompt=stt_prompt(),
        )
        text = apply_stt_corrections(result["text"].strip())
        if not text:     # loudness only, never the audio: tells a dead mic from unclear speech
            rms = float(np.sqrt(np.mean(sound ** 2))) if len(sound) else 0.0
            print(f"[STT] no words in {len(sound) / 16000:.1f}s of audio, level {20 * np.log10(max(rms, 1e-6)):.0f} dB", flush=True)
        return text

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


# ── Serve the frontends (must be last — catches all unmatched routes) ────────
#   /hud/   desktop HUD    (frontend/dist)   ← desktop browsers are redirected here
#   /       mobile chat    (chat/dist)       ← phones, Electron, or /?m=1
#   Build both with ./build.sh

from fastapi.responses import FileResponse, RedirectResponse

_HUD_DIST  = Path(__file__).parent.parent / "frontend" / "dist"
_CHAT_DIST = Path(__file__).parent.parent / "chat" / "dist"

_MOBILE_UA = re.compile(r"iPhone|iPad|iPod|Android|Mobile|Electron", re.I)

@app.get("/", include_in_schema=False)
async def root(request: Request, m: str | None = None, widget: str | None = None):
    ua = request.headers.get("user-agent", "")
    # ?m=1 (manual override) and ?widget=1 (the Electron menu-bar panel — always desktop
    # Chromium UA, never "mobile") both mean: skip the HUD redirect, serve the chat app.
    if _HUD_DIST.exists() and m is None and widget is None and not _MOBILE_UA.search(ua):
        return RedirectResponse("/hud/", status_code=302)
    if _CHAT_DIST.exists():
        return FileResponse(_CHAT_DIST / "index.html")
    if _HUD_DIST.exists():
        return RedirectResponse("/hud/", status_code=302)
    return JSONResponse({"error": "no frontend built — run ./build.sh"}, status_code=404)

if _HUD_DIST.exists():
    # SPA-aware: real files are served as-is, any other /hud/* path (React
    # Router routes like /hud/workspace) falls back to index.html.
    @app.get("/hud/{path:path}", include_in_schema=False)
    async def hud(path: str):
        target = (_HUD_DIST / path).resolve() if path else None
        if target and target.is_file() and str(target).startswith(str(_HUD_DIST.resolve())):
            return FileResponse(target)
        return FileResponse(_HUD_DIST / "index.html")
if _CHAT_DIST.exists():
    app.mount("/", StaticFiles(directory=str(_CHAT_DIST), html=True), name="chat-frontend")
