"""
Where a thesis run finds and reads things. No model in this file.

  OpenAlex and arXiv find papers, Crossref confirms what a paper is and whether it was retracted, and
  read() opens the paper or page itself. Only pages that are open to everybody are read: a login page,
  a paywall or a refusal means "abstract" or "unread", never a way around it.
"""
from __future__ import annotations

import ipaddress
import os
import re
import socket
import threading
import time
import unicodedata
import xml.etree.ElementTree as ET
from urllib.parse import quote, urljoin, urlsplit

import requests

UA        = {"User-Agent": "NEXT-research/1.0"}         # says nothing about whose computer this is
MAX_BYTES = 25_000_000
MAX_CHARS = 90_000                                      # what one reading step gets to see
FULL_PAPER, FULL_PAGE = 10_000, 1_200                   # shorter than this isn't the whole text


class Unavailable(Exception):
    """A search service can't answer now."""


class Pace:
    def __init__(self, gap: float):
        self.gap, self.next, self.lock = gap, 0.0, threading.Lock()

    def wait(self):
        with self.lock:
            now = time.monotonic()
            at = max(now, self.next)
            self.next = at + self.gap
        time.sleep(at - now)


_pages = Pace(0.5)              # at most 2 a second
_arxiv = Pace(3.1)              # arXiv's rule: one request every three seconds


# ── Text and quotes ───────────────────────────────────────────────────────────

def clean(text: str) -> str:
    """Text as it is saved: one kind of character for each letter, words that a line break had split put together."""
    text = unicodedata.normalize("NFKC", text).replace("\u00ad", "").replace("\r", "\n")
    text = "".join(c for c in text if c in "\n\t" or unicodedata.category(c)[0] != "C")
    text = re.sub(r"(?<=[a-z])[-\u2010]\n(?=[a-z])", "", text)
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    return re.sub(r" *\n *(?:\n *)+", "\n\n", text).strip()


_SAME = [("'‘’`´", "['‘’`´]"), ('"“”„', '["“”„]'), ("-‐‑‒–—−", "[-‐‑‒–—−]")]


def find_quote(said: str, text: str) -> str | None:
    """The words exactly as they stand in the saved text, or None. Only spaces, quote marks and dashes may differ."""
    words = unicodedata.normalize("NFKC", said).strip().strip("\"“”").split()
    if not 5 <= len(words) <= 90:
        return None
    pattern = r"\s+".join("".join(next((c for chars, c in _SAME if ch in chars), re.escape(ch)) for ch in w) for w in words)
    m = re.search(pattern, text, re.I)
    return m.group(0) if m else None


# ── Search ────────────────────────────────────────────────────────────────────

def _get(url: str, params=None, headers=None, timeout=20) -> requests.Response:
    try:
        r = requests.get(url, params=params, headers={**UA, **(headers or {})}, timeout=timeout)
    except requests.RequestException as e:
        raise Unavailable(f"{urlsplit(url).hostname} can’t be reached ({type(e).__name__})") from None
    if r.status_code == 429:
        raise Unavailable(f"{urlsplit(url).hostname} says today’s limit is used up")
    return r


def _doi(text) -> str:
    m = re.search(r"10\.\d{4,9}/\S+", str(text or ""))
    return m.group(0).rstrip(".,;)").lower() if m else ""


def _abstract(index: dict | None) -> str:
    at = sorted((p, w) for w, places in (index or {}).items() for p in places)
    return clean(" ".join(w for _, w in at))[:4000]


def openalex(query: str, n: int = 8) -> list[dict]:
    key = os.getenv("OPENALEX_API_KEY", "")
    r = _get("https://api.openalex.org/works", {
        "search": query[:300], "per-page": n,
        "select": "id,doi,title,publication_year,type,is_retracted,authorships,best_oa_location,locations,primary_location,abstract_inverted_index"},
        {"Authorization": f"Bearer {key}"} if key else None)
    if not r.ok:
        raise Unavailable(f"OpenAlex answered with an error ({r.status_code})")
    out = []
    for w in r.json().get("results", []):
        if not w.get("title"):
            continue
        oa, main = w.get("best_oa_location") or {}, w.get("primary_location") or {}
        doi = _doi(w.get("doi"))
        out.append({"key": doi or w["id"], "title": clean(re.sub(r"<[^>]+>", "", w["title"]))[:300], "year": w.get("publication_year"), "doi": doi,
                    "authors": _names([(a.get("author") or {}).get("display_name") for a in w.get("authorships") or []]),
                    "journal": ((main.get("source") or {}).get("display_name") or "")[:120],
                    "kind": w.get("type") or "article", "retracted": bool(w.get("is_retracted")),
                    "open": _open([oa, *(x for x in w.get("locations") or [] if x.get("is_oa"))]),
                    "url": f"https://doi.org/{quote(doi, safe='/().;:_-')}" if doi else main.get("landing_page_url") or w["id"],
                    "abstract": _abstract(w.get("abstract_inverted_index"))})
    return out


def _open(places: list[dict]) -> list[str]:
    """Open copies, best first: at most five addresses to try."""
    return [u for u in dict.fromkeys(p.get(k) for p in places for k in ("pdf_url", "landing_page_url")) if u][:5]


def _names(names: list) -> str:
    names = [n for n in names if n]
    return ", ".join(names[:3]) + (" et al." if len(names) > 3 else "")


def arxiv(query: str, n: int = 8) -> list[dict]:
    words = re.findall(r"\w+", query)[:10]
    _arxiv.wait()
    r = _get("https://export.arxiv.org/api/query", {"search_query": " AND ".join(f"all:{w}" for w in words), "max_results": n, "sortBy": "relevance"}, timeout=30)
    if not r.ok:
        raise Unavailable(f"arXiv answered with an error ({r.status_code})")
    try:
        root = ET.fromstring(r.content)
    except ET.ParseError:
        raise Unavailable("arXiv’s answer can’t be read") from None
    a, out = "{http://www.w3.org/2005/Atom}", []
    for e in root.iter(a + "entry"):
        m = re.search(r"arxiv\.org/abs/([\w.\-/]+)", e.findtext(a + "id") or "")
        if not m:
            continue
        ref = re.sub(r"v\d+$", "", m[1])
        out.append({"key": "arxiv:" + ref, "title": " ".join((e.findtext(a + "title") or "").split())[:300], "doi": "",
                    "year": int((e.findtext(a + "published") or "0")[:4]) or None, "kind": "preprint", "journal": "arXiv", "retracted": False,
                    "authors": _names([x.findtext(a + "name") for x in e.iter(a + "author")]),
                    "open": [f"https://arxiv.org/pdf/{ref}"], "url": f"https://arxiv.org/abs/{ref}",
                    "abstract": clean(" ".join((e.findtext(a + "summary") or "").split()))})
    return out


def crossref(doi: str) -> dict | None:
    """What Crossref says this DOI is, or None if it doesn't know it."""
    r = _get(f"https://api.crossref.org/works/{quote(doi, safe='/')}")
    if r.status_code == 404:
        return None
    if not r.ok:
        raise Unavailable(f"Crossref answered with an error ({r.status_code})")
    m = r.json()["message"]
    year = next((p[0] for k in ("published", "issued", "published-print", "published-online") if (p := ((m.get(k) or {}).get("date-parts") or [[None]])[0]) and p[0]), None)
    notices = {str(u.get("type") or "").lower() for u in m.get("updated-by") or []}
    title = clean(re.sub(r"<[^>]+>", "", " ".join(m.get("title") or [])))
    return {"title": title[:300], "year": year, "journal": " ".join(m.get("container-title") or [])[:120],
            "authors": _names([" ".join(filter(None, (a.get("given"), a.get("family")))) for a in m.get("author") or []]),
            "retracted": bool(notices & {"retraction", "withdrawal", "removal"}) or bool(re.match(r"\W*(retracted|withdrawn)\b", title, re.I)),
            "corrected": bool(notices & {"correction", "corrigendum", "erratum", "expression_of_concern", "expression-of-concern", "partial_retraction"})}


# ── Opening a page ────────────────────────────────────────────────────────────

def _public(url: str) -> bool:
    """Only ordinary web addresses. Nothing on this Mac or its network, whatever a search result says."""
    p = urlsplit(url)
    if p.scheme not in ("http", "https") or not p.hostname or p.username or (p.port or 443) not in (80, 443):
        return False
    try:
        found = {i[4][0].split("%")[0] for i in socket.getaddrinfo(p.hostname, None)}
    except (OSError, UnicodeError):
        return False
    return bool(found) and all(ipaddress.ip_address(a).is_global for a in found)


def fetch(url: str) -> tuple[bytes, str, str] | None:
    """(body, content type, final address), or None if it isn't open to everybody."""
    for _ in range(6):
        if not _public(url):
            return None
        _pages.wait()
        try:
            with requests.get(url, headers=UA, timeout=(10, 25), stream=True, allow_redirects=False) as r:
                if r.is_redirect:
                    url = urljoin(url, r.headers["Location"])
                    continue
                if r.status_code != 200:
                    return None
                body, end = b"", time.monotonic() + 60
                for part in r.iter_content(65536):
                    body += part
                    if len(body) > MAX_BYTES or time.monotonic() > end:
                        return None
                return body, r.headers.get("Content-Type", "").split(";")[0].strip().lower(), url
        except (requests.RequestException, KeyError, ValueError):
            return None
    return None


def pdf_text(body: bytes) -> str:
    import objc
    import Quartz
    from Foundation import NSData
    with objc.autorelease_pool():
        doc = Quartz.PDFDocument.alloc().initWithData_(NSData.dataWithBytes_length_(body, len(body)))
        if doc is None or doc.isLocked():
            return ""
        return "\n\n".join(str(doc.pageAtIndex_(i).string() or "") for i in range(min(doc.pageCount(), 150)))


_BLOCK = ("p", "div", "li", "h1", "h2", "h3", "h4", "h5", "tr", "br", "section", "blockquote", "td", "figcaption")


def html_text(body: bytes) -> str:
    from lxml import etree, html
    try:
        root = html.fromstring(body, parser=html.HTMLParser(encoding=_charset(body), no_network=True, remove_comments=True))
    except (etree.ParserError, etree.XMLSyntaxError, ValueError, LookupError):
        return ""
    for el in root.xpath("//script|//style|//noscript|//svg|//nav|//header[not(ancestor::article)]|//footer|//aside|//form|//button|//template"):
        el.drop_tree()
    picks = root.xpath("//article|//main|//*[@role='main']")
    best = max(picks, key=lambda e: len(e.text_content()), default=root)
    if len(best.text_content()) < 0.4 * len(root.text_content()):
        best = root
    for el in best.iter(*_BLOCK):
        el.tail = "\n" + (el.tail or "")
        el.text = ("\n" if el.tag != "td" else " ") + (el.text or "")
    return best.text_content()


def _charset(body: bytes) -> str:
    m = re.search(rb"charset=[\"']?([\w-]+)", body[:4000], re.I)
    return m[1].decode() if m else "utf-8"


def _same_work(title: str, text: str) -> bool:
    words = {w for w in re.findall(r"\w{4,}", title.lower())}
    return not words or sum(w in text[:20000].lower() for w in words) >= 0.6 * len(words)


_CLOSED = re.compile(r"(?:purchase|buy|rent|get|gain|request) (?:full |instant |this )?(?:access|article)|access through your institution|"
                     r"log ?in (?:via|through) (?:your )?(?:institution|organi[sz]ation)|subscribe to (?:read|continue|unlock)|"
                     r"enable (?:javascript|cookies)|verify (?:that )?you are (?:a )?human|just a moment", re.I)
_PAPER  = re.compile(r"\n\s*(?:\d[\d.]*\s*)?(?:references|bibliography|literature cited|method(?:s|ology)?|results|discussion|conclusions?|introduction)\b", re.I)


def trim(text: str) -> tuple[str, bool]:
    """(what the model reads, is that all of it). The list of references is left out."""
    for m in reversed(list(re.finditer(r"\n\s*(?:\d[\d.]*\s*)?(?:references|bibliography|literature cited)\s*\n", text, re.I))):
        if m.start() > 0.4 * len(text):
            text = text[:m.start()].rstrip()
            break
    return (text, True) if len(text) <= MAX_CHARS else (text[:MAX_CHARS], False)


def read(c: dict) -> tuple[str, str, str]:
    """(level, text, address read). level: full | part | abstract | unread."""
    paper = c["kind"] != "web page"
    for url in c.get("open") or []:
        got = fetch(url)
        if not got:
            continue
        body, kind, final = got
        pdf  = body[:5] == b"%PDF-"
        text = clean(pdf_text(body) if pdf else html_text(body) if "html" in kind or body.lstrip()[:1] == b"<"
                     else body.decode("utf-8", "replace") if kind.startswith("text/") else "")
        if len(text) < (FULL_PAPER if paper else FULL_PAGE) or (not pdf and len(text) < 15_000 and _CLOSED.search(text)):
            continue
        if paper and not (_PAPER.search(text) and _same_work(c["title"], text)):
            continue
        text, whole = trim(text)
        return ("full" if whole else "part"), text, final
    if len(c.get("abstract") or "") >= 200:
        return "abstract", c["abstract"], c["url"]
    return "unread", "", c["url"]
