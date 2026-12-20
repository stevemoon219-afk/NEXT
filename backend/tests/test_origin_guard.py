"""Run from backend/:  python3 -m unittest tests.test_origin_guard -v"""
import os, sys, tempfile, unittest
from pathlib import Path

os.environ["HOME"] = tempfile.mkdtemp(prefix="next-test-home-")
os.environ["ANTHROPIC_API_KEY"] = "test-not-a-key"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from origin_guard import OriginGuard

G = OriginGuard(None, ("/api", "/chat", "/shutdown", "/screenshot"), ("https://my.example",))
LOCAL, PHONE = "localhost:8000", "mac.tail1.ts.net"


class Guard(unittest.TestCase):
    def check(self, want, path, host, **h):
        h = {k.replace("_", "-"): v for k, v in h.items()}
        with self.subTest(path=path, host=host, **h):
            self.assertEqual(G.allowed(path, {"host": host, **h}), want)

    def test_ours(self):
        self.check(True, "/chat", LOCAL, origin="http://localhost:8000")          # HUD
        self.check(True, "/chat", LOCAL, origin="http://localhost:5174")          # HUD dev server
        self.check(True, "/chat", PHONE, origin="https://mac.tail1.ts.net")       # phone
        self.check(True, "/chat", LOCAL, origin="https://my.example")             # CORS_ORIGINS
        self.check(True, "/api/mode", LOCAL)                                      # curl, Electron main
        self.check(True, "/chat", LOCAL, sec_fetch_site="cross-site", user_agent="X Electron/33.4")  # island
        self.check(True, "/", LOCAL, sec_fetch_site="cross-site", user_agent="Chrome")   # following a link

    def test_others(self):
        self.check(False, "/chat", LOCAL, origin="https://evil.example")
        self.check(False, "/shutdown", LOCAL, origin="null")                      # sandboxed iframe
        self.check(False, "/shutdown", LOCAL, origin="http://localhost:3000")     # some other local site
        self.check(False, "/chat", LOCAL, origin="http://localhost:8000.evil.example")
        self.check(False, "/chat", LOCAL, origin="https://evil.example", user_agent="Electron/33")
        self.check(False, "/screenshot", LOCAL, sec_fetch_site="cross-site", user_agent="Chrome")    # <img>
        self.check(False, "/chat", "evil.example:8000", origin="http://evil.example:8000")           # DNS rebinding
        self.check(False, "/chat", PHONE, origin="https://other.tail1.ts.net")


if __name__ == "__main__":
    unittest.main()
