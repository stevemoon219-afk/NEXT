"""Run from backend/:  python3 -m unittest tests.test_computer -v

Covers the rules that don't need macOS permissions: agent count, the shared mouse, cursors,
key parsing and how screenshots travel through the agent loop. Nothing here moves the mouse.
"""
import asyncio, os, sys, tempfile, threading, time, unittest
from pathlib import Path
from types import SimpleNamespace

os.environ["HOME"] = tempfile.mkdtemp(prefix="next-test-home-")
os.environ["ANTHROPIC_API_KEY"] = "test-not-a-key"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import computer as C
import agent as A
import tools as T


def run(coro):
    return asyncio.run(coro)


class AgentCount(unittest.TestCase):
    def test_numbers_in(self):
        self.assertEqual(C.numbers_in("use 2 agents"), {2})
        self.assertEqual(C.numbers_in("Three"), {3})
        self.assertEqual(C.numbers_in("open safari with one agent"), {1})
        self.assertEqual(C.numbers_in("version 2.5"), set())
        self.assertEqual(C.numbers_in("no number here"), set())

    def test_screen_tools_wait_for_count(self):
        C.begin_run("click the blue button")
        out = run(T.execute("click", {"x": 10, "y": 10}))
        self.assertIn("How many agents?", out)
        out = run(T.execute("screenshot", {}))
        self.assertIn("How many agents?", out)

    def test_count_must_come_from_steve(self):
        C.begin_run("open Safari")
        self.assertIn("doesn't say 2", run(T.execute("set_agents", {"count": 2})))
        self.assertIsNone(C.CURRENT.get().count)

    def test_max_four(self):
        C.begin_run("use 5 agents")
        self.assertIn("maximum is 4", run(T.execute("set_agents", {"count": 5})))

    def test_set_count(self):
        st = C.begin_run("2")
        saved = C.permissions, C.mouse_location
        C.permissions = lambda: {"screen_recording": True, "accessibility": True}
        C.mouse_location = lambda: (100.0, 100.0)
        try:
            out = run(T.execute("set_agents", {"count": 2}))
        finally:
            C.permissions, C.mouse_location = saved
        self.assertIn("2 agents set", out)
        self.assertEqual(st.count, 2)
        self.assertTrue(C.cursors.snapshot()["cursors"]["1"]["visible"])
        st.finish()
        self.assertFalse(C.cursors.snapshot()["cursors"]["1"]["visible"])

    def test_helpers_cannot_set_count(self):
        C.begin_run("2", agent=2, count=2)
        self.assertIn("only Agent 1", run(T.execute("set_agents", {"count": 2})))


class RunAgents(unittest.TestCase):
    def setUp(self):
        self.st = C.begin_run("3")
        self.st.count = 3

    def test_rejects_unknown_agent(self):
        out = run(T.execute("run_agents", {"tasks": [{"agent": 4, "task": "x"}]}))
        self.assertIn("Agent 4 doesn't exist", out)

    def test_rejects_duplicate(self):
        out = run(T.execute("run_agents", {"tasks": [{"agent": 2, "task": "a"}, {"agent": 2, "task": "b"}]}))
        self.assertIn("two tasks", out)

    def test_one_agent_does_it_alone(self):
        self.st.count = 1
        out = run(T.execute("run_agents", {"tasks": [{"agent": 2, "task": "a"}]}))
        self.assertIn("do the task yourself", out)

    def test_workers_run_with_their_own_number(self):
        seen = {}

        async def fake_worker(n, count, task):
            seen[n] = (C.CURRENT.get().agent, count, task)
            return f"did {task}"

        real, A.run_worker = A.run_worker, fake_worker
        try:
            out = run(T.execute("run_agents", {"tasks": [{"agent": 2, "task": "files"},
                                                         {"agent": 3, "task": "browser"}]}))
        finally:
            A.run_worker = real
        self.assertEqual(seen, {2: (2, 3, "files"), 3: (3, 3, "browser")})
        self.assertIn("Agent 2: did files", out)
        self.assertIn("Agent 3: did browser", out)
        self.assertEqual(C.CURRENT.get().agent, 1)         # Agent 1's state is untouched


class SharedMouse(unittest.TestCase):
    def test_second_agent_waits(self):
        m = C.Mouse()
        m.acquire(1)
        with self.assertRaises(C.ControlError):
            m.acquire(2, wait=0.3)
        m.release(1)
        m.acquire(2, wait=0.3)
        self.assertEqual(m.holder(), 2)

    def test_waiter_gets_it_after_release(self):
        m = C.Mouse()
        m.acquire(1)
        got = []
        t = threading.Thread(target=lambda: (m.acquire(3, wait=3), got.append(m.holder())))
        t.start()
        time.sleep(0.2)
        m.release(1)
        t.join(3)
        self.assertEqual(got, [3])

    def test_idle_lease_expires(self):
        m = C.Mouse()
        m.acquire(1)
        m.last -= C.LEASE_IDLE + 1
        m.acquire(2, wait=0.2)
        self.assertEqual(m.holder(), 2)


class Cursors(unittest.TestCase):
    def test_colours_and_wait(self):
        c = C.Cursors()
        v = c.version
        threading.Timer(0.1, lambda: c.show(2, 50, 60)).start()
        snap = c.wait(v, timeout=2)
        self.assertEqual(snap["cursors"]["2"], {"x": 50, "y": 60, "color": "#FFD60A", "visible": True})
        self.assertEqual(C.COLORS, {1: "#FFFFFF", 2: "#FFD60A", 3: "#30D158", 4: "#FF375F"})


class Keys(unittest.TestCase):
    def test_combo(self):
        self.assertEqual(C.parse_combo("cmd+shift+t"), (17, ["Command", "Shift"]))
        self.assertEqual(C.parse_combo("Return"), (36, []))
        self.assertEqual(C.parse_combo("cmd+-"), (27, ["Command"]))
        with self.assertRaises(C.ControlError):
            C.parse_combo("hyper+t")


class Screenshots(unittest.TestCase):
    def test_tool_result_carries_image(self):
        img = C.ToolImage("QUJD", "Screenshot 10×10")
        r = A._tool_result(SimpleNamespace(id="t1"), img)
        self.assertEqual(r["content"][0]["type"], "image")
        self.assertEqual(r["content"][1]["text"], "Screenshot 10×10")

    def test_old_screenshots_pruned(self):
        msgs = []
        for i in range(5):
            msgs.append({"role": "user", "content": [A._tool_result(SimpleNamespace(id=str(i)), C.ToolImage("QUJD", f"s{i}"))]})
        A._prune_screenshots(msgs, keep=2)
        with_img = [m for m in msgs if any(c["type"] == "image" for c in m["content"][0]["content"])]
        self.assertEqual(len(with_img), 2)
        self.assertIs(with_img[-1], msgs[-1])

    def test_rules_in_system_prompt(self):
        text = "\n".join(b["text"] for b in A.system_blocks("normal", {"prompt_cache": False}))
        self.assertIn("How many agents?", text)
        off = "\n".join(b["text"] for b in A.system_blocks("normal", {"prompt_cache": False, "computer_control": False}))
        self.assertNotIn("How many agents?", off)


if __name__ == "__main__":
    unittest.main()
