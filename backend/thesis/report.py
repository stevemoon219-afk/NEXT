"""
The files of a finished thesis: saved source texts under ~/.next/theses, and the readable copy in Obsidian
under AI/theses/YYYY-MM-DD-short-title/. Written by code from the database, so a citation always has a row behind it.
"""
from __future__ import annotations

import re

import tools as T

from . import store

LABEL = "Written by NEXT"
VERDICTS = {"survived": "The thesis survived.", "narrowed": "The thesis survived in a narrower form.", "failed": "This thesis failed."}


def short(text: str, n: int) -> str:
    text = " ".join(str(text).split())
    return text if len(text) <= n else text[:n - 1].rsplit(" ", 1)[0] + "…"


def _md(text) -> str:
    """One line of text that can't turn into a link, a tag or a table cell."""
    return re.sub(r"([\\\[\]<>|`*_#])", r"\\\1", " ".join(str(text or "").split()))


def _url(url: str) -> str:
    return url.replace("(", "%28").replace(")", "%29").replace(" ", "%20") if re.match(r"https?://", url or "") else ""


# ── Saved sources ─────────────────────────────────────────────────────────────

def save_source(tid: str, sid: str, row: dict, url: str, text: str) -> str:
    d = store.folder(tid) / "sources"
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    one = lambda s: " ".join(str(s or "").split())
    (d / f"{sid}.txt").write_text(f"Title: {one(row['title'])}\nAddress: {one(url)}\nFetched: {row['fetched']}\nRead: {row['read_level']}\n\n{text}", encoding="utf-8")
    return f"{tid}/sources/{sid}.txt"


def source_text(tid: str, sid: str) -> str:
    return (store.folder(tid) / "sources" / f"{sid}.txt").read_text(encoding="utf-8").split("\n\n", 1)[1]


# ── Pieces ────────────────────────────────────────────────────────────────────

def originality(tid: str) -> str:
    p, by = store.work(tid, "paper"), {s["id"]: s for s in store.rows("sources", tid)}
    n = sum("hits" in q for q in store.work(tid, "queries", []))
    if p.get("earlier_source") in by:
        s = by[p["earlier_source"]]
        return f"An earlier source already makes this claim: {s['title']} ({s['year'] or 'no year'})."
    return f"I found no earlier source making this exact claim. That covers only the {n} searches listed here, not everything ever published."


class Files:
    def __init__(self, tid: str):
        self.tid, self.t = tid, store.get(tid)
        self.by  = {s["id"]: s for s in store.rows("sources", tid)}
        self.ev  = {e["id"]: e for e in store.rows("evidence", tid)}
        self.obj = store.rows("objections", tid)
        self.title = short(store.work(tid, "title", "") or "Thesis", 120)

    def cite(self, ids) -> str:
        out = []
        for i in ids:
            s = self.by[self.ev[i]["source_id"]]
            out.append(f"[\\[{i}\\]]({_url(s['url'])})" if _url(s["url"]) else f"\\[{i}\\]")
        return " " + " ".join(out) if out else ""

    def head(self, kind: str) -> str:
        t = self.t
        return (f"---\ndate: {store.now()[:10]}\nauthor: NEXT\nkind: {kind}\nstatus: {t['status']}\nversion: {t['version']}\n---\n\n"
                f"**{LABEL}**, not by Steve.\n\n# {_md(self.title)}\n")

    def text(self, sentences) -> str:
        return " ".join(" ".join(s["text"].split()) + self.cite(s["evidence"]) for s in sentences)

    def conf(self) -> str:
        c = store.work(self.tid, "confidence")
        return f"**Confidence: {c['level']}.** " + " ".join(short(x, 300) for x in c["reasons"]) if c else ""

    # Each of these is one file.

    def paper(self) -> str:
        p, t = store.work(self.tid, "paper"), self.t
        parts = {"found": "What sources found", "concluded": "What NEXT concluded", "unknown": "What remains unknown", "other": ""}
        out = [self.head("thesis"), f"**Question:** {_md(t['question'])}", f"**Thesis:** {_md(t['claim'])}", f"**Scope:** {_md(t['scope'])}", VERDICTS[t["status"]], self.conf()]
        for s in p["sections"]:
            out += [f"## {_md(s['heading'])}" + (f"\n*{parts[s['part']]}*" if parts[s["part"]] else ""), self.text(s["sentences"])]
        out += ["## Is it new?", originality(self.tid), "Searches: " + "; ".join(f"“{_md(q['q'])}” ({q['side']} {q['claim']}, {q['where']})" for q in store.work(self.tid, "queries", []) if "hits" in q) + ".",
                "## Three questions to challenge NEXT on", "\n".join(f"{i}. {q}" for i, q in enumerate(p["questions"], 1)), self.sources()]
        return "\n\n".join(x for x in out if x)

    def one_page(self) -> str:
        return "\n\n".join([self.head("one page"), f"**Thesis:** {_md(self.t['claim'])}", self.conf(), self.text(store.work(self.tid, "paper")["one_page"])])

    def failure(self) -> str:
        out = [self.head("failed thesis"), "## This thesis failed", store.work(self.tid, "failed", ""),
               f"**Question:** {_md(self.t['question'])}", f"**Last claim:** {_md(self.t['claim'])}" if self.t["claim"] else "",
               "## The answers NEXT compared", "\n".join(f"- **{r['id']}:** {_md(r['claim'])}" for r in store.rows("rivals", self.tid)), self.sources()]
        return "\n\n".join(x for x in out if x)

    def sources(self) -> str:
        lines = []
        for s in self.by.values():
            state = {"full": "full text read", "part": "first part of the text read", "abstract": "only the abstract read", "unread": "could not be opened"}[s["read_level"]]
            link = f"[{_md(s['title'])}]({_url(s['url'])})" if _url(s["url"]) else _md(s["title"])
            lines.append(f"- **{s['id']}** {_md(s['authors'])}{' ' if s['authors'] else ''}({s['year'] or 'no year'}). {link}. {_md(s['journal'])}. *{state}*" + (f" {_md(s['note'])}" if s["note"] else ""))
        return "## Sources\n" + ("\n".join(lines) or "None.")

    def table(self) -> str:
        out = [self.head("evidence"), "| Row | About | Direction | Strength | Finding | Quote | Limits | Source |", "| --- " * 8 + "|"]
        rows = "\n".join(f"| {e['id']} | {e['rival_id']} | {e['direction']} | {e['strength']} | {_md(e['finding'])} | “{_md(e['quote'])}” | {_md(e['limits'])} | "
                         f"[{e['source_id']}]({_url(self.by[e['source_id']]['url'])}){' **retracted, not used**' if self.by[e['source_id']]['retracted'] else ''} |" for e in self.ev.values())
        n = store.work(self.tid, "dropped", 0)
        return out[0] + "\n" + "\n".join(out[1:]) + "\n" + rows + f"\n\nRows thrown away because their quote wasn’t in the text or didn’t fit a claim: {n}.\n\n" + self.sources()

    def map(self) -> str:
        c, t = store.work(self.tid, "case", {}), self.t
        tests = "\n".join(f"- **{r['id']}{' (chosen)' if r['chosen'] else ''}:** {_md(r['claim'])}\n  - Supported by: {_md(r['supports_if'])}\n  - Weakened by: {_md(r['weakened_if'])}\n  - Given up if: {_md(r['abandoned_if'])}"
                          for r in store.rows("rivals", self.tid))
        steps = "\n".join(f"- **{s['id']}** ({'sources found' if s['kind'] == 'found' else 'NEXT concluded'}) {_md(s['text'])}{self.cite(s['evidence'])}" for s in c.get("argument", []))
        return "\n\n".join([self.head("argument map"), f"**T0:** {_md(t['claim'])}", "## Steps", steps or "None.", "## Evidence against it", self.cite(c.get("against", [])).strip() or "None in the table.",
                            "## The rival answers and their tests, written before the research", tests])

    def critic(self) -> str:
        out, rounds = [self.head("critic’s report")], store.work(self.tid, "critic", {})
        for key in sorted({str(o["round"]) for o in self.obj} | set(rounds), key=int):
            v, n = divmod(int(key), 100)
            out.append("## Steve’s objections" if key == "0" else f"## Version {v}, round {n}")
            if key in rounds:
                out.append(f"Claim under attack: {_md(rounds[key]['claim'])}")
            for o in self.obj:
                if str(o["round"]) == key:
                    out.append(f"- **{o['id']}** on {o['claim_ref']}, {o['severity']}, **{o['outcome'] or 'not answered'}**, raised by {'Steve' if o['raised_by'] == 'steve' else 'the critic'}\n"
                               f"  - {_md(o['problem'])}\n  - Reply: {_md(o['answer']) or 'none'}")
            if key in rounds:
                out.append(f"Test most likely to break it: {_md(rounds[key]['breaking_test'])}")
        changes = store.work(self.tid, "changes", [])
        out += ["## What changed", "\n".join(f"- Version {c['version']}, because of {c['by']} ({', '.join(c['objections']) or 'no single objection'}): {_md(c['why'])}\n  - Before: {_md(c['from'])}\n  - After: {_md(c['to']) or 'given up'}"
                                              for c in changes) or "Nothing."]
        return "\n\n".join(out)

    def analysis(self) -> str:
        m, v = store.work(self.tid, "map"), store.work(self.tid, "verdict")
        checks = {c["premise"]: c for c in v["checks"]}
        prem = "\n".join(f"- **{p['id']}**{' (hidden)' if p['hidden'] else ''} {_md(p['claim'])}\n  - **{checks[p['id']]['verdict']}:** {_md(checks[p['id']]['why'])}{self.cite(checks[p['id']]['evidence'])}" for p in m["premises"])
        scores = "\n".join(f"| {k} | {x['score']} of 4 | {_md(x['why'])} |" for k, x in v["scores"].items())
        return "\n\n".join([self.head("analysis"), f"**Verdict: {v['verdict']}**", f"## The claim\n{_md(m['claim'])}", f"## Premises\n{prem}",
                            "## Evidence it offers\n" + ("\n".join(f"- {_md(x)}" for x in m["evidence_given"]) or "None."), f"## Conclusion it wants\n{_md(m['conclusion'])}",
                            f"## Does it follow?\n{'Yes' if v['follows'] else 'No'}. {v['logic']}", f"## The strongest counterargument\n{v['counter']}",
                            "## Other explanations\n" + "\n".join(f"- {_md(x)}" for x in v["rivals"]), f"## Weakest link\n{v['weakest']}\n\n**Repair:** {v['repair']}",
                            f"## Scores\n| Part | Score | Why |\n| --- | --- | --- |\n{scores}", "## Think about next\n" + "\n".join(f"{i}. {q}" for i, q in enumerate(v["questions"], 1)), self.sources()])


def _folder(tid: str, title: str) -> str:
    """The thesis's own folder in the vault. Never one that is already there."""
    if (rel := store.work(tid, "folder")):
        return rel
    slug = re.sub(r"[^\w]+", "-", title.lower()).strip("-")[:50].strip("-") or "thesis"
    base = rel = f"AI/theses/{store.now()[:10]}-{slug}"
    n = 2
    while T._obsidian_path(rel + "/x.md").parent.exists():
        rel, n = f"{base}-{n}", n + 1
    store.put(tid, "folder", rel)
    return rel


def export(tid: str, only_critic=False) -> str:
    """Write the files and return the main one. A new version gets new files; none is ever overwritten."""
    f = Files(tid)
    if f.t["status"] == "done":
        files = {"analysis": f.analysis, "evidence": f.table}
    elif f.t["status"] == "failed":
        files = {"failed": f.failure, "evidence": f.table, "argument-map": f.map, "critic": f.critic}
    else:
        files = {"thesis": f.paper, "one-page": f.one_page, "evidence": f.table, "argument-map": f.map, "critic": f.critic}
    if only_critic:
        files = {"critic": f.critic}
    folder, end, main = _folder(tid, f.title), f"-v{f.t['version']}" if f.t["version"] > 1 else "", ""
    for name, make in files.items():
        rel, n = f"{folder}/{name}{end}.md", 2
        while T._obsidian_path(rel).exists():
            rel, n = f"{folder}/{name}{end}-{n}.md", n + 1
        T._obsidian_write(rel, make() + "\n")
        main = main or rel
    return store.work(tid, "note", main) if only_critic else main
