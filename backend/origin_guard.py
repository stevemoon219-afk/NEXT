"""
Keeps other websites out of the local API.

Any page open in the user's browser can send requests to http://localhost:8000. CORS only
stops it reading the answer, not causing the effect, so requests are refused here first:

  * Host must be one of ours (stops DNS rebinding).
  * Origin, when sent, must be the page's own host, a local dev server or CORS_ORIGINS.
  * The one browser extension with a fixed ID, NEXT Guard, may use /api/guard and nothing else.
  * Without an Origin, a cross-site call to the API is refused unless it comes from the
    Electron app, whose notch island is a local file. Websites can't change the user agent.

Plain ASGI so it covers the WebSocket too.
"""
from urllib.parse import urlsplit

DEV_ORIGINS  = [f"http://{h}:{p}" for h in ("localhost", "127.0.0.1") for p in (8000, 5174, 5175)]
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
# From the public key in extension/manifest.json. Never allow all extensions.
EXTENSION_ORIGIN = "chrome-extension://ghmdgjmdbplpigmnlefpffaemgbopgke"


class OriginGuard:
    def __init__(self, app, api_paths=(), extra_origins=()):
        self.app       = app
        self.api_paths = tuple(api_paths)
        self.any       = "*" in extra_origins          # explicit opt-out via CORS_ORIGINS=*
        self.origins   = {o.rstrip("/").lower() for o in (*DEV_ORIGINS, *extra_origins)}
        self.hosts     = _LOCAL_HOSTS | {urlsplit(o).hostname for o in extra_origins if "//" in o}

    def allowed(self, path: str, headers: dict) -> bool:
        if self.any:
            return True
        host = headers.get("host", "").lower()
        try:
            name = urlsplit(f"//{host}").hostname or ""
        except ValueError:
            return False
        if name not in self.hosts and not name.endswith(".ts.net"):     # phone, over Tailscale
            return False
        origin = headers.get("origin", "").lower()
        if origin:
            if origin == EXTENSION_ORIGIN:
                return name in _LOCAL_HOSTS and path.startswith("/api/guard/")
            if origin in self.origins:
                return True
            return origin in (f"http://{host}", f"https://{host}")
        if headers.get("sec-fetch-site") == "cross-site" and path.startswith(self.api_paths):
            return "electron/" in headers.get("user-agent", "").lower()
        return True

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket"):
            headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
            if not self.allowed(scope["path"], headers):
                if scope["type"] == "websocket":
                    await receive()
                    await send({"type": "websocket.close", "code": 1008})
                    return
                body = b'{"error": "This site may not use NEXT."}'
                await send({"type": "http.response.start", "status": 403,
                            "headers": [(b"content-type", b"application/json"),
                                        (b"content-length", str(len(body)).encode())]})
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, send)
