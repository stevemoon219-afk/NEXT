"""The tutor with a fake model: steps, grades, hints, reviews, restarts. Run from backend/:  python3 -m unittest tests.test_tutor -v"""
import json, os, re, sys, tempfile, time, types, unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

os.environ["HOME"] = tempfile.mkdtemp(prefix="next-test-home-")
os.environ["ANTHROPIC_API_KEY"] = "test-not-a-key"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
import agent, approvals, ax, calc, commands, explain, learner, main, overlay, tools, tutor

NS = types.SimpleNamespace
Q  = {"text": "Differentiate (3x+1)^2 at x = 1.", "kind": "number", "choices": []}
PLAN = dict(title="The chain rule", goal="You will be able to differentiate a function inside another.", subject="math", concept="chain_rule",
            prerequisites=["power_rule", "function_composition"], mode="explain", homework=False, fast_changing=False, live_test=False)


def step(say="Here it is.", question=None, grade=None, misconception=None, diagram=None, claims=(), live_test=False):
    return {"grade": grade, "misconception": misconception, "say": say, "diagram": diagram or {"type": "none", "spec": {}},
            "question": question, "claims": list(claims), "live_test": live_test}


def use(name, data, n=[0]):
    n[0] += 1
    return NS(type="tool_use", name=name, id=f"tu_{n[0]}", input={}, raw=data if isinstance(data, str) else json.dumps(data))


class Stream:
    def __init__(self, blocks, stop): self.blocks, self.stop = blocks, stop
    async def __aenter__(self): return self
    async def __aexit__(self, *a): return False
    async def __aiter__(self):
        for i, b in enumerate(self.blocks):
            yield NS(type="content_block_start", index=i, content_block=b)
            if b.type == "tool_use":
                for k in range(0, len(b.raw), 9):
                    yield NS(type="content_block_delta", index=i, delta=NS(type="input_json_delta", partial_json=b.raw[k:k + 9]))
    async def get_final_message(self): return NS(content=self.blocks, stop_reason=self.stop, container=None)


class Model:
    """Replies come from a list: a step dict, a list of blocks, or a stop reason. A plan answers create()."""
    def __init__(self): self.calls, self.replies, self.plan = [], [], dict(PLAN)
    @property
    def messages(self): return self
    def stream(self, **kw):
        self.calls.append(json.loads(json.dumps(kw, default=str)))
        r = self.replies.pop(0)
        if isinstance(r, str): return Stream([], r)
        blocks = r if isinstance(r, list) else [use("lesson_step", r)]
        return Stream(blocks, "tool_use" if any(b.type == "tool_use" for b in blocks) else "end_turn")
    async def create(self, **kw):
        self.calls.append(kw)
        return NS(stop_reason="end_turn", content=[NS(type="text", text=json.dumps(self.plan))])


class Case(unittest.TestCase):
    def setUp(self):
        self.model = Model()
        self.vault = Path(tempfile.mkdtemp(prefix="next-test-vault-"))
        for obj, name, fake in ((agent, "_async_client", lambda: self.model), (tools, "OBSIDIAN_VAULT", self.vault)):
            p = patch.object(obj, name, fake); p.start(); self.addCleanup(p.stop)
        with learner.Session() as db:
            for t in (learner.Concept, learner.Evidence, learner.Lesson): db.query(t).delete()
            db.commit()
        self.web = TestClient(main.app, base_url="http://localhost", client=("127.0.0.1", 5000))

    def events(self, path, **body):
        r = self.web.post(path, json=body)
        self.assertEqual(r.status_code, 200, r.text)
        return [json.loads(x[6:]) for x in r.text.split("\n") if x.startswith("data: ")]
    def go(self, action, *replies, **body):
        self.model.replies += replies
        self.last = self.events(f"/api/tutor/{self.id}/action", action=action, **body)
        return self.last[-1].get("lesson") or self.last[-1]
    def say(self, text, *replies, images=()):
        self.model.replies += replies
        self.last = self.events(f"/api/tutor/{self.id}/answer", text=text, images=list(images))
        return self.last[-1].get("lesson") or self.last[-1]
    def start(self, topic="teach me the chain rule", mode=None, **plan):
        self.model.plan.update(plan)
        self.id = self.web.post("/api/tutor/start", json={"topic": topic, "mode": mode}).json()["lesson_id"]
        return self.id
    def to_try(self, **plan):
        self.start(**plan)
        self.go("next", step(question=Q)); self.say("not sure", step("A camera zooms.")); self.go("next", step("Outer times inner."))
        return self.go("next", step("Your turn.", Q))
    def asked(self, n=-1): return self.model.calls[n]["messages"][0]["content"][-1]["text"]


class Calculator(unittest.TestCase):
    def test_works(self):
        for e, v in (("2*pi*sqrt(1.5/9.8)", 2.4581), ("3**7 - 5", 2182), ("-2**2", -4), ("comb(5,2)", 10), ("1/3", 0.33333), ("log(e)", 1)):
            self.assertAlmostEqual(calc.evaluate(e), v, 3)
    def test_refuses_everything_else(self):
        for e in ("__import__('os')", "open('x')", "(1).real", "[1]*9", "x", "2**101", "9**99**9", "1 if 1 else 2", "lambda: 1", "factorial(10**9)",
                  "sqrt(-1)", "1/0", "(-8)**0.5", "'a'*9", "True", "7%2", "7//2", "a:=1", "sqrt(x=4)", "", "1+"*300 + "1", "(" * 200 + ")" * 200, "exp(9999)", "1j"):
            with self.assertRaises(calc.CalcError, msg=e): calc.evaluate(e)
    def test_big_numbers_stay_quick(self):
        with self.assertRaises(calc.CalcError): calc.evaluate("*".join(["(9**99)"] * 40) + "*(9.0**99)**9")
    def test_plot(self):
        p = calc.plot({"fn": "x**2 - 3*x", "x": [-2, 5], "mark": [[1.5, -2.25]]})
        self.assertEqual((len(p["lines"]), p["mark"]), (1, [[1.5, -2.25]]))
        self.assertTrue(p["y"][0] < -2.25 and p["y"][1] > 9.9)
        self.assertGreaterEqual(len(calc.plot({"fn": "tan(x)", "x": [0, 6]})["lines"]), 3)      # broken at the asymptotes
        self.assertGreater(len(calc.plot({"fn": "sqrt(x)", "x": [-4, 4]})["lines"][0]), 100)
        for bad in ({"fn": "y", "x": [0, 1]}, {"fn": "x", "x": [1, 0]}, {"fn": "x", "x": [0, float("inf")]}, {"fn": "log(x)", "x": [-2, -1]}, {}, None, {"fn": "x", "x": "ab"}):
            with self.assertRaises(calc.CalcError): calc.plot(bad)
    def test_nothing_is_evaluated(self):
        self.assertNotRegex(Path(calc.__file__).read_text().split('"""')[2], r"(?<!def )\b(eval|exec|compile)\(")


class Lesson(Case):
    def test_whole_lesson(self):
        self.start()
        s = self.go("next", step("To see where you are.", Q))
        self.assertEqual((s["title"], s["mode"], s["step"], s["waiting"]), ("The chain rule", "derive", "diagnose", "answer"))
        self.assertEqual([e["type"] for e in self.last if e["type"] in ("start", "lesson", "done")], ["start", "lesson", "done"])
        s = self.say("6?", step("A camera zooms while the picture moves.")); self.assertEqual((s["step"], s["waiting"], s["then"]), ("hook", "continue", "teach"))
        s = self.go("next", step("Rates multiply: $f'(g)g'$.", diagram={"type": "plot", "spec": {"fn": "x**2", "x": [0, 2], "mark": []}}))
        self.assertEqual((s["step"], s["then"], s["turns"][-1]["diagram"]["type"]), ("teach", "try", "plot"))
        self.assertEqual("".join(e["text"] for e in self.last if e["type"] == "text"), "Rates multiply: $f'(g)g'$.")
        s = self.go("next", step("Try it.", Q)); self.assertEqual((s["step"], s["waiting"]), ("try", "answer"))
        s = self.say("24", step("Right.", {"text": "Why multiply?", "kind": "text", "choices": []}, "correct"))
        self.assertEqual((s["step"], s["asked"], s["waiting"]), ("respond", "why", "answer"))
        s = self.say("The inner rate scales the outer one", step("Exactly.", None, "correct")); self.assertEqual(s["then"], "transfer")
        s = self.go("next", step("New setting.", {**Q, "text": "A balloon grows."})); self.assertEqual((s["step"], s["learned"]), ("transfer", False))
        s = self.say("12", step("Yes.", None, "correct")); self.assertTrue(s["learned"])
        s = self.go("next", step("Rates multiply.\nThe inner derivative.\nImplicit differentiation."))
        tomorrow = (datetime.now().date() + timedelta(days=1)).isoformat()
        self.assertEqual((s["waiting"], s["review"], bool(s["ended"])), ("done", tomorrow, True))
        note = (self.vault / s["note"]).read_text()
        self.assertRegex(s["note"], r"^AI/lessons/\d{4}-\d\d-\d\d-the-chain-rule\.md$")
        for part in ("Rates multiply.", "A balloon grows.", "12", tomorrow): self.assertIn(part, note)
        c = self.web.get("/api/learner").json()["concepts"][0]
        self.assertEqual((c["id"], c["box"], [e["grade"] for e in c["evidence"]]), ("chain_rule", 1, ["correct", "correct"]))

    def test_wrong_answer_changes_the_next_explanation(self):
        self.to_try()
        s = self.say("8", step("You wrote 8.", None, "wrong", "forgets the inner derivative"))
        self.assertEqual((s["step"], s["waiting"], s["then"]), ("respond", "continue", "teach"))
        s = self.go("next", step("Think of gears."))
        ask = self.asked()
        for part in ("forgets the inner derivative", "must work differently", "Outer times inner."): self.assertIn(part, ask)
        self.assertEqual((s["step"], s["then"]), ("teach", "try"))

    def test_never_from_respond_to_transfer_unless_correct(self):
        for grade in ("wrong", "partly"):
            self.to_try()
            s = self.say("8", step("Hm.", None, grade, "slip"))
            self.assertNotEqual(s["then"], "transfer")
            s = self.go("skip", step("Another.", Q)); self.assertEqual(s["step"], "teach" if grade == "wrong" else "try")
        self.to_try()
        r = step("Good. Show me on the problem.", None, None)
        s = self.say("I get it", r, r)                              # not an attempt: asked twice, then believed
        self.assertEqual((s["step"], s["waiting"], s["learned"], s["question"]["text"]), ("try", "answer", False, Q["text"]))

    def test_partly_keeps_the_problem_but_not_a_clean_solve(self):
        self.to_try()
        s = self.say("6(3x+1)", step("Method right, no value.", None, "partly")); self.assertEqual((s["waiting"], s["question"]["text"]), ("answer", Q["text"]))
        s = self.say("24", step("Yes.", None, "correct")); s = self.go("next", step("New.", Q))
        s = self.say("5", step("Nearly.", None, "partly")); s = self.say("6", step("Yes.", None, "correct"))
        self.assertFalse(s["learned"])

    def test_three_misses_test_the_prerequisite(self):
        self.to_try()
        for n in range(3):
            s = self.say("8", step("No.", None, "wrong", f"m{n}"))
            if n < 2: self.go("next", step("Another way.")); self.go("next", step("Again.", Q))
        self.assertEqual(s["then"], "diagnose")
        s = self.go("next", step("Step back.", {**Q, "text": "Power rule?"}))
        self.assertEqual(s["step"], "diagnose"); self.assertIn("power rule, function composition", self.asked()); self.assertIn("Do not explain it again", self.asked())
        s = self.say("2x", step("From the power rule up.")); self.assertEqual(s["step"], "teach"); self.assertIn("Start from the prerequisite", self.asked())

    def test_survives_a_restart(self):
        self.to_try()
        before = self.web.get(f"/api/tutor/{self.id}").json()
        import subprocess                       # a new process with the same home reads the same step
        out = subprocess.run([sys.executable, "-c", "import json,tutor,learner,sys; print(json.dumps(tutor.view(learner.load_lesson(sys.argv[1]))))", self.id],
                             capture_output=True, text=True, cwd=Path(tutor.__file__).parent, env=dict(os.environ))
        self.assertEqual(json.loads(out.stdout.strip().split("\n")[-1]), before, out.stderr[-500:])
        self.assertEqual((before["step"], before["waiting"]), ("try", "answer"))
        self.assertEqual(self.web.get("/api/tutor").json()["lessons"][0]["id"], self.id)

    def test_failed_step_changes_nothing(self):
        self.to_try()
        before = self.web.get(f"/api/tutor/{self.id}").json()
        for bad in (["refusal"], ["max_tokens"], [step("")] * 3, [[use("lesson_step", "{oops")]] * 3):
            r = self.say("24", *bad); self.assertEqual(r["type"], "error")
            self.assertEqual(self.web.get(f"/api/tutor/{self.id}").json(), before); self.assertEqual(self.model.replies, [])
        self.assertEqual(learner.concepts(), [])

    def test_skips_diagnosis_after_a_recent_result(self):
        c = {"id": "chain_rule", "name": "chain rule", "subject": "math"}
        learner.add_evidence(c, lesson_id="a", problem="p", answer="a", grade="wrong", hints_used=0, misconception="m", minutes=1)
        self.start(); s = self.go("next", step("A zoom.")); self.assertEqual(s["step"], "hook")
        self.assertIn('"misconception": "m"', self.model.calls[-1]["system"])
        with patch.object(learner, "now", lambda: datetime.now() + timedelta(days=15)): self.assertFalse(learner.is_fresh("chain_rule"))


class Help(Case):
    def test_hint_ladder(self):
        self.to_try()
        for n in range(1, 6):
            s = self.go("hint", step(f"h{n}", Q, "correct"))
            self.assertIn(f"hint {n} of 5, which is {tutor.HINTS[n - 1]}", self.asked()); self.assertEqual((s["hints"], s["turns"][-1]["grade"]), (n, None))
        self.assertEqual((s["waiting"], s["then"]), ("continue", "try"))            # solved for him: a new problem
        self.assertEqual(learner.concepts(), [])
    def test_solution_only_when_asked_and_not_homework(self):
        self.to_try(); s = self.say("just show me the solution", step("All of it.")); self.assertEqual(s["hints"], 5)
        self.to_try(homework=True)
        s = self.say("Show me the full solution", step("h")); self.assertLess(s["hints"], 5); self.assertIn("try it once yourself", s["turns"][-1]["say"])
        for _ in range(5): s = self.go("hint", step("h"))
        self.assertEqual((s["hints"], s["waiting"]), (4, "answer"))
        self.say("8", step("No.", None, "partly")); self.assertEqual(self.go("hint", step("h"))["hints"], 5)
    def test_help_during_a_problem_counts(self):
        self.to_try(); s = self.go("why", step("Because.")); self.assertEqual((s["hints"], s["waiting"]), (1, "answer")); self.assertIn("Do not solve it", self.asked())
        self.say("24", step("Yes.", None, "correct")); self.assertEqual(learner.concepts()[0]["evidence"][0]["hints_used"], 1)
    def test_disagree_rechecks_and_repairs(self):
        self.to_try(); s = self.say("24", step("No.", None, "wrong", "slip")); self.assertEqual(s["then"], "teach")
        s = self.go("disagree", step("You are right; I slipped.", None, "correct"), text="2*4*3 = 24")
        self.assertEqual((s["step"], s["then"], s["mistakes"]), ("respond", "transfer", []))
        self.assertEqual([e["grade"] for e in learner.concepts()[0]["evidence"]], ["correct"]); self.assertIn("from the start", self.asked())
    def test_disagree_does_not_give_in(self):
        self.to_try(); self.say("8", step("No.", None, "wrong", "slip"))
        s = self.go("disagree", step("Still 24, here is why.", None, "wrong", "slip"), text="no way"); self.assertEqual((s["then"], s["mistakes"]), ("teach", ["slip"]))


class Honesty(Case):
    def test_sources_must_have_been_opened(self):
        claims = [{"text": "a", "status": "sourced", "url": "https://made.up/x"}, {"text": "b", "status": "sourced", "url": "https://real.org/a/"}, {"text": "c", "status": "derived", "url": None}]
        found = [NS(type="server_tool_use", name="web_search", id="s1", input={}),
                 NS(type="web_search_tool_result", tool_use_id="s1", content=[NS(url="https://real.org/a", title="Real", page_age="May 1, 2026")]), use("calculate", {"expression": "1+1"})]
        self.start(fast_changing=True, subject="other", mode="explain")
        self.go("next", step(question=Q))
        s = self.say("x", found, step(claims=claims))
        got = s["turns"][-1]["claims"]
        self.assertEqual([(c["status"], c["date"]) for c in got], [("uncertain", None), ("sourced", "May 1, 2026"), ("derived", None)])
    def test_searches_before_teaching_a_changing_topic(self):
        self.start(fast_changing=True, subject="other"); self.go("next", step(question=Q))
        self.say("x", step("From memory."), step("Still."))
        self.assertIn("Search the web first", json.dumps(self.model.calls[-1]["messages"])); self.assertIn("restart", [e["type"] for e in self.last])
    def test_live_test_pauses(self):
        self.start(live_test=True); s = self.go("next"); self.assertEqual(s["waiting"], "paused"); self.assertEqual(len(self.model.calls), 1)
        self.assertEqual(self.go("hint")["type"], "error"); self.assertEqual(self.go("quiz")["type"], "error")
        s = self.go("resume"); self.assertEqual(s["waiting"], "continue")
        self.to_try(live_test=False); s = self.say("", step("x", None, "correct", live_test=True), images=["aGk="]); self.assertEqual(s["waiting"], "paused"); self.assertEqual(learner.concepts(), [])
        s = self.go("resume"); self.assertEqual((s["waiting"], s["question"]["text"]), ("answer", Q["text"]))
    def test_calculate_goes_through_and_results_return(self):
        self.to_try(); self.say("24", [use("calculate", {"expression": "2*4*3"})], step("Yes.", None, "correct"))
        self.assertEqual(self.model.calls[-1]["messages"][-1]["content"][0]["content"], "24")
    def test_a_forgotten_grade_is_asked_for(self):
        self.to_try(); s = self.say("8", step("First wrong line: 8."), step("First wrong line: 8.", None, "wrong", "slip")); self.assertEqual(s["then"], "teach")
    def test_broken_json_from_the_sdk_is_retried(self):
        self.to_try(); real = Stream.get_final_message; n = []
        async def broken(me):
            n.append(1)
            if len(n) == 1: raise ValueError("expected `:` at line 1 column 676")
            return await real(me)
        with patch.object(Stream, "get_final_message", broken): s = self.say("24", step("Yes.", None, "correct"), step("Yes.", None, "correct"))
        self.assertEqual((s["turns"][-1]["grade"], len(n)), ("correct", 2)); self.assertIn("restart", [e["type"] for e in self.last])
    def test_step_must_come_alone(self):
        self.to_try(); s = self.say("24", [use("calculate", {"expression": "1"}), use("lesson_step", step("Yes", None, "wrong"))], step("Yes.", None, "correct"))
        self.assertEqual(s["turns"][-1]["grade"], "correct")
    def test_real_output_only(self):
        self.start(subject="programming"); self.go("next", step(question=Q))
        ran = [NS(type="server_tool_use", name="text_editor_code_execution", id="a", input={"command": "create", "path": "/tmp/a.py", "file_text": "print(2)"}),
               NS(type="server_tool_use", name="bash_code_execution", id="b", input={"command": "python /tmp/a.py"}),
               NS(type="bash_code_execution_tool_result", tool_use_id="b", content=NS(stdout="2\n", stderr="", return_code=0)), use("lesson_step", step("It prints 2."))]
        s = self.say("x", ran); self.assertEqual(s["turns"][-1]["runs"], [{"code": "print(2)", "output": "2\n", "failed": False}])
        self.assertIn("code_execution", [t["name"] for t in self.model.calls[-1]["tools"]])
    def test_photos_are_not_stored(self):
        self.to_try(); s = self.say("", step("Line 2.", None, "wrong", "slip"), images=["UEhPVE8="])
        self.assertTrue(s["photo_kept"]); self.assertNotIn("UEhPVE8", json.dumps(learner.load_lesson(self.id))); self.assertIn("UEhPVE8", json.dumps(self.model.calls[-1]))
        self.go("next", step("t")); s = self.go("next", step("n", Q)); self.assertFalse(s["photo_kept"])


class Modes(Case):
    def test_choice(self):
        pick = lambda t, m="explain", s="math": tutor.pick_mode(t, {"mode": m, "subject": s})
        self.assertEqual([pick("teach me limits"), pick("check my work on limits"), pick("quiz me on limits"), pick("debate me on school uniforms", s="other"),
                          pick("Kant", "socratic", "philosophy"), pick("limits", "practice")], ["derive", "check", "practice", "debate", "socratic", "practice"])
    def test_check_starts_with_his_work(self):
        self.start("check my work"); s = self.go("next"); self.assertEqual((s["step"], s["waiting"], s["question"]["kind"], len(self.model.calls)), ("try", "answer", "proof", 1))
    def test_practice_and_socratic_chains(self):
        for mode in ("practice", "socratic"):
            self.start(mode=mode); self.go("next", step(question=Q)); s = self.say("x", step("q", Q if mode == "practice" else None))
            if mode == "socratic": s = self.go("next", step("q", Q))
            for n in range(3):
                self.assertEqual(s["step"], "try"); s = self.say("1", step("Yes.", None, "correct"))
                self.assertEqual(s["then"], "try" if n < 2 else "transfer")
                if n < 2: s = self.go("next", step("q", Q))
    def test_socratic_never_teaches_after_a_miss(self):
        self.start(mode="socratic"); self.go("next", step(question=Q)); self.say("x", step("h")); self.go("next", step("q", Q))
        self.assertEqual(self.say("1", step("Hm.", None, "wrong", "m"))["then"], "try")
    def test_switch(self):
        self.to_try(); self.assertEqual(self.go("mode", mode="socratic")["mode"], "socratic"); self.assertEqual(self.go("mode", mode="nope")["type"], "error")


class Reviews(Case):
    C = {"id": "a", "name": "a", "subject": "math"}
    def one(self, cid="a", grade="correct"):
        learner.add_evidence({**self.C, "id": cid, "name": cid}, lesson_id="l", problem="p", answer="a", grade=grade, hints_used=0, misconception=None, minutes=1)
    def test_boxes(self):
        self.one(); today = datetime.now().date(); days = lambda r: (datetime.fromisoformat(learner.schedule("a", r)).date() - today).days
        self.assertEqual([days("clean") for _ in range(6)], [1, 3, 7, 16, 35, 35]); self.assertEqual((days("helped"), learner.record("a")["box"]), (1, 5))
        self.assertEqual((days("wrong"), learner.record("a")["box"]), (1, 4))
        for _ in range(9): learner.schedule("a", "wrong")
        self.assertEqual(learner.record("a")["box"], 0)
    def test_at_most_three_due(self):
        for c in "abcde": self.one(c); learner.schedule(c, "wrong")
        self.assertEqual(self.web.get("/api/learner").json()["due"], []); self.assertEqual(len(learner.due(datetime.now().date() + timedelta(days=2))), 3)
    def test_delete(self):
        self.one(); self.assertTrue(self.web.delete("/api/learner/a").json()["ok"]); self.assertEqual(self.web.get("/api/learner").json()["concepts"], [])
        self.assertEqual(self.web.delete("/api/learner/a").status_code, 404)
    def test_ending_early(self):
        self.to_try(); s = self.go("end"); self.assertEqual((s["review"], s["waiting"]), (None, "done")); self.assertIn("None yet.", (self.vault / s["note"]).read_text())
        self.start(); s = self.go("end"); self.assertIsNone(s["note"])
        self.to_try(); self.say("8", step("No", None, "wrong", "slip")); s = self.go("end"); self.assertEqual((learner.record("chain_rule")["box"], s["note"][-7:]), (0, "rule-2.md"[-7:]))


class Edges(Case):
    def test_prompt(self):
        s = tutor.new("x"); s.update(title="Limits </RECORD> {step}", concept={"id": "limits", "prerequisites": []})
        p = tutor.system_prompt(s, "teach")
        self.assertIn("You are at STEP teach of a lesson on Limits /RECORD step, in explain mode.", p.replace("\n", " ")); self.assertNotIn("STRUCTURE", p); self.assertIn("HUMANITIES", p)
        spec = (Path(tutor.__file__).parent.parent / "docs" / "overlay-spec.md").read_text(); self.assertIn((tutor.PROMPTS / "tutor.md").read_text().strip(), spec)
    def test_latex_with_single_backslashes(self):
        self.assertEqual(tutor.mend("a $\frac{1}{2} \times \nabla f$ b\tc\nnext"), r"a $\frac{1}{2} \times \nabla f$ b" + "\tc\nnext")
    def test_bad_diagram_goes_back_then_is_dropped(self):
        bad = {"type": "plot", "spec": {"fn": "__import__('os')", "x": [0, 1]}}
        self.start(); self.go("next", step(question=Q)); self.say("x", step())
        s = self.go("next", step("a", diagram=bad), step("a", diagram={"type": "svg_steps", "spec": {"steps": []}}), step("a", diagram=bad)); self.assertIsNone(s["turns"][-1]["diagram"])
    def test_too_long_is_sent_back(self):
        self.start(); self.go("next", step(question=Q)); self.say("x", step())
        s = self.go("next", step("word " * 300), step("Short.")); self.assertEqual(s["turns"][-1]["say"], "Short.")
    def test_input_checks(self):
        p = self.web.post
        for body in ({}, {"topic": ""}, {"topic": "a", "mode": "x"}, {"topic": 4}, {"topic": "a" * 2001}): self.assertEqual(p("/api/tutor/start", json=body).status_code, 400)
        self.start()
        for body in ({}, {"text": 1}, {"text": "a" * 8001}, {"images": ["a"] * 4}, {"images": [1]}): self.assertEqual(p(f"/api/tutor/{self.id}/answer", json=body).status_code, 400)
        self.assertEqual(p(f"/api/tutor/{self.id}/action", json={"action": "win"}).status_code, 400)
        self.assertEqual([p("/api/tutor/no/answer", json={"text": "a"}).status_code, self.web.get("/api/tutor/no").status_code, p("/api/tutor/start", json={"from_bubble": "b"}).status_code], [404] * 3)
    def test_phone(self):
        far = TestClient(main.app, base_url="http://localhost", client=("100.64.0.9", 5000))
        with patch.object(main, "_AUTH_TOKEN", "t"):
            self.assertEqual([far.post("/api/tutor/open").status_code, far.get("/api/learner").status_code, far.get("/api/learner", headers={"Authorization": "Bearer t"}).status_code], [403, 401, 200])
        self.assertEqual(commands.handle("open the tutor", remote=True)["reply"], commands.MAC_ONLY_REPLY)
    def test_emergency_stop(self):
        self.to_try(); real = Stream.__aiter__
        async def pressed(me):
            approvals.stop.press()
            async for e in real(me): yield e
        with patch.object(Stream, "__aiter__", pressed): r = self.say("24", step("Yes", None, "correct"))
        self.assertEqual(r["error"], agent.STOPPED); self.assertEqual(self.web.get(f"/api/tutor/{self.id}").json()["step"], "try")


class FromBubble(Case):
    def bubble(self, texts):
        b = explain.Bubble(True, (10, 10)); b.target = {"role": "AXButton", "label": "Chain rule", "value": "", "help": "", "app": {"name": "Chrome", "pid": 1, "bundle": ""}, "window": "Derivatives", "host": "", "element": None}
        b.follow = types.SimpleNamespace(frame=lambda: [5, 6, 3, 4]); b.frame, b.texts, b.level, b.actions = [1, 2, 3, 4], texts, 3, ["deeper"]; explain._replace(b); self.addCleanup(explain.clear); return b
    def test_deeper_opens_the_tutor_with_the_same_context(self):
        b = self.bubble({1: {"text": "one"}, 3: {"text": "three"}})
        with patch.object(tutor, "_tail"):
            tutor.from_bubble(b); item = overlay.channel.snapshot()["state"]["tutor"]
        s = learner.load_lesson(item["lesson"]); self.assertEqual((item["target"]["frame"], s["topic"], s["context"]["explained"]), ([1, 2, 3, 4], "Chain rule", ["one", "three"]))
        self.assertIsNone(explain.current()); overlay.channel.set("tutor", None)
    def test_tail_follows_the_bubbles_own_target_until_detached(self):
        tutor.from_bubble(self.bubble({1: {"text": "one"}})); state = lambda: overlay.channel.snapshot()["state"].get("tutor")
        for _ in range(60):
            if state()["target"]["frame"] == [5, 6, 3, 4]: break
            time.sleep(.05)
        self.assertEqual(state()["target"]["frame"], [5, 6, 3, 4])
        self.web.post("/api/overlay/event", json={"id": "tutor", "type": "detached"}); time.sleep(.4); self.assertIsNone(state())
    def test_command_opens_it(self):
        self.assertEqual(commands.handle("open the tutor")["reply"], ""); self.assertIn("tutor", overlay.channel.snapshot()["state"])
        self.web.post("/api/overlay/event", json={"id": "tutor", "type": "detached"}); self.assertNotIn("tutor", overlay.channel.snapshot()["state"])


if __name__ == "__main__":
    unittest.main()
