"""Run from backend/:  python3 -m unittest tests.test_commands -v"""
import asyncio, json, os, sys, tempfile, unittest
from pathlib import Path
from unittest.mock import patch

# main.py opens ~/.next/memory.db on import: keep tests away from the real one.
os.environ["HOME"] = tempfile.mkdtemp(prefix="next-test-home-")
os.environ["ANTHROPIC_API_KEY"] = "test-not-a-key"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
import commands, main
from commands.mode import Mirror

ON = ["NEXT, stealth on", "next stealth on", "Next. Stealth on.", "Hey Next, stealth mode on!",
      "stealth mode", "Go stealth.", "go into stealth mode", "turn on stealth", "Turn stealth mode on",
      "enable stealth mode", "activate stealth", "enter stealth mode, please", "Okay Next, can you turn on stealth mode?",
      "stealth on, Next", "Next, next, stealth on now", "  STEALTH   ON  "]
OFF = ["stealth off", "NEXT, stealth off", "Next. Stealth off.", "Stealth of.", "turn off stealth mode",
       "turn stealth off", "exit stealth mode", "leave stealth", "disable stealth", "deactivate stealth mode",
       "stop stealth", "Next, stealth mode off please"]
OPEN = ["open the menu", "show the dashboard", "open NEXT", "Next, open Next.", "show me the HUD", "bring up the panel",
        "open the H.U.D.", "open full window", "can you show me your menu please"]
CLOSE = ["hide the menu", "close the dashboard", "hide the HUD", "close the panel", "Next, hide the menu."]
BUBBLES = {
    ("explain", True): ["what is this", "NEXT, what is this?", "Next. What's this?", "explain this", "What am I pointing at?"],
    ("tour", True):    ["teach me this screen", "Next, show me around", "how do I use this app?"],
    ("tutor", True):   ["open the tutor", "Next, open the big bubble"],
    ("hover", True):   ["hover teaching on", "turn on hover teaching"],
    ("hover", False):  ["hover teaching off", "turn hover teaching off", "Next, hover teaching of"],
    ("clear", True):   ["clear the bubbles", "close the bubbles", "Next, clear bubbles"],
}
NOT_BUBBLES = ["What is this error in my code about", "what is this song called", "explain this paragraph to me",
               "show me around Paris", "how do I use this app to edit video", "teach me calculus", "is hover teaching on?",
               "what is a hover board", "clear the browser history", "open the tutorial"]
CHAT = ["how does stealth mode work", "write a story about stealth", "open the menu for that restaurant",
        "turn stealth on in the game settings", "close next", "goodbye next", "stealth", "next", "open", "",
        "don't turn on stealth mode", "is stealth mode on?", "what is stealth mode", "show me a map of Paris",
        "open the next chapter", "what's next on the menu", "stealth on the enemy team", "turn it off",
        "show me the menu design you made", "open Spotify", "hide the file", "tell me about stealth aircraft",
        "I said stealth on yesterday", "stealth on " * 30]


class Parser(unittest.TestCase):
    def check(self, phrases, want):
        for p in phrases:
            with self.subTest(p):
                self.assertEqual(commands.match(p), want)
    def test_on(self):    self.check(ON,    {"command": "stealth", "value": True})
    def test_off(self):   self.check(OFF,   {"command": "stealth", "value": False})
    def test_open(self):  self.check(OPEN,  {"command": "hud", "value": True})
    def test_close(self): self.check(CLOSE, {"command": "hud", "value": False})
    def test_chat(self):  self.check(CHAT,  None)
    def test_bubbles(self):
        for (name, value), said in BUBBLES.items():
            self.check(said, {"command": name, "value": value})
    def test_not_bubbles(self): self.check(NOT_BUBBLES, None)


class MirrorWait(unittest.IsolatedAsyncioTestCase):
    def test_noop_and_toggle(self):
        m = Mirror()
        self.assertEqual(m.set(False)["rev"], 0)
        self.assertEqual((m.set("toggle")["stealth"], m.rev), (True, 1))
        self.assertEqual(m.set(True)["rev"], 1)

    async def test_wait(self):
        m, loop = Mirror(), asyncio.get_running_loop()
        # out-of-date rev or boot returns at once
        for args in ((5, m.boot), (0, "other")):
            t = loop.time(); await m.wait(*args); self.assertLess(loop.time() - t, 0.05)
        t = loop.time(); await m.wait(0, m.boot, timeout=0.2)
        self.assertGreaterEqual(loop.time() - t, 0.18)
        # a change wakes every waiter; a no-op wakes none
        waits = [asyncio.create_task(m.wait(0, m.boot, timeout=5)) for _ in range(3)]
        await asyncio.sleep(0.05); m.set(False); await asyncio.sleep(0.05)
        self.assertFalse(any(w.done() for w in waits))
        t = loop.time(); m.set(True)
        self.assertTrue(all(r["stealth"] and r["rev"] == 1 for r in await asyncio.gather(*waits)))
        self.assertLess(loop.time() - t, 0.1)

    async def test_client_gone_and_close(self):
        m, loop = Mirror(), asyncio.get_running_loop()
        async def gone(): return True
        t = loop.time(); await m.wait(0, m.boot, timeout=5, gone=gone); self.assertLess(loop.time() - t, 0.1)
        w = asyncio.create_task(m.wait(0, m.boot, timeout=5)); await asyncio.sleep(0.05)
        t = loop.time(); m.close(); await w; self.assertLess(loop.time() - t, 0.1)


class Routes(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app, base_url="http://localhost:8000", client=("127.0.0.1", 50000))
        self.client.post("/api/mode", json={"stealth": False})
        self.agent_calls, self.saved = [], []
        async def run(message, *a):
            self.agent_calls.append(message)
            yield {"type": "done", "reply": "hi", "tools": [], "media": None}
        async def complete(message, *a):
            self.agent_calls.append(message)
            return {"reply": "hi", "tools": [], "media": None}
        for target, name, fake in ((main.agent, "run", run), (main.agent, "complete", complete),
                                   (main.db, "save", lambda *a: self.saved.append(a))):
            p = patch.object(target, name, fake); p.start(); self.addCleanup(p.stop)

    def stream(self, text):
        r = self.client.post("/chat/stream", json={"message": text})
        return [json.loads(l[6:]) for l in r.text.splitlines() if l.startswith("data: ")]

    def test_bad_bodies(self):
        for body in (b"", b"nope", b"[]", b"{}", b'{"stealth": 1}', b'{"stealth": "on"}', b'{"stealth": null}'):
            with self.subTest(body):
                self.assertEqual(self.client.post("/api/mode", content=body).status_code, 400)

    def test_commands_skip_llm_and_memory(self):
        cmd = {"command": "stealth", "value": True}
        self.assertEqual(self.stream("NEXT, stealth on"), [
            {"type": "command", **cmd},
            {"type": "done", "reply": "", "tools": [], "media": None, "command": cmd}])
        self.assertTrue(self.client.get("/api/mode").json()["stealth"])
        r = self.client.post("/chat", json={"message": "stealth off"}).json()
        self.assertEqual((r["reply"], r["command"]["value"]), ("Stealth off.", False))
        self.assertFalse(self.client.get("/api/mode").json()["stealth"])
        rev = self.client.get("/api/mode").json()["rev"]
        self.assertEqual(self.stream("open the menu")[0], {"type": "command", "command": "hud", "value": True})
        self.assertEqual(self.client.get("/api/mode").json()["rev"], rev)
        self.assertEqual((self.agent_calls, self.saved), ([], []))

    def test_normal_chat_still_works(self):
        q = "how does stealth mode work"
        self.assertEqual(self.stream(q)[-1]["reply"], "hi")
        self.assertEqual(self.client.post("/chat", json={"message": q}).json()["reply"], "hi")
        self.assertEqual((self.agent_calls, self.saved), ([q, q], [(q, "hi"), (q, "hi")]))

    def test_remote_clients_need_the_token(self):
        remote = TestClient(main.app, base_url="http://localhost:8000", client=("100.64.0.9", 50000))
        with patch.object(main, "_AUTH_TOKEN", "dummy"):
            self.assertEqual(remote.get("/api/mode").status_code, 401)
            self.assertEqual(remote.post("/api/mode", json={"stealth": True}).status_code, 401)
            ok = remote.get("/api/mode", headers={"Authorization": "Bearer dummy"})
            self.assertEqual((ok.status_code, ok.json()["stealth"]), (200, False))


if __name__ == "__main__":
    unittest.main()
