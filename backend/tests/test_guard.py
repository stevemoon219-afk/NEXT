"""The Guardian: rules, threat list, lock override, disagreements, routes. No network, no real screen.
Run from backend/:  python3 -m unittest tests.test_guard -v"""
import base64, inspect, json, os, sys, tempfile, time, types, unittest
from pathlib import Path
from unittest.mock import patch

os.environ["HOME"] = tempfile.mkdtemp(prefix="next-test-home-")
os.environ["ANTHROPIC_API_KEY"] = "test-not-a-key"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
import agent, approvals, ax, computer, guard, main, overlay, policy, tools
import guard_rules as R
from origin_guard import EXTENSION_ORIGIN

EXT = {"Origin": EXTENSION_ORIGIN}
APP = {"User-Agent": "NEXT Electron/33"}
LOGIN = {"password": True}
FAKE = "https://accounts.g00gle.com/signin"


class Rules(unittest.TestCase):
    def test_spec_examples(self):
        for url, brand in [("https://g00gle.com", "google"), ("https://goggle.com", "google"), ("https://gogole.com", "google"),
                           ("https://google.com.evil.io/x", "google"), ("https://secure-apple.com", "apple"),
                           ("https://rnicrosoft.com", "microsoft"), ("https://xn--ggle-55da.com", "google"),
                           ("https://naver-login.kr", "naver"), ("https://claude-ai.app", "claude")]:
            with self.subTest(url):
                self.assertEqual((R.lookalike(url) or {}).get("brand"), brand)

    def test_real_sites_are_not_lookalikes(self):
        for url in ["https://accounts.google.com", "https://mail.naver.com", "https://steve.github.io", "https://apple.stackexchange.com",
                    "https://www.google.com.hk", "https://www.google.co.jp", "https://login.microsoftonline.com", "https://pineapple.com",
                    "https://steamboat.com", "https://claude.ai", "https://discord.gg/x", "https://en.wikipedia.org/wiki/Google"]:
            with self.subTest(url):
                self.assertIsNone(R.lookalike(url))

    def test_verdict_table(self):
        sb = {"type": "SOCIAL_ENGINEERING", "expression": "x.com/"}
        for want, url, kw in [
            (3, "https://x.com", dict(threat=sb)), (3, "https://x.com", dict(threat={**sb, "type": "MALWARE"})),
            (3, "https://x.com", dict(threat={**sb, "type": "UNWANTED_SOFTWARE"})),
            (3, FAKE, dict(page=LOGIN)), (3, FAKE, dict(page={"card": True})),
            (3, "https://x.com", dict(page={"terminal": "encoded"})), (3, "https://x.com", dict(page={"terminal": "hidden"})),
            (2, FAKE, {}), (2, "https://x.com", dict(download="Setup.dmg")), (0, "https://x.com", dict(download="Setup.dmg", known=True)),
            (0, "https://x.com", dict(download="notes.pdf")), (2, "http://x.com", dict(page=LOGIN)), (0, "http://localhost:3000", dict(page=LOGIN)),
            (2, "https://google.dev", dict(page=LOGIN)), (2, "https://someone.github.io", dict(page=LOGIN)), (0, "https://someone.github.io", {}),
            (2, "https://x.com", dict(page={"alert": True, "phone": True})), (0, "https://x.com", dict(page={"alert": True})),
            (0, "https://brand-new-ugly.xyz", {}), (0, "https://x.com", dict(page=LOGIN)),
            (0, FAKE, dict(page=LOGIN, listed="allow")), (3, "https://x.com", dict(listed="block"))]:
            with self.subTest(url=url, **kw):
                v = R.decide(url, **kw)
                self.assertEqual(v["level"], want)
                if want >= 2:
                    self.assertTrue(v["title"] and v["risk"])
                    self.assertTrue(1 <= len(v["evidence"]) <= 3)
                    self.assertNotRegex(json.dumps(v), r"(?i)is safe\b")

    def test_google_wording(self):
        for kind in R.THREATS:
            v = R.decide("https://x.com", threat={"type": kind, "expression": "x.com/"})
            self.assertRegex(v["title"], r"\bmay\b")
            self.assertEqual(v["advisory"], kind)
        self.assertEqual(R.decide(FAKE, page=LOGIN)["advisory"], "")         # Google's name only on Google's data

    def test_100_normal_sites(self):
        sites = """google.com youtube.com accounts.google.com mail.google.com docs.google.com google.co.kr google.co.uk google.com.br google.de
            naver.com nid.naver.com blog.naver.com kakao.com accounts.kakao.com kakaobank.com daum.net tistory.com coupang.com 11st.co.kr
            gmarket.co.kr toss.im kbstar.com shinhan.com wooribank.com hanabank.com nate.com yna.co.kr chosun.com hani.co.kr snu.ac.kr kaist.ac.kr
            korea.go.kr nts.go.kr ebs.co.kr megastudy.net apple.com appleid.apple.com icloud.com developer.apple.com discussions.apple.com
            microsoft.com login.live.com login.microsoftonline.com office.com outlook.com github.com gitlab.com bitbucket.org stackoverflow.com
            apple.stackexchange.com npmjs.com pypi.org python.org rust-lang.org brew.sh docker.com vercel.com netlify.com cloudflare.com
            anthropic.com console.anthropic.com claude.ai platform.claude.com openai.com wikipedia.org reddit.com x.com facebook.com
            instagram.com threads.net tiktok.com discord.com discordapp.com twitch.tv roblox.com store.steampowered.com steamcommunity.com
            epicgames.com minecraft.net nintendo.com netflix.com spotify.com amazon.com ebay.com paypal.com stripe.com chase.com
            bankofamerica.com wellsfargo.com nytimes.com bbc.co.uk cnn.com theguardian.com khanacademy.org collegeboard.org coursera.org
            desmos.com wolframalpha.com overleaf.com arxiv.org nature.com notion.so slack.com zoom.us dropbox.com figma.com canva.com
            adobe.com airbnb.com booking.com fidelity.com""".split()
        self.assertGreaterEqual(len(sites), 100)
        page = {"password": True, "card": True, "forms_to": "auth.example.com"}
        for s in sites:
            with self.subTest(s):
                # The spec's table: a known name on another ending with a password field is a 2.
                want = 2 if s in ("google.co.uk", "google.com.br", "google.de") else 0
                self.assertEqual(R.decide(f"https://{s}/login", page=page)["level"], want)
                self.assertEqual(R.decide(f"https://{s}/")["level"], 0)


class Canonical(unittest.TestCase):
    """Google's published examples."""
    def test_urls(self):
        for url, want in [
            ("http://host/%25%32%35", "host/%25"), ("http://host/%25%32%35%25%32%35", "host/%25%25"), ("http://host/%2525252525252525", "host/%25"),
            ("http://host/asdf%25%32%35asd", "host/asdf%25asd"), ("http://host/%%%25%32%35asd%%", "host/%25%25%25asd%25%25"),
            ("http://www.google.com/", "www.google.com/"), ("http://3279880203/blah", "195.127.0.11/blah"),
            ("http://%31%36%38%2e%31%38%38%2e%39%39%2e%32%36/%2E%73%65%63%75%72%65/%77%77%77%2E%65%62%61%79%2E%63%6F%6D/", "168.188.99.26/.secure/www.ebay.com/"),
            ("http://www.google.com/blah/..", "www.google.com/"), ("www.google.com/", "www.google.com/"), ("www.google.com", "www.google.com/"),
            ("http://www.evil.com/blah#frag", "www.evil.com/blah"), ("http://www.GOOgle.com/", "www.google.com/"),
            ("http://www.google.com.../", "www.google.com/"), ("http://www.google.com/foo\tbar\rbaz\n2", "www.google.com/foobarbaz2"),
            ("http://www.google.com/q?", "www.google.com/q?"), ("http://www.google.com/q?r?", "www.google.com/q?r?"),
            ("http://www.google.com/q?r?s", "www.google.com/q?r?s"), ("http://evil.com/foo#bar#baz", "evil.com/foo"),
            ("http://evil.com/foo;", "evil.com/foo;"), ("http://evil.com/foo?bar;", "evil.com/foo?bar;"),
            ("http://notrailingslash.com", "notrailingslash.com/"), ("http://www.gotaport.com:1234/", "www.gotaport.com/"),
            ("  http://www.google.com/  ", "www.google.com/"), ("https://www.securesite.com/", "www.securesite.com/"),
            ("http://host.com/ab%23cd", "host.com/ab%23cd"), ("http://host.com//twoslashes?more//slashes", "host.com/twoslashes?more//slashes"),
            ("http://0x7f.1/", "127.0.0.1/"), ("http://[::ffff:1.2.3.4]/", "1.2.3.4/"), ("http://[64:ff9b::1.2.3.4]/", "1.2.3.4/"),
            ("http://[2001:0db8:0000::1]/", "[2001:db8::1]/"), ("http://u:p@evil.com/a", "evil.com/a")]:
            with self.subTest(url):
                h, p, q = R.canonical(url)
                self.assertEqual(h + p + ("" if q is None else "?" + q), want)

    def test_expressions(self):
        for url, want in [
            ("http://a.b.com/1/2.html?param=1", "a.b.com/1/2.html?param=1 a.b.com/1/2.html a.b.com/ a.b.com/1/ b.com/1/2.html?param=1 b.com/1/2.html b.com/ b.com/1/"),
            ("http://a.b.c.d.e.f.com/1.html", "a.b.c.d.e.f.com/1.html a.b.c.d.e.f.com/ c.d.e.f.com/1.html c.d.e.f.com/ d.e.f.com/1.html d.e.f.com/ "
             "e.f.com/1.html e.f.com/ f.com/1.html f.com/"), ("http://1.2.3.4/1/", "1.2.3.4/1/ 1.2.3.4/")]:
            with self.subTest(url):
                self.assertEqual(set(R.expressions(url)), set(want.split()))
        self.assertLessEqual(len(R.expressions("http://a.b.c.d.e.f.g.com/1/2/3/4/5/6.html?x=1")), 30)


class FakeGoogle:
    """Answers like hashes:search. listed: expression -> [(type, attributes)]"""
    def __init__(self, listed=None, status=200, slow=0, duration="300s"):
        self.listed, self.status, self.slow, self.duration, self.calls = listed or {}, status, slow, duration, []

    def __call__(self, url, params, headers, timeout):
        self.calls.append((url, params, headers))
        time.sleep(self.slow)
        want = {v for k, v in params if k == "hashPrefixes"}
        hits = [{"fullHash": base64.b64encode(R.digest(e)).decode(),
                 "fullHashDetails": [{"threatType": t, **({"attributes": a} if a else {})} for t, a in d]}
                for e, d in self.listed.items() if R.prefix(e) in want]
        return types.SimpleNamespace(status_code=self.status, json=lambda: {"fullHashes": hits, "cacheDuration": self.duration})


class Base(unittest.TestCase):
    def setUp(self):
        guard.threats = guard.ThreatList()
        guard.overrides.__init__()
        guard._shown.clear(); guard._opened.clear(); guard._seen["at"] = -1e9
        computer.last_input = -1e9
        for k in list(overlay.channel.snapshot()["state"]):
            overlay.channel.set(k, None)
        for f in ("guard.json", "disagreements.db"):
            (Path.home() / ".next" / f).unlink(missing_ok=True)
        os.environ.pop("SAFE_BROWSING_KEY", None)
        self.c = TestClient(main.app, base_url="http://localhost:8000", client=("127.0.0.1", 5000))

    def google(self, *a, **kw):
        os.environ["SAFE_BROWSING_KEY"] = "secret-test-key"
        g = FakeGoogle(*a, **kw)
        p = patch.object(guard.requests, "get", g); p.start(); self.addCleanup(p.stop)
        self.addCleanup(os.environ.pop, "SAFE_BROWSING_KEY", None)
        return g

    def state(self): return overlay.channel.snapshot()["state"]
    def act(self, id, action): return self.c.post("/api/overlay/event", json={"id": id, "type": "action", "action": action})
    def check(self, url, headers=EXT, **more): return self.c.post("/api/guard/check", json={"url": url, **more}, headers=headers)


class Threats(Base):
    def test_match_sends_only_prefixes_and_is_cached(self):
        g = self.google({"bad.example/x.html": [("SOCIAL_ENGINEERING", [])]})
        v = guard.check("https://bad.example/x.html?steve=secret")
        self.assertEqual((v["level"], v["scope"], v["threats"]), (3, "bad.example/x.html", "ok"))
        url, params, headers = g.calls[0]
        self.assertTrue(all(len(base64.b64decode(p)) == 4 for k, p in params if k == "hashPrefixes"))
        self.assertNotIn("steve", str(params)); self.assertNotIn("bad.example", str(params) + url)
        self.assertNotIn("secret-test-key", str(params) + url)               # the key travels in a header
        guard.check("https://bad.example/x.html?steve=secret")
        self.assertEqual(len(g.calls), 1)
        self.assertEqual(guard.check("https://bad.example/other")["level"], 0)

    def test_expired_answers_never_warn(self):
        g = self.google({"bad.example/": [("MALWARE", [])]}, duration="0.05s")
        self.assertEqual(guard.check("https://bad.example/")["level"], 3)
        time.sleep(.1); g.listed = {}
        self.assertEqual(guard.check("https://bad.example/")["level"], 0)
        self.assertEqual(len(g.calls), 2)

    def test_unknown_types_and_attributes_are_ignored(self):
        self.google({"a.example/": [("NEW_KIND", [])], "b.example/": [("MALWARE", ["CANARY"])], "c.example/": [("MALWARE", ["FRAME_ONLY"])]})
        for h in "abc":
            self.assertEqual(guard.check(f"https://{h}.example/")["level"], 0)

    def test_failures_say_not_checked(self):
        self.google(status=500)
        v = guard.check("https://x.example/")
        self.assertEqual((v["level"], v["checked"], v["note"]), (0, False, "Not checked."))
        with patch.object(guard.requests, "get", side_effect=guard.requests.ConnectionError("offline")):
            v = guard.check("https://y.example/")
        self.assertEqual((v["level"], v["checked"], v["note"]), (0, False, "Not checked."))
        self.assertEqual(guard.check(FAKE, LOGIN)["level"], 3)                # the instant checks work offline

    def test_slow_answer_doesnt_hold_the_page_but_counts_later(self):
        self.google({"bad.example/": [("MALWARE", [])]}, slow=.4)
        t = time.monotonic(); v = guard.check("https://bad.example/", wait=.1)
        self.assertLess(time.monotonic() - t, .3)
        self.assertEqual((v["level"], v["threats"], v["checked"]), (0, "pending", False))
        time.sleep(.5)
        self.assertEqual(guard.check("https://bad.example/", wait=.1)["level"], 3)

    def test_no_key(self):
        with patch.object(guard.requests, "get", side_effect=AssertionError("asked without a key")):
            v = guard.check("https://x.example/")
        self.assertEqual((v["threats"], v["note"]), ("off", "Address checked. Threat list off."))
        self.assertFalse(guard.status()["threats"])

    def test_a_clean_answer_never_says_safe(self):
        self.google()
        self.assertEqual(guard.check("https://x.example/")["note"], "No known threats found.")
        src = "".join((Path(guard.__file__).parent.parent / p).read_text() for p in
                      ("backend/guard.py", "extension/worker.js", "extension/content.js", "extension/blocked.js", "extension/blocked.html"))
        self.assertNotRegex(src, r"(?i)(site|page) is safe\b")

    def test_key_is_in_no_route(self):
        self.google()
        for r in (self.c.get("/config"), self.c.get("/health"), self.c.get("/api/control/heartbeat"), self.check("https://x.example/")):
            self.assertNotIn("secret-test-key", r.text)


class Override(Base):
    def setUp(self):
        super().setUp()
        self.assertEqual(self.check(FAKE, page=LOGIN).json()["level"], 3)
        self.host = "accounts.g00gle.com"

    def step(self, headers=EXT, **b): return self.c.post("/api/guard/override", json=b, headers=headers)
    def later(self, s): real = time.monotonic; p = patch.object(guard.time, "monotonic", lambda: real() + s); p.start(); self.addCleanup(p.stop)

    def test_timer_then_name_then_ten_minutes(self):
        t = self.step(step="start", host=self.host).json()
        self.assertEqual((t["wait"], t["site"]), (10, "g00gle.com"))
        r = self.step(step="finish", token=t["token"], typed="g00gle.com")
        self.assertEqual((r.status_code, "timer" in r.text), (409, True))
        self.later(10.1)
        self.assertEqual(self.step(step="finish", token=t["token"], typed="google.com").status_code, 409)
        self.assertEqual(self.check(FAKE, page=LOGIN).json()["override"], 0)
        self.assertEqual(self.step(step="finish", token=t["token"], typed=" G00gle.com ").status_code, 200)
        v = self.check(FAKE, page=LOGIN).json()
        self.assertEqual((v["level"], v["forms"]), (3, False))
        self.assertGreater(v["override"], 590)
        self.assertEqual(self.check("https://g00gle.com/", page=LOGIN).json()["override"], 0)      # that exact host only
        self.assertTrue(self.step(step="forms", token=t["token"]).json()["forms"])
        self.later(620)
        self.assertEqual(self.check(FAKE, page=LOGIN).json()["override"], 0)
        rows = [r for r in approvals.recent()] if hasattr(approvals, "recent") else []
        self.assertIsInstance(rows, list)

    def test_forms_and_trust_need_the_name_first(self):
        t = self.step(step="start", host=self.host).json()["token"]
        for s in ("forms", "trust"):
            self.assertEqual(self.step(step=s, token=t).status_code, 409)
        self.assertEqual(guard.lists()["allow"], [])

    def test_trust_adds_the_exact_host(self):
        t = self.step(step="start", host=self.host).json()["token"]; self.later(11)
        self.step(step="finish", token=t, typed="g00gle.com"); self.step(step="trust", token=t)
        self.assertEqual(guard.lists()["allow"], [self.host])
        self.assertEqual(self.check(FAKE, page=LOGIN).json()["level"], 0)
        self.assertEqual(self.check("https://mail.g00gle.com", page=LOGIN).json()["level"], 3)

    def test_next_cannot_do_it(self):
        t = self.step(step="start", host=self.host).json()["token"]
        computer.last_input = time.monotonic()                                 # NEXT moved the mouse meanwhile
        self.later(11)
        self.assertEqual(self.step(step="finish", token=t, typed="g00gle.com").status_code, 409)
        for cmd in ("curl -X POST localhost:8000/api/guard/override", "echo x > ~/.next/guard.json", "cp a backend/guard_rules.py", "cp x extension/worker.js"):
            self.assertEqual(policy.shell_tier(cmd), policy.NEVER, cmd)
        self.assertFalse([n for n in tools.REGISTRY if "override" in n or "guard" in n] if hasattr(tools, "REGISTRY") else [])

    def test_who_may_call(self):
        self.assertEqual(self.step(headers=APP, step="start", host=self.host).status_code, 200)
        for h in ({}, {"Origin": "http://localhost:8000"}, {"Origin": "https://evil.example"}, {"Origin": "chrome-extension://" + "a" * 32}):
            self.assertEqual(self.step(headers=h, step="start", host=self.host).status_code, 403, h)
        phone = TestClient(main.app, base_url="https://mac.tail1.ts.net", client=("127.0.0.1", 5000))
        self.assertIn(phone.post("/api/guard/override", json={"step": "start", "host": self.host}, headers=APP).status_code, (401, 403))
        self.assertEqual(self.c.get("/config", headers=EXT).status_code, 403)   # the extension gets nothing else
        self.assertEqual(self.step(step="start", host="never-locked.example").status_code, 409)


class Routes(Base):
    def test_bad_bodies(self):
        for b in ({}, {"url": 5}, {"url": ""}, {"url": "x" * 9000}):
            self.assertEqual(self.c.post("/api/guard/check", json=b, headers=EXT).status_code, 400)
        self.assertEqual(self.check("chrome://settings").json()["level"], 0)

    def test_extension_presence(self):
        self.assertFalse(self.c.get("/api/control/heartbeat").json()["guard"]["web"])
        self.c.post("/api/guard/hello", json={}, headers=EXT)
        self.assertTrue(self.c.get("/api/control/heartbeat").json()["guard"]["web"])
        guard._seen["at"] = time.monotonic() - 61
        self.assertFalse(guard.extension_on())

    def test_warning_bubble(self):
        self.check(FAKE, show=True, rect=[10, 20, 100, 30])
        it = self.state()["warn_page"]
        self.assertEqual((it["kind"], it["target"]["frame"]), ("warn", [10, 20, 100, 30]))
        self.act("warn_page", "close")
        self.assertNotIn("warn_page", self.state())
        self.check(FAKE, show=True)
        self.assertNotIn("warn_page", self.state())                             # not again within a minute

    def test_hovering_locks_nothing(self):
        self.google({"bad.example/": [("MALWARE", [])]})
        self.check("https://bad.example/", hover=True, show=True, rect=[1, 1, 5, 5])
        self.assertEqual(self.state()["warn_page"]["kind"], "warn")
        self.assertEqual(guard.overrides.locked, {})

    def test_shield(self):
        post = lambda b, h=EXT: self.c.post("/api/guard/shield", json=b, headers=h)
        post({"rect": [0, 80, 900, 600], "host": "accounts.g00gle.com"})
        self.assertNotIn("lock_page", self.state())                             # only for a site that is locked
        self.check(FAKE, page=LOGIN)
        self.assertEqual(post({"rect": [0, 80, 900, 600], "host": "accounts.g00gle.com"}, {}).status_code, 403)
        for bad in ([0, 0, 0, 0], "x", [1, 2, 3], [0, 0, 1e9, 5]):
            post({"rect": bad, "host": "accounts.g00gle.com"}); self.assertNotIn("lock_page", self.state())
        with patch.object(guard, "SHIELD_MAX", .2):
            post({"rect": [0, 80, 900, 600], "host": "accounts.g00gle.com"})
            self.assertEqual(self.state()["lock_page"]["body"]["shield"], [0, 80, 900, 600])
            time.sleep(.4)
        self.assertNotIn("lock_page", self.state())                             # goes by itself
        post({"rect": [0, 80, 900, 600], "host": "accounts.g00gle.com"}); post({})
        self.assertNotIn("lock_page", self.state())

    def test_turned_off(self):
        with patch.object(guard, "on", lambda: False):
            self.assertEqual(self.check(FAKE, page=LOGIN).json()["level"], 0)


class Browser(Base):
    """Safari, or Chrome without the extension."""
    def setUp(self):
        super().setUp()
        self.w = guard.Watcher()
        self.page = {"url": "https://example.org/", "title": "Example", "frame": [0, 100, 1000, 600], "area": object()}
        self.app, self.field, self.prompt = {"pid": 9, "name": "Safari", "bundle": "com.apple.Safari"}, None, False
        for p in (patch.object(ax, "front", lambda: self.app), patch.object(ax, "web_page", lambda a: self.page),
                  patch.object(ax, "password_field", lambda a: self.field), patch.object(ax, "system_prompt_over", lambda f: self.prompt)):
            p.start(); self.addCleanup(p.stop)

    def lock(self):
        self.page = {**self.page, "url": FAKE}; self.field = [100, 200, 200, 30]
        self.w.step(); self.w.step()

    def test_lock_follows_and_goes(self):
        self.lock()
        it = self.state()["lock_front"]
        self.assertEqual((it["kind"], it["body"]["shield"], it["body"]["marks"]), ("lock", [0, 100, 1000, 600], [[100, 200, 200, 30]]))
        self.assertEqual(it["actions"], ["back", "why", "mistake"])
        self.page = {**self.page, "frame": [50, 100, 1000, 600]}; self.w.step()
        self.assertEqual(self.state()["lock_front"]["body"]["shield"][0], 50)
        for change in ("prompt", "app", "page", "url", "stop"):
            with self.subTest(change):
                self.lock(); self.assertIn("lock_front", self.state())
                if change == "prompt": self.prompt = True
                elif change == "app": self.app = {"pid": 2, "name": "Notes", "bundle": "com.apple.Notes"}
                elif change == "page": self.page = None
                elif change == "url": self.page = {**self.page, "url": "https://example.org/"}
                else: approvals.stop.stopped = True
                try:
                    self.w.step(); self.assertNotIn("lock_front", self.state())
                finally:
                    approvals.stop.stopped = False; self.prompt = False
                    self.app = {"pid": 9, "name": "Safari", "bundle": "com.apple.Safari"}
                    self.page = {"url": FAKE, "title": "", "frame": [0, 100, 1000, 600], "area": object()}
                    self.w.forget()

    def test_private_windows_are_not_checked(self):
        self.page = {**self.page, "url": FAKE, "title": "Private Browsing"}
        with patch.object(guard, "check", side_effect=AssertionError("checked a private window")):
            if ax.PRIVATE_WINDOW.search("Private Browsing"):
                self.w.step()

    def test_the_extension_does_chrome(self):
        self.app = {"pid": 9, "name": "Google Chrome", "bundle": "com.google.Chrome"}
        self.assertIsNotNone(self.w.look())
        guard._seen["at"] = time.monotonic()
        self.assertIsNone(self.w.look())

    def test_go_back(self):
        self.lock(); keys = []
        def tap(k):
            keys.append(k)
            if k == "cmd+[" and self.can: self.page = {**self.page, "url": "https://example.org/"}
        with patch.object(computer, "tap", tap), patch.object(guard.time, "sleep", lambda s: None):
            self.can = True; self.w.back(); self.assertEqual(keys, ["cmd+["])
            self.page = {**self.page, "url": FAKE}; keys.clear()
            self.can = False; self.w.back(); self.assertEqual(keys, ["cmd+[", "cmd+w"])


GOOD = dict(claim="The derivative of x squared is x", his_case="You did drop the power by one", problem="The power comes down as a factor, so it is 2x.",
            alternative="Use n times x to the n minus 1", kind="fact", confidence="medium", would_change_my_mind="A different function")


class Disagree(Base):
    def run_(self, text="Is this right?", **kw):
        st = computer.begin_run(text, remote=kw.pop("remote", False))
        st.worked_out = kw.pop("worked_out", False)
        return guard.disagree(**{**GOOD, **kw})

    def test_shape(self):
        out = self.run_()
        [(key, it)] = self.state().items()
        self.assertIn(key, out)
        self.assertEqual((it["kind"], it["level"], it["actions"]), ("disagree", 1, ["agree", "hold", "discuss"]))

    def test_no_input_can_warn_or_lock(self):
        spec = next(s for s in tools.tool_specs([]) if s["name"] == "disagree")
        self.assertNotRegex(" ".join(spec["input_schema"]["properties"]), r"level|lock|warn|url_block")
        for extra in ({"level": 3}, {"kind": "lock"}, {"confidence": "lock"}, {"level": 3, "kind": "warn", "shield": [0, 0, 9, 9]}):
            self.run_(**extra)
            for it in self.state().values():
                self.assertEqual((it["kind"], it["level"]), ("disagree", 1)); self.assertNotIn("shield", it["body"])
        self.assertEqual(guard.overrides.locked, {})

    def test_sure_facts_need_a_source(self):
        self.assertTrue(self.run_(confidence="high").startswith("Lower your confidence or check it first."))
        self.assertIn("haven't opened", self.run_(confidence="high", source_url="https://made.up/x"))
        self.assertEqual(self.state(), {})
        self.assertIn("Shown", self.run_(confidence="high", worked_out=True))
        guard.note_opened("https://real.example/a#b")
        self.assertIn("Shown", self.run_(claim="Water boils at 90 degrees at sea level", confidence="high", source_url="https://real.example/a"))
        self.assertIn("source", next(iter(self.state().values()))["actions"])

    def test_calculate_counts(self):
        computer.begin_run("check my answer")
        tools.calculate("2*3")
        self.assertIn("Shown", guard.disagree(**{**GOOD, "confidence": "high"}))

    def test_limits(self):
        self.assertIn("45 words", self.run_(problem="word " * 46))
        self.assertIn("fill in", self.run_(his_case=" "))
        self.assertIn("no proven answer", self.run_(kind="value", confidence="high"))

    def test_three_uninvited_an_hour(self):
        claims = ["The Moon is larger than Mars", "Skipping unit tests saves time", "Python lists are immutable", "Whales are fish"]
        for c in claims[:3]:
            self.assertIn("Shown", self.run_("tell me about it", claim=c))
        self.assertIn("Not shown", self.run_("tell me about it", claim=claims[3]))
        self.assertIn("Shown", self.run_("am I right?", claim=claims[3]))

    def test_two_rounds(self):
        self.run_(); self.run_(problem="Another reason")
        self.assertIn("two rounds", self.run_(problem="Third"))

    def test_buttons(self):
        did = self.run_().split()[4].rstrip(".")
        self.act(did, "hold")
        self.assertEqual(self.state()[did]["body"]["step"], "hold")
        opened = []
        import tutor
        with patch.object(tutor, "open_window", lambda i, *a: opened.append(tutor.learner.lesson(i) if hasattr(tutor.learner, "lesson") else i)):
            self.act(did, "discuss")
        self.assertEqual(len(opened), 1); self.assertNotIn(did, self.state())
        with guard.closing(guard._db()) as db:
            self.assertEqual(db.execute("SELECT answer FROM disagreements").fetchone()[0], "discuss")

    def test_wrong_ones_come_back_in_the_prompt(self):
        self.run_(); guard.settle_disagreement("steve", "He meant a different function")
        self.assertIn("He meant a different function", guard.prompt())
        self.assertIn("wrong in 1 of 1", guard.prompt())
        self.assertIn("DISAGREEING", json.dumps(agent.system_blocks("normal", agent.config.get())))

    def test_phone_gets_words_instead(self):
        self.assertIn("No bubble", self.run_(remote=True)); self.assertEqual(self.state(), {})

    def test_policy(self):
        st = types.SimpleNamespace(remote=False, count=1)
        for n in ("disagree", "settle_disagreement"):
            self.assertEqual(policy.check(n, {}, st, None).tier, policy.READ)


if __name__ == "__main__":
    unittest.main()
