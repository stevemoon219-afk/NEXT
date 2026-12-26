"""
What each stage asks the model for, and what plain code checks about the answer. No calls are made here:
run.py makes them and sends a Bad back to the model as a correction.
"""
from __future__ import annotations

import re

import explain
import tools as T

PROMPTS = T.SYSTEM_PROMPT_PATH.parent / "prompts" / "thesis"
SIDES   = ("for", "against")
SCORES  = ("importance", "testability", "novelty", "evidence", "interest")
PARTS   = ("clarity", "testability", "evidence", "reasoning", "fairness", "originality")
PER_SIDE, MAX_ROUNDS = 3, 3
CLAIM_WORDS = 45           # a longer claim says several things at once, and falls with the weakest of them
WORDS   = (1500, 3000)


class Bad(ValueError):
    """The answer breaks a rule. The text goes back to the model."""


def prompt(name: str) -> str:
    head = "" if name in ("critic", "coach", "debate") else (PROMPTS / "common.md").read_text().strip() + "\n\n"
    return head + (PROMPTS / f"{name}.md").read_text().strip()


def blocks(**data) -> str:
    return "\n\n".join(explain.data_block(k, v) for k, v in data.items() if v is not None)


# ── Shapes ────────────────────────────────────────────────────────────────────

_o, _S, _B, _I = explain._object, {"type": "string"}, {"type": "boolean"}, {"type": "integer"}
_list = lambda of: {"type": "array", "items": of}
_enum = lambda *v: {"type": "string", "enum": list(v)}
_STEP = _o(text=_S, kind=_enum("found", "concluded"), evidence=_list(_S))
_SENTENCE = _o(text=_S, kind=_enum("found", "concluded", "unknown", "plain"), evidence=_list(_S))
_QUERY = _o(q=_S, where=_enum("papers", "arxiv", "web"))
_CASE = dict(claim=_S, scope=_S, argument=_list(_STEP), against=_list(_S))
_REPAIR = _o(answers=_list(_o(objection=_S, outcome=_enum("answered", "accepted", "open"), answer=_S)),
             action=_enum("keep", "narrow", "switch", "reject"), **_CASE, confidence=_enum("low", "medium", "high"), reasons=_list(_S), why=_S)

SHAPES = {
    "question": _o(tension=_S, questions=_list(_o(text=_S, **{k: _I for k in SCORES}))),
    "rivals": _o(claims=_list(_o(claim=_S, supports_if=_S, weakened_if=_S, abandoned_if=_S)), conflicts=_list(_list(_I))),
    "search": _o(plans=_list(_o(claim=_S, **{"for": _list(_QUERY), "against": _list(_QUERY)}))),
    "pick": _o(ids=_list(_S)),
    "evidence": _o(kind=_enum("study", "review", "reference", "official", "news"), method=_S,
                   rows=_list(_o(claim=_S, finding=_S, quote=_S, direction=_enum("for", "against", "mixed"),
                                 strength=_enum("strong", "moderate", "weak"), limits=_S))),
    "choose": _o(none_survived=_B, rival=_S, narrowed=_B, **_CASE, why=_S),
    "critic": _o(objections=_list(_o(claim=_S, problem=_S, severity=_enum("fatal", "major", "minor"), would_answer=_S)), answers_question=_B, survives=_B, breaking_test=_S),
    "repair": _REPAIR, "challenge": _REPAIR,
    "write": _o(title=_S, sections=_list(_o(heading=_S, part=_enum("found", "concluded", "unknown", "other"), sentences=_list(_SENTENCE))),
                one_page=_list(_SENTENCE), bubble=_S, questions=_list(_S), earlier_source={"type": ["string", "null"]}),
    "claim": _o(title=_S, claim=_S, conclusion=_S, evidence_given=_list(_S),
                premises=_list(_o(claim=_S, hidden=_B, factual=_B, supports_if=_S, weakened_if=_S, abandoned_if=_S))),
    "judge": _o(checks=_list(_o(premise=_S, verdict=_enum("true", "disputed", "false", "not testable", "not checked"), why=_S, evidence=_list(_S))),
                follows=_B, logic=_S, counter=_S, rivals=_list(_S), weakest=_S, repair=_S,
                scores=_o(**{p: _o(score=_I, why=_S) for p in PARTS}),
                verdict=_enum("strong", "promising but incomplete", "weak", "refuted"), questions=_list(_S)),
}
SHAPES["explore"] = SHAPES["question"]


# ── Checks ────────────────────────────────────────────────────────────────────

def _known(ids, known, what):
    if (odd := [i for i in ids if i not in known]):
        raise Bad(f"These {what} IDs don't exist: {', '.join(map(str, odd[:5]))}. Use only the IDs you were given.")


def _ids(items) -> list[str]:
    """The row IDs in a list. Models sometimes add a remark to an ID."""
    return list(dict.fromkeys(i for x in items for i in re.findall(r"\bE\d+\b", str(x))))


def _ref(said, known) -> str:
    """The first known ID in what may be "C2 / T0 (pooling)". With {ID: claim}, the claim's own words count as its ID."""
    if isinstance(known, dict):
        same = lambda t: " ".join(str(t).split()).rstrip(".").casefold()
        if hit := next((i for i, text in known.items() if same(text) == same(said)), None):
            return hit
    return next((i for i in re.findall(r"\b[A-Z]\d+\b", str(said)) if i in known), str(said))


def question(d) -> dict:
    if len(d["questions"]) != 8:
        raise Bad("Write exactly 8 questions.")
    if any(not 0 <= q[k] <= 4 for q in d["questions"] for k in SCORES):
        raise Bad("Every score is a whole number from 0 to 4.")
    d["best"] = max(range(8), key=lambda i: (sum(d["questions"][i][k] for k in SCORES), d["questions"][i]["testability"]))
    return d


def rivals(d) -> dict:
    if len(d["claims"]) != 3 or len({c["claim"].strip().lower() for c in d["claims"]}) != 3:
        raise Bad("Write exactly three different claims.")
    if not any(len(set(p)) == 2 and set(p) <= {1, 2, 3} for p in d["conflicts"]):
        raise Bad("At least two of the claims must conflict. Name the pair in conflicts by position.")
    _tests(d["claims"])
    return d


def _tests(items):
    if any(not c[k].strip() for c in items for k in ("supports_if", "weakened_if", "abandoned_if")):
        raise Bad("Every claim needs all three parts of its test.")


def plan(d, claims: dict[str, str]) -> list[dict]:
    """The searches in the order they are made: both sides of every claim take turns, so stopping early stays fair."""
    by = {_ref(p["claim"], claims): p for p in d["plans"]}
    if set(by) != set(claims):
        raise Bad(f"Give one plan for each of these claims and no other: {', '.join(claims)}. Name each claim by its ID.")
    if any(len(by[c][s]) != PER_SIDE for c in claims for s in SIDES):
        raise Bad(f"Every claim needs exactly {PER_SIDE} searches for it and {PER_SIDE} against it.")
    out = [{"q": " ".join(re.sub(r"[\"“”]", " ", by[c][s][i]["q"]).split())[:160], "where": by[c][s][i]["where"], "claim": c, "side": s}
           for i in range(PER_SIDE) for c in claims for s in SIDES]
    if any(len(q["q"]) < 4 for q in out):
        raise Bad("A search is empty.")
    seen = set()                                        # one web search a side: they cost the most
    for q in out:
        if q["where"] == "web":
            if (q["claim"], q["side"]) in seen:
                q["where"] = "papers"
            seen.add((q["claim"], q["side"]))
    return out


def case(d, rows: set[str], *, need=2) -> dict:
    """A claim with its argument, from choose and repair."""
    if len(d["claim"].split()) < 5 or not d["scope"].strip():
        raise Bad("Give the claim as one full sentence, and its scope.")
    if len(d["claim"].split()) > CLAIM_WORDS:
        raise Bad(f"The claim is too long. Say it in one sentence of at most {CLAIM_WORDS} words and put its limits in `scope`.")
    if len(d["argument"]) < need:
        raise Bad("Write the argument as at least two steps.")
    d["against"] = _ids(d["against"])
    for s in d["argument"]:
        s["evidence"] = _ids(s["evidence"])
        _known(s["evidence"], rows, "evidence")
        if s["kind"] == "found" and not s["evidence"]:
            raise Bad(f"This step says a source found something but names no row: “{s['text'][:80]}”")
    if not any(s["evidence"] for s in d["argument"]):
        raise Bad("No step rests on a row of the table.")
    _known(d["against"], rows, "evidence")
    d["argument"] = [{"id": f"C{i}", **{k: s[k] for k in ("text", "kind", "evidence")}} for i, s in enumerate(d["argument"], 1)]
    return d


def choose(d, rivals_: set[str], rows: set[str]) -> dict:
    if d["none_survived"]:
        if not d["why"].strip():
            raise Bad("Say in why no claim survived.")
        return d
    d["rival"] = _ref(d["rival"], rivals_)
    _known([d["rival"]], rivals_, "claim")
    return case(d, rows)


def critic(d, claim_ids: set[str]) -> dict:
    if not d["objections"]:
        raise Bad("Give at least one objection, each tied to a claim ID.")
    for o in d["objections"]:
        o["claim"] = "T0" if re.match(r"(the )?scope\b", o["claim"], re.I) else _ref(o["claim"], claim_ids)     # the scope is part of the main claim
    _known([o["claim"] for o in d["objections"]], claim_ids, "claim")
    d["objections"] = d["objections"][:5]
    if not d["answers_question"]:                       # true or not, it isn't an answer: the claim can't stay
        if not any(o["claim"] == "T0" and o["severity"] == "fatal" for o in d["objections"]):
            d["objections"] = [{"claim": "T0", "problem": "The claim doesn’t answer the question that was asked.", "severity": "fatal",
                                "would_answer": "A claim about the same things the question asks about."}] + d["objections"][:4]
        d["survives"] = False
    return d


def repair(d, objections: dict[str, str], rivals_: set[str], rows: set[str], before: str) -> dict:
    """objections: {ID: severity}. Every one gets an outcome, and a fatal one can't be waved through."""
    got = {_ref(a["objection"], objections): a for a in d["answers"]}
    _known(got, objections, "objection")
    if (left := [o for o in objections if o not in got or not got[o]["answer"].strip()]):
        raise Bad(f"Every objection needs an outcome and an answer. Missing: {', '.join(left)}.")
    if d["action"] == "reject":
        return d
    if d["action"] == "keep" and any(objections[o] == "fatal" and got[o]["outcome"] != "answered" for o in objections):
        raise Bad("A fatal objection that isn't answered can't leave the claim as it is. Narrow, switch or reject.")
    case(d, rows)
    if d["action"] == "keep":
        d["claim"] = before
    elif d["action"] == "switch" and d["claim"].strip() == before.strip():
        raise Bad("switch needs another claim.")
    return d


_NUMBER = re.compile(r"\d|\bper ?cent\b|\b(?:stud(?:y|ies)|trials?|experiments?|researchers|meta-analys[ei]s) (?:found|show|report|suggest|demonstrate)", re.I)
_BOAST  = re.compile(r"\b(?:nobody|no one|no-one) (?:has )?(?:ever )?(?:thought|considered|noticed)|\bfirst (?:ever|in history)\b", re.I)


def _sentence_problem(s: dict, rows: set[str]) -> str:
    if [i for i in s["evidence"] if i not in rows]:
        return "names a row that doesn't exist"
    if not s["evidence"] and s["kind"] == "found":
        return "states what a source found without a row"
    if not s["evidence"] and s["kind"] != "plain" and _NUMBER.search(s["text"]):
        return "has a number or a study's result without a row"
    if not s["evidence"] and s["kind"] == "plain" and re.search(r"\d\s*%|\bper ?cent\b", s["text"]):
        return "has a number without a row"
    return "claims that nobody thought of this" if _BOAST.search(s["text"]) else ""


def words(sentences) -> int:
    return sum(len(s["text"].split()) for s in sentences)


def write(d, rows: set[str], sources: set[str], last: bool) -> dict:
    """On the last try, sentences that still break a rule are cut and counted instead."""
    every = [s for sec in d["sections"] for s in sec["sentences"]]
    for s in [*every, *d["one_page"]]:
        s["evidence"] = _ids(s["evidence"])
    broken = [(s, p) for s in [*every, *d["one_page"]] if (p := _sentence_problem(s, rows))]
    if broken and not last:
        raise Bad("These sentences break the rules. Add the right row, change the sentence or leave it out:\n"
                  + "\n".join(f"- {p}: “{s['text'][:140]}”" for s, p in broken[:12]))
    cut = [id(s) for s, _ in broken]
    for sec in d["sections"]:
        sec["sentences"] = [s for s in sec["sentences"] if id(s) not in cut]
    d["one_page"] = [s for s in d["one_page"] if id(s) not in cut]
    d["sections"] = [sec for sec in d["sections"] if sec["sentences"]]
    d["cut"], n = len(cut), words(s for sec in d["sections"] for s in sec["sentences"])
    if not {"found", "concluded", "unknown", "other"} <= {sec["part"] for sec in d["sections"]}:
        raise Bad("The paper needs sections for all four parts: found, concluded, unknown and other.")
    if not last and not WORDS[0] <= n <= WORDS[1]:
        raise Bad(f"The sections have {n} words together. They need {WORDS[0]} to {WORDS[1]}.")
    if len(d["questions"]) != 3:
        raise Bad("Give exactly three questions.")
    if d["earlier_source"] is not None and d["earlier_source"] not in sources:
        d["earlier_source"] = None
    d["words"] = n
    return d


def claim(d) -> dict:
    if not 2 <= len(d["premises"]) <= 7:
        raise Bad("Give 2 to 7 premises.")
    _tests(d["premises"])
    return d


def judge(d, premises: set[str], rows: set[str]) -> dict:
    for c in d["checks"]:
        c["premise"] = _ref(c["premise"], premises)
    if {c["premise"] for c in d["checks"]} != premises or len(d["checks"]) != len(premises):
        raise Bad(f"Check each premise once: {', '.join(sorted(premises))}.")
    for c in d["checks"]:
        c["evidence"] = _ids(c["evidence"])
        _known(c["evidence"], rows, "evidence")
        if c["verdict"] in ("true", "disputed", "false") and not c["evidence"]:
            raise Bad(f"{c['premise']} is called {c['verdict']} without a row. Name the rows or use “not checked”.")
    scores = d["scores"]
    if any(not 0 <= scores[p]["score"] <= 4 for p in PARTS):
        raise Bad("Scores go from 0 to 4.")
    if (bare := [p for p in PARTS if scores[p]["score"] < 3 and len(scores[p]["why"].split()) < 4]):
        raise Bad(f"Explain every score below 3: {', '.join(bare)}.")
    if d["verdict"] == "strong" and min(scores["reasoning"]["score"], scores["evidence"]["score"]) <= 1:
        raise Bad("With 0 or 1 for reasoning or evidence the verdict can't be strong.")
    if d["verdict"] == "strong" and not d["follows"]:
        raise Bad("If the conclusion doesn't follow, the verdict can't be strong.")
    return d


def confidence(said: str, evidence: list[dict], sources: list[dict], open_: list[dict], cited: set[str]) -> tuple[str, list[str]]:
    """The highest confidence the evidence allows, whatever the model says."""
    by, limits, cap = {s["id"]: s for s in sources}, [], 2
    used = {e["source_id"] for e in evidence if e["id"] in cited}
    if len(used) < 2:
        cap, limits = 0, limits + ["It rests on fewer than two sources."]
    elif len(used) < 4:
        cap, limits = min(cap, 1), limits + [f"It rests on only {len(used)} sources."]
    if used and all(by[s]["read_level"] == "abstract" for s in used):
        cap, limits = 0, limits + ["Only abstracts could be read."]
    if any(o["severity"] in ("fatal", "major") for o in open_):
        cap, limits = min(cap, 1), limits + ["A serious objection is still open."]
    levels = ("low", "medium", "high")
    return levels[min(cap, levels.index(said))], limits
