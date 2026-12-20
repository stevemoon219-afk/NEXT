"""
Ambient News Pipeline
Fetches RSS feeds from tech/world sources, caches for 15 min,
and returns structured items for the NewsScroll component.
"""
import asyncio
import re
import time
from dataclasses import dataclass, asdict
from typing import Optional
import requests

CACHE_TTL = 900  # 15 minutes

RSS_FEEDS = [
    ("Hacker News",   "https://hnrss.org/frontpage"),
    ("Ars Technica",  "https://feeds.arstechnica.com/arstechnica/index"),
    ("Wired",         "https://www.wired.com/feed/rss"),
    ("BBC Tech",      "http://feeds.bbci.co.uk/news/technology/rss.xml"),
    ("The Verge",     "https://www.theverge.com/rss/index.xml"),
]

@dataclass
class NewsItem:
    title:     str
    summary:   str
    source:    str
    url:       str
    published: str = ""


_cache:      list[NewsItem] = []
_fetched_at: float = 0


def _parse_rss(xml: str, source: str) -> list[NewsItem]:
    items = []
    entries = re.findall(r"<item>(.*?)</item>", xml, re.DOTALL)[:6]
    for entry in entries:
        def tag(t: str) -> str:
            m = re.search(fr"<{t}[^>]*>\s*(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?\s*</{t}>",
                          entry, re.DOTALL)
            return re.sub(r"<[^>]+>", "", m.group(1) if m else "").strip()[:300]

        title = tag("title")
        desc  = tag("description")[:200]
        link  = tag("link")
        pub   = tag("pubDate")
        if title:
            items.append(NewsItem(title=title, summary=desc,
                                  source=source, url=link, published=pub))
    return items


async def fetch(force: bool = False) -> list[dict]:
    global _cache, _fetched_at
    if not force and _cache and (time.time() - _fetched_at) < CACHE_TTL:
        return [asdict(n) for n in _cache]

    loop   = asyncio.get_event_loop()
    items: list[NewsItem] = []

    async def _one(src: str, url: str):
        def _get():
            try:
                r = requests.get(url, timeout=8,
                                 headers={"User-Agent": "Mozilla/5.0"})
                return r.text
            except Exception:
                return ""
        xml = await loop.run_in_executor(None, _get)
        if xml:
            items.extend(_parse_rss(xml, src))

    await asyncio.gather(*[_one(s, u) for s, u in RSS_FEEDS])

    _cache      = items[:24]
    _fetched_at = time.time()
    return [asdict(n) for n in _cache]


def cached() -> list[dict]:
    return [asdict(n) for n in _cache]
