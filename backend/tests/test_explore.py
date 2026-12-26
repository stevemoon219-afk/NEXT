"""Explore: when a project may start, what it may cost, and that a draft stays private. Run from backend/:  python3 -m unittest tests.test_explore -v"""
import asyncio, stat, time, unittest
from datetime import datetime, timedelta
from unittest.mock import patch

from tests import test_thesis as t
from fastapi.testclient import TestClient
import approvals, ask, config, main, policy, tools
from thesis import explore, run, store

ON  = {"on": True, "interests": "how memory works", "when": "idle", "idle_minutes": 30}
SAT = datetime(2026, 12, 26, 10, 0)             # a Saturday


class Base(t.Base):
    def setUp(self):
        super().setUp()
        self.idle, self.open = 3600.0, True
        for p in (patch.object(explore, "idle_seconds", lambda: self.idle), patch.object(approvals, "app_open", lambda: self.open)):
            p.start(); self.addCleanup(p.stop)
        explore._path().unlink(missing_ok=True)
        if (store.home() / "theses.db").exists():
            store._do("DELETE FROM work"); store._do("DELETE FROM theses")
        self.clock = explore.Clock()

    def tick(self):
        """One look at the clock, and the whole run if it starts one."""
        async def body():
            tid = await self.clock.tick()
            while run._active:
                await asyncio.sleep(0.001)
            return tid
        return asyncio.run(asyncio.wait_for(body(), 20))

    def notes(self):
        return sorted(p for p in t.VAULT.rglob("*") if p.is_file())


class When(Base):
    def test_off_by_default_and_when_the_file_is_damaged(self):
        self.assertIsNone(self.tick())
        for text in ("{", "[]", '{"on": "yes"}', '{"on": true, "interests": ""}', '{"on": true, "interests": "x y z", "at": "25:00"}'):
            store.home().mkdir(parents=True, exist_ok=True)
            explore._path().write_text(text)
            self.assertFalse(explore.settings()["on"], text)
            self.assertIsNone(self.tick())
        self.assertEqual(self.fake.calls, [])

    def test_only_unused_open_and_allowed(self):
        explore.save(ON)
        self.idle = 29 * 60
        self.assertIsNone(self.tick())
        self.idle, self.open = 3600, False
        self.assertIsNone(self.tick())
        self.open = True
        self.cfg["thesis"] = False
        self.assertIsNone(self.tick())
        self.cfg["thesis"] = True
        with patch.object(run, "_held_back", lambda: "Waiting: the battery is below 20%"):
            self.assertIsNone(self.tick())
        approvals.stop.stopped = True
        self.assertIsNone(self.tick())
        approvals.stop.stopped = False
        self.assertEqual(self.fake.calls, [])
        self.assertTrue(self.tick())

    def test_one_in_seven_days_even_if_cancelled(self):
        explore.save(ON)
        tid = self.tick()
        self.assertIsNone(self.tick())
        store.change(tid, status="cancelled")
        self.assertIsNone(self.tick())
        ago = lambda **k: (datetime.now() - timedelta(**k)).isoformat(timespec="seconds")
        store._do("UPDATE theses SET started = ?", (ago(days=6, hours=23),))
        explore.save({"on": False}); explore.save(ON)           # turning it off and on doesn't start a new week
        self.assertIsNone(self.tick())
        self.create()                                           # one that Steve asked for doesn't count
        store._do("UPDATE theses SET started = ? WHERE id = ?", (ago(days=7, minutes=1), tid))
        self.assertTrue(self.tick())
        self.assertEqual(sum(store.work(x["id"], "meta")["mode"] == "explore" for x in store.every()), 2)

    def test_set_time(self):
        s = {**explore.DEFAULT, "on": True, "when": "time", "day": "sat", "at": "10:00"}
        due = lambda now, before=None, **k: explore.due({**s, **k}, now, before, 0)
        self.assertTrue(due(SAT) and due(SAT + timedelta(minutes=59)))
        self.assertFalse(due(SAT - timedelta(minutes=1)) or due(SAT + timedelta(minutes=61)) or due(SAT + timedelta(days=1)))
        self.assertFalse(due(SAT + timedelta(minutes=5), since=(SAT + timedelta(minutes=4)).timestamp()))    # turned on after that time
        start, n = SAT, 0
        for week in range(1, 9):                                # every week, never less than seven days apart
            now = SAT + timedelta(days=7 * week)
            while not due(now, start):
                now += timedelta(seconds=30)
                self.assertLess(now, SAT + timedelta(days=7 * week, hours=1))
            self.assertGreaterEqual(now - start, timedelta(days=7))
            start = now
        self.assertEqual(explore.plan(s, SAT + timedelta(hours=2), SAT + timedelta(seconds=20)), "Next: Saturday, January 2 at 10:00.")

    def test_a_failed_start_is_said_once_and_not_repeated(self):
        explore.save(ON)
        del self.cfg["thesis_budget_usd"]
        with patch.object(ask, "post") as post:
            self.assertIsNone(self.tick())
            self.assertIsNone(self.tick())
            self.clock.not_before = 0
            self.assertIsNone(self.tick())
        self.assertEqual(post.call_count, 1)
        self.assertIn("cost", self.clock.trouble)
        self.assertEqual((self.fake.calls, store.last_of("explore")), ([], None))

    def test_waits_for_another_thesis(self):
        explore.save(ON)
        run._active = run.Run("th_0000000000")
        self.assertIsNone(asyncio.run(self.clock.tick()))
        run._active = None


class Draft(Base):
    def test_one_draft_inside_every_limit_and_private(self):
        before = self.notes()
        explore.save(ON)
        tid = self.tick()
        r = store.get(tid)
        self.assertEqual((r["status"], r["question"]), ("survived", "Question 3?"))
        self.assertLessEqual(r["spent_usd"], 5.0)
        self.assertLessEqual(r["searches"], 60)
        self.assertLessEqual(r["reads"], 25)
        self.assertEqual(self.notes(), before)                  # nothing in the vault
        v = run.view(tid)
        self.assertTrue(v["private"] and not v["note"])
        self.assertEqual(v["stages"][0], {"id": "explore", "name": "Question"})
        run.keep(tid)
        self.assertEqual(len(self.notes()) - len(before), 5)
        self.assertFalse(run.view(tid)["private"])
        with self.assertRaises(run.Refused):
            run.keep(tid)

    def test_a_failed_draft_and_an_objection_stay_private(self):
        before = self.notes()
        explore.save(ON)
        tid = self.tick()
        self.go(lambda: run.challenge(tid, "The samples in these studies are small."))
        self.assertEqual(self.notes(), before)
        store._do("UPDATE theses SET started = '2026-01-01T00:00:00'")
        self.fake.over["choose"] = lambda c, n: {**t.answer("choose", c, n), "none_survived": True}
        self.assertEqual(store.get(self.tick())["status"], "failed")
        self.assertEqual(self.notes(), before)

    def test_keep_that_cannot_be_written_stays_a_draft(self):
        explore.save(ON)
        tid = self.tick()
        with patch.object(tools, "_obsidian_write", side_effect=OSError()), self.assertRaises(run.Refused):
            run.keep(tid)
        self.assertTrue(run.private(tid))

    def test_small_budget_pauses(self):
        self.cfg["thesis_budget_usd"] = 0.3
        explore.save(ON)
        r = store.get(self.tick())
        self.assertEqual(r["status"], "paused")
        self.assertLessEqual(r["spent_usd"], 0.3)

    def test_waits_while_the_app_is_closed(self):
        explore.save(ON)
        seen, real = [], asyncio.sleep
        self.fake.hook = lambda stage, n: setattr(self, "open", False) if stage == "rivals" else None

        async def nap(s):
            if s == 20:
                seen.append((len(self.fake.calls), run._active.doing))
                self.open = True
            await real(0)
        with patch.object(run.asyncio, "sleep", nap):
            self.assertEqual(store.get(self.tick())["status"], "survived")
        self.assertEqual(seen, [(2, "Waiting: NEXT is closed")])

    def test_his_own_work_and_himself_are_never_the_question(self):
        def bad(text):
            def make(c, n):
                d = t.answer("question", c, n)
                if n == 0:
                    d["questions"][3]["text"] = text
                return d
            return make
        for text in ("Why is my essay about Rome weak?", "What should Steve do about his sleep?"):
            store._do("DELETE FROM work"); store._do("DELETE FROM theses")
            self.fake.calls.clear()
            self.fake.over["question"] = bad(text)
            explore.save(ON)
            tid = self.tick()
            self.assertEqual(self.fake.stages().count("question"), 2)
            self.assertEqual(store.get(tid)["question"], "Question 3?")

    def test_what_the_model_sees(self):
        (t.VAULT / "AI").mkdir(exist_ok=True)
        note = t.VAULT / "AI" / "Sleep and memory.md"
        note.write_text("PRIVATE TEXT")
        (t.VAULT / "AI" / "My essay for school.md").write_text("x")
        explore.save(ON)
        self.tick()
        first = self.fake.calls[0]["content"]
        self.assertIn("Sleep and memory", first)
        self.assertIn("how memory works", first)
        self.assertNotIn("PRIVATE TEXT", first)
        self.assertNotIn("My essay", first)
        self.assertNotIn("$", first + self.fake.calls[0]["kw"]["system"])


class Settings(Base):
    def test_routes(self):
        with patch.object(explore, "start", lambda: None), TestClient(main.app, client=("127.0.0.1", 5000), base_url="http://localhost:8000") as c:
            url = "/api/thesis/explore"
            self.assertFalse(c.get(url).json()["on"])
            for bad in ({"on": True}, {**ON, "at": "9"}, {**ON, "idle_minutes": 1}, {**ON, "idle_minutes": True}, {**ON, "when": "x"}, {**ON, "interests": "x" * 1001}):
                self.assertEqual(c.post(url, json=bad).status_code, 400, bad)
            self.assertFalse(c.get(url).json()["on"])
            got = c.post(url, json={**ON, "since": 0}).json()
            self.assertEqual((got["on"], got["plan"]), (True, "Next: when the Mac hasn’t been used for 30 minutes."))
            self.assertGreater(explore.settings()["since"], time.time() - 60)
            self.assertEqual(stat.S_IMODE(explore._path().stat().st_mode), 0o600)
            del self.cfg["model_prices"]
            self.assertEqual(c.post(url, json={**ON, "at": "11:00"}).status_code, 409)
            self.assertEqual(c.post(url, json={"on": False}).json()["on"], False)       # off always works

    def test_only_on_this_mac_and_never_by_a_tool(self):
        with TestClient(main.app, client=("127.0.0.1", 5000), base_url="https://mac.tail1.ts.net") as c, patch.object(main, "_AUTH_TOKEN", "tok"):
            for r in (c.get, c.post):
                self.assertEqual(r("/api/thesis/explore", headers={"Authorization": "Bearer tok"}).status_code, 403)
        for cmd in ("curl -XPOST localhost:8000/api/thesis/explore", "tee ~/.next/theses/explore.json"):
            self.assertEqual(policy.shell_tier(cmd), policy.NEVER)
        self.assertFalse([n for n in tools.REGISTRY if "explore" in n])


if __name__ == "__main__":
    unittest.main()
