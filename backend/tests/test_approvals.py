"""Run from backend/:  python3 -m unittest tests.test_approvals -v

The gate inside execute(), approvals, the emergency stop and who may call what.
Nothing here moves the mouse or needs a macOS permission.
"""
import asyncio, os, sqlite3, sys, tempfile, threading, time, unittest
from pathlib import Path
from unittest.mock import patch

os.environ["HOME"] = tempfile.mkdtemp(prefix="next-test-home-")
os.environ["ANTHROPIC_API_KEY"] = "test-not-a-key"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
import agent as A
import approvals as AP
import computer as C
import main
import overlay
import tools as T

ELECTRON = {"User-Agent": "NEXT Electron/33.0"}


def answer_with(outcome, seen=None):
    """Answer the next approval from another thread, as the app does."""
    def go():
        for _ in range(300):
            items = AP.approvals.listing()
            if items:
                if seen is not None:
                    seen.append((items[0], overlay.channel.snapshot()["state"]))
                AP.approvals.resolve(items[0]["id"], outcome)
                return
            time.sleep(0.01)
    t = threading.Thread(target=go, daemon=True)
    t.start()
    return t


class Base(unittest.TestCase):
    def setUp(self):
        AP.stop.resume()
        self.st = C.begin_run("1")
        self.st.count = 1
        self.dir = Path(tempfile.mkdtemp())

    def run_tool(self, name, **inputs):
        return asyncio.run(T.execute(name, inputs))


class Gate(Base):
    def test_read_runs_without_asking(self):
        self.assertEqual(self.run_tool("run_shell", command="echo hi"), "hi")
        self.assertFalse(AP.approvals.waiting())

    def test_exact_command_runs_after_allow(self):
        seen, target = [], self.dir / "a b.txt"
        cmd = f"echo one > '{target}'"
        answer_with(AP.ALLOW, seen)
        self.run_tool("run_shell", command=cmd)
        self.assertEqual(target.read_text(), "one\n")
        listed, channel = seen[0]
        self.assertEqual(listed["text"], cmd)                       # shown exactly as run
        self.assertEqual(channel[listed["id"]]["kind"], "approve")
        self.assertEqual(overlay.channel.snapshot()["state"], {})   # the bubble is gone afterwards

    def test_inputs_cannot_change_while_steve_decides(self):
        inputs = {"command": f"touch {self.dir}/good"}

        async def go():
            task = asyncio.create_task(T.execute("run_shell", inputs))
            while not AP.approvals.waiting():
                await asyncio.sleep(0.01)
            inputs["command"] = f"touch {self.dir}/evil"
            AP.approvals.resolve(AP.approvals.listing()[0]["id"], AP.ALLOW)
            await task
        asyncio.run(go())
        self.assertEqual([p.name for p in self.dir.iterdir()], ["good"])

    def test_decline_is_final(self):
        answer_with(AP.DENY)
        cmd = f"touch {self.dir}/x"
        self.assertIn("declined", self.run_tool("run_shell", command=cmd))
        self.assertIn("already declined", self.run_tool("run_shell", command=cmd))
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_no_answer_does_not_run(self):
        with patch.object(AP, "WAIT_SECONDS", 0.1):
            self.assertIn("No answer", self.run_tool("run_shell", command=f"touch {self.dir}/x"))
        self.assertEqual(list(self.dir.iterdir()), [])
        self.assertEqual(AP.approvals.listing(), [])

    def test_forbidden_is_refused_without_asking(self):
        self.assertIn("Refused", self.run_tool("read_file", path="~/.ssh/id_rsa"))
        self.assertIn("Refused", self.run_tool("obsidian_write", path="../../x.md", content="x"))

    def test_gate_failure_blocks_the_tool(self):
        with patch.object(T.policy, "check", side_effect=RuntimeError("boom")):
            self.assertIn("boom", self.run_tool("run_shell", command=f"touch {self.dir}/x"))
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_shell_needs_the_agent_count(self):
        self.st.count = None
        self.assertIn("How many agents?", self.run_tool("run_shell", command=f"touch {self.dir}/x"))
        self.assertEqual(self.run_tool("run_shell", command="echo hi"), "hi")

    def test_click_cancelled_if_the_screen_changed(self):
        labels = iter([("Send", "AXButton", "Mail"), ("Delete", "AXButton", "Mail")])
        self.st.looked = (time.monotonic(), C.probe.front_app())     # a click needs a fresh look and a label since Phase 4
        answer_with(AP.ALLOW)
        with patch.object(C.Probe, "label_at", lambda *a: next(labels)), \
             patch.object(C, "permissions", lambda: {}), patch.object(C, "_click_at") as click:
            self.assertIn("screen changed", self.run_tool("click", x=1, y=1, expect="Send"))
        click.assert_not_called()

    def test_no_click_while_a_question_is_open(self):
        with AP.approvals.lock:
            AP.approvals.pending["apr_x"] = {}
        try:
            with self.assertRaises(C.ControlError):
                C._no_open_question()
        finally:
            AP.approvals.pending.clear()

    def test_keys_never_reach_the_model(self):
        env = Path(T.__file__).parent / ".env"
        secret = "tok_1234567890abcdef"
        real = Path.read_text
        fake = lambda p, *a, **k: f"NEXT_AUTH_TOKEN={secret}\n" if p == env else real(p, *a, **k)
        with patch.object(Path, "read_text", fake):
            self.assertEqual(self.run_tool("run_shell", command=f"echo key {secret}"), "key [hidden]")

    def test_log(self):
        answer_with(AP.ALLOW)
        self.run_tool("run_shell", command=f"touch {self.dir}/logged")
        db = sqlite3.connect(AP.log_path())
        rows = db.execute("SELECT tool, tier, decided_by, result FROM actions WHERE inputs_json LIKE '%logged%'").fetchall()
        db.close()
        self.assertEqual(rows, [("run_shell", 2, "steve", "allow")])


class Vault(Base):
    def test_paths_stay_inside(self):
        vault = self.dir / "vault"
        vault.mkdir()
        os.symlink(self.dir, vault / "link")
        with patch.object(T, "OBSIDIAN_VAULT", vault):
            for bad in ("../../x.md", "AI/../../x.md", "link/x.md", "../.."):
                with self.subTest(bad), self.assertRaises(ValueError):
                    T._obsidian_path(bad)
            self.assertEqual(T._obsidian_path("AI/../y.md").resolve(), (vault / "y.md").resolve())
            self.assertIn("outside", self.run_tool("obsidian_list", folder="../.."))
            self.assertIn("Saved", self.run_tool("obsidian_write", path="new.md", content="x"))


class Stopping(Base):
    def test_stop_ends_a_waiting_approval(self):
        def go():
            while not AP.approvals.waiting():
                time.sleep(0.01)
            AP.stop.press()
        threading.Thread(target=go, daemon=True).start()
        self.assertIn("emergency stop", self.run_tool("run_shell", command=f"touch {self.dir}/x"))
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_stop_kills_a_running_command(self):
        answer_with(AP.ALLOW)
        threading.Timer(0.6, AP.stop.press).start()
        t0 = time.monotonic()
        self.run_tool("run_shell", command=f"sleep 20; touch {self.dir}/x")
        self.assertLess(time.monotonic() - t0, 3)
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_old_run_stays_dead_after_resume(self):
        AP.stop.press()
        AP.stop.resume()
        self.assertTrue(self.st.halted)
        self.assertIn("emergency stop", self.run_tool("run_shell", command="echo hi"))
        self.assertFalse(C.begin_run("new").halted)

    def test_phone_cannot_lift_a_stop(self):
        AP.stop.press()
        self.assertTrue(C.RunState("x", remote=True).halted)

    def test_stop_releases_mouse_and_cursors(self):
        C.mouse.acquire(1)
        C.cursors.show(1, 5, 5)
        AP.stop.press()
        self.assertIsNone(C.mouse.holder())
        self.assertFalse(C.cursors.snapshot()["cursors"]["1"]["visible"])

    def test_agent_loops_end(self):
        AP.stop.press()

        async def go():
            return [e async for e in A.run("hi", [], [], remote=True)], await A.run_worker(2, 2, "x")
        events, report = asyncio.run(go())
        self.assertEqual(events[-1], {"type": "error", "error": "Everything stopped."})
        self.assertIn("Everything stopped.", report)


class Routes(Base):
    def client(self, host="127.0.0.1", **headers):
        return TestClient(main.app, base_url="http://localhost:8000", client=(host, 50000), headers=headers)

    def pending(self, tier=2):
        import concurrent.futures
        fut = concurrent.futures.Future()
        AP.approvals.pending["apr_t"] = {"body": {"tier": tier, "text": "x"}, "answer": fut}
        self.addCleanup(AP.approvals.pending.clear)
        return fut

    def test_only_the_app_or_a_token_may_answer(self):
        fut, url = self.pending(), "/api/approvals/apr_t"
        self.assertEqual(self.client().post(url, json={"allow": True}).status_code, 403)       # curl, HUD in Chrome
        self.assertFalse(fut.done())
        app = self.client(**ELECTRON)
        self.assertEqual(app.post(url, json={"allow": "yes"}).status_code, 400)
        self.assertEqual(app.post(url, json={"allow": True}).status_code, 200)
        self.assertEqual(fut.result(), AP.ALLOW)
        self.assertEqual(app.post(url, json={"allow": True}).status_code, 404)                 # only once

    def test_phone(self):
        with patch.object(main, "_AUTH_TOKEN", "secret"):
            phone, bare = self.client("100.64.0.9", Authorization="Bearer secret"), self.client("100.64.0.9", **ELECTRON)
            for path in ("/screenshot", "/api/overlay"):
                self.assertEqual(phone.get(path).status_code, 403, path)
            self.assertEqual(phone.post("/api/control/resume").status_code, 403)
            self.assertEqual(bare.get("/memory").status_code, 401)
            self.assertEqual(bare.get("/api/approvals").status_code, 401)
            fut = self.pending(3)
            self.assertFalse(phone.get("/api/approvals").json()["approvals"][0]["can_approve"])
            self.assertEqual(phone.post("/api/approvals/apr_t", json={"allow": True}).status_code, 403)
            self.assertFalse(fut.done())
            fut = self.pending(2)
            self.assertEqual(phone.post("/api/approvals/apr_t", json={"allow": True}).status_code, 200)
            self.assertEqual(phone.post("/api/control/stop").status_code, 200)
            self.assertTrue(self.client().get("/api/control/heartbeat").json()["stopped"])

    def test_tailscale_proxy_counts_as_remote(self):
        with patch.object(main, "_AUTH_TOKEN", "secret"):
            for h in ({"X-Forwarded-For": "100.64.0.9"}, {"Tailscale-User-Login": "a@b"}, {"Host": "mac.tail1.ts.net"}):
                with self.subTest(h):
                    self.assertEqual(self.client(**h).get("/memory").status_code, 401)

    def test_without_a_token_set_remote_control_is_refused(self):
        with patch.object(main, "_AUTH_TOKEN", ""):
            r = self.client("100.64.0.9", Authorization="Bearer ")
            self.assertEqual(r.get("/api/approvals").status_code, 401)
            self.assertEqual(r.post("/api/control/stop").status_code, 401)

    def test_socket_needs_the_token(self):
        from starlette.websockets import WebSocketDisconnect
        with patch.object(main, "_AUTH_TOKEN", "secret"):
            with self.assertRaises(WebSocketDisconnect), self.client("100.64.0.9").websocket_connect("ws://localhost:8000/ws") as ws:
                ws.receive_json()
            with self.client("100.64.0.9", Authorization="Bearer secret").websocket_connect("ws://localhost:8000/ws") as ws:
                self.assertIn("research", ws.receive_json())

    def test_remote_flag_reaches_the_agent(self):
        got = {}

        async def fake(message, screens, history, intent, remote):
            got["remote"] = remote
            return {"reply": "ok", "tools": [], "media": None}
        with patch.object(A, "complete", fake), patch.object(main, "_AUTH_TOKEN", "secret"):
            self.client("100.64.0.9", Authorization="Bearer secret").post("/chat", json={"message": "hi there"})
            self.assertTrue(got["remote"])
            self.client().post("/chat", json={"message": "hi there"})
            self.assertFalse(got["remote"])


class Overlay(unittest.TestCase):
    def test_channel(self):
        ch = overlay.Channel()
        ch.set("a", {"x": 1}); ch.set("a", {"x": 1})
        self.assertEqual(ch.version, 1)
        threading.Timer(0.05, lambda: ch.set("a", None)).start()
        self.assertEqual(ch.wait(1, 2)["state"], {})

    def test_capture_waits_for_the_overlay(self):
        with overlay.hidden_for_capture():                       # nothing on screen: no wait, no message
            self.assertEqual(overlay.channel.snapshot()["state"], {})
        overlay.channel.set("b", {"id": "b", "kind": "teach"})
        try:
            t0 = time.monotonic()
            with overlay.hidden_for_capture():                   # no answer: go on after 150 ms
                caps = [v for v in overlay.channel.snapshot()["state"].values() if v["kind"] == "capture"]
                self.assertEqual(len(caps), 1)
            self.assertLess(time.monotonic() - t0, 0.5)
            self.assertEqual(list(overlay.channel.snapshot()["state"]), ["b"])
        finally:
            overlay.channel.clear()


if __name__ == "__main__":
    unittest.main()
