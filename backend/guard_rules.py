"""Is this web address or page dangerous? Plain code: no model, no network.

decide() turns evidence into a level: 0 quiet, 2 warn, 3 lock. Nothing here can lift an opinion
above level 1, and nothing else may set a level. docs/overlay-spec.md section 7.
"""
import base64
import hashlib
import ipaddress
import re
from urllib.parse import unquote_to_bytes, urlsplit

QUIET, DISAGREE, WARN, LOCK = range(4)

BRANDS = {                                   # name -> domains it really uses
    "google": {"google.com", "google.co.kr", "youtube.com", "goo.gl", "withgoogle.com"},
    "apple": {"apple.com", "icloud.com"},
    "microsoft": {"microsoft.com", "live.com", "office.com"},
    "naver": {"naver.com"}, "kakao": {"kakao.com", "kakaocorp.com"},
    "instagram": {"instagram.com"}, "discord": {"discord.com", "discord.gg"},
    "github": {"github.com", "github.io"}, "roblox": {"roblox.com"},
    "steam": {"steampowered.com", "steamcommunity.com"},
    "collegeboard": {"collegeboard.org"}, "anthropic": {"anthropic.com"},
    "claude": {"claude.ai", "claude.com"},
}
TWO_PART = {"co.kr", "or.kr", "go.kr", "ac.kr", "hs.kr", "ne.kr", "co.uk", "ac.uk", "co.jp", "com.au"}
SWAP = str.maketrans({"0": "o", "1": "l", "3": "e", "5": "s", "а": "a", "е": "e", "о": "o",
                      "р": "p", "с": "c", "і": "i", "ο": "o", "ı": "i", "ӏ": "l"})
HOSTED = {"github.io"}                       # strangers can publish here, under a real brand's domain
TOPICS = {"stackexchange.com", "fandom.com", "wikipedia.org"}     # apple.stackexchange.com is about Apple; one company runs it all
# Services where the first part names a customer: google.slack.com may or may not be Google's. Not a
# look-alike, but a password there gets a level 2.
TENANTS = {"slack.com", "atlassian.net", "zendesk.com", "okta.com",
           "sharepoint.com", "statuspage.io", "greenhouse.io", "myworkdayjobs.com", "tistory.com"}
SECOND = {"com", "co", "net", "org", "or", "ne", "go", "gov", "ac", "edu"}    # google.com.hk: the site is three parts
RISKY_FILE = re.compile(r"\.(dmg|pkg|mpkg|iso|app|command|terminal|scpt|exe|msi|(app|mac\w*|osx|darwin)[\w.-]*\.zip)$", re.I)


def site_of(host: str) -> str:
    p = host.split(".")
    two = ".".join(p[-2:]) in TWO_PART or (len(p) > 2 and len(p[-1]) == 2 and p[-2] in SECOND)
    return ".".join(p[-3:] if two else p[-2:])


def skeleton(s: str) -> str:
    return s.lower().translate(SWAP).replace("rn", "m").replace("vv", "w")


def one_edit(a: str, b: str) -> bool:
    """True if a and b differ by one insert, delete, replace or neighbour swap."""
    if a == b or abs(len(a) - len(b)) > 1:
        return False
    i = 0
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    return a[i + 1:] == b[i + 1:] or a[i:] == b[i + 1:] or a[i + 1:] == b[i:] \
        or (a[i:i + 2] == b[i:i + 2][::-1] and a[i + 2:] == b[i + 2:])


def host_of(url: str) -> str:
    try:
        return (urlsplit(url).hostname or "").strip(".").lower()
    except ValueError:
        return ""


def _readable(host: str) -> str:
    return ".".join(x.encode().decode("idna") if x.startswith("xn--") else x for x in host.split("."))


def lookalike(url: str) -> dict | None:
    """{"brand", "why"} if the address imitates a known name, else None."""
    host = host_of(url)
    try:
        host = _readable(host)
    except UnicodeError:
        return {"brand": "", "why": "The address is not valid international text"}
    site = site_of(host)
    if site in TOPICS | TENANTS or any(site in real for real in BRANDS.values()):
        return None
    name = site.split(".")[0]
    for brand in BRANDS:
        if name != brand and skeleton(name) == brand:
            return {"brand": brand, "why": f"{site} uses look-alike characters"}
        if len(brand) >= 6 and one_edit(skeleton(name), brand):
            return {"brand": brand, "why": f"{site} is one letter away"}
        words = re.split(r"[-.]", skeleton(host))
        if brand in words[:-1] and name != brand:
            return {"brand": brand,
                    "why": f"{brand} appears in the address, but the real site is {site}"}
    return None


def borrowed_brand(url: str) -> str:
    """The two gaps of lookalike(): a brand's name on another ending, and pages strangers host
    under a brand's domain. Alone they mean nothing; with a password field they are level 2."""
    site = site_of(host_of(url))
    if site in HOSTED or (site in TENANTS and set(re.split(r"[-.]", host_of(url))) & BRANDS.keys()):
        return site
    name = site.split(".")[0]
    return site if name in BRANDS and site not in BRANDS[name] else ""


def on_this_mac(host: str) -> bool:
    return host in ("localhost", "::1") or host.endswith(".localhost") or host.startswith("127.")


# ── The verdict ───────────────────────────────────────────────────────────────

THREATS = {
    "SOCIAL_ENGINEERING": ("Stop. This may be a fake or deceptive page.",
        "Someone may be trying to trick you into giving away passwords, phone numbers or card details."),
    "MALWARE": ("Stop. This site may harm your Mac.",
        "The page may contain code that installs something without asking you."),
    "UNWANTED_SOFTWARE": ("Stop. This site may offer harmful programs.",
        "A program from here may change your browser, show extra ads or be hard to remove."),
}
_STEAL = "Whoever runs this page could get what you type, and use it to sign in as you."


def _verdict(level, title="", evidence=(), risk="", **more) -> dict:
    return {"level": level, "title": title, "risk": risk, "scope": "", "advisory": "",
            "evidence": [{"text": t, "highlight": h} for t, h in evidence], **more}


def decide(url: str, *, listed: str = "", threat: dict | None = None, page: dict | None = None,
           download: str = "", known: bool = False) -> dict:
    """Evidence in, verdict out.

    listed    "allow" or "block": this exact host is on Steve's own list
    threat    {"type", "expression"} from Safe Browsing
    page      what the extension saw: password, card, forms_to, terminal, alert, phone, fullscreen
    download  the name of a file about to be downloaded
    known     Steve has used this site in the last 30 days
    highlight: "address", "form", "text" or "" says which part of the page shows the evidence
    """
    p, host, look = page or {}, host_of(url), lookalike(url)
    if listed == "allow":
        return _verdict(QUIET)
    if listed == "block":
        return _verdict(LOCK, "Stop. This site is on your block list.", [(f"You blocked {host} yourself.", "address")],
                        "You decided not to open this site.")
    if threat:
        title, risk = THREATS[threat["type"]]
        return _verdict(LOCK, title, [("Google Safe Browsing lists this address as possibly dangerous.", "address"),
                                      (f"The address is {host}.", "address")],
                        risk, scope=threat["expression"], advisory=threat["type"])

    form = "a password" if p.get("password") else "card details" if p.get("card") else ""
    other = str(p.get("forms_to") or "")
    if p.get("terminal"):
        return _verdict(LOCK, "Stop. This page wants you to run a hidden command.",
                        [("It tells you to paste something into Terminal.", "text"),
                         ("The command it copied is " + ("encoded, so you can’t read it." if p["terminal"] == "encoded"
                                                         else "different from what the page shows."), "text")],
                        "The command could install malware or copy your files and passwords. It may still be on "
                        "your clipboard: don’t paste it.")
    if look and form:
        brand = look["brand"].capitalize()
        ev = [(look["why"] + ".", "address"), (f"The page asks for {form}.", "form")]
        if other and site_of(other) != site_of(host):
            ev.append((f"What you type would be sent to {other}.", "form"))
        what = "login" if p.get("password") else "payment page"
        return _verdict(LOCK, f"Stop. This looks like a fake {brand} {what}." if brand
                        else f"Stop. This {what} hides its real address.", ev, _STEAL)

    if look:
        return _verdict(WARN, f"This is not {look['brand'].capitalize()}." if look["brand"] else "This address looks wrong.",
                        [(look["why"] + ".", "address")],
                        "If you meant to visit the real site, type its address yourself.")
    if form and urlsplit(url).scheme == "http" and not on_this_mac(host):
        return _verdict(WARN, f"This page asks for {form} without encryption.",
                        [("The address starts with http, not https.", "address"), (f"The page asks for {form}.", "form")],
                        "Others on the same network could read what you type.")
    if p.get("password") and (site := borrowed_brand(url)):
        return _verdict(WARN, "Check who runs this page before you sign in.",
                        [(f"Anyone can have a page on {site}." if site in HOSTED | TENANTS else
                          f"{site} uses a well-known name, but NEXT doesn’t know it as the company’s own address.", "address"),
                         ("The page asks for a password.", "form")], _STEAL)
    if p.get("alert") and (p.get("phone") or p.get("fullscreen")):
        return _verdict(WARN, "This looks like a fake system alert.",
                        [("A web page can’t scan your Mac or know that it is infected.", "text"),
                         ("It gives a phone number to call." if p.get("phone") else "It fills the whole screen.", "text")],
                        "People who call often lose money or give away control of their computer.")
    if download and RISKY_FILE.search(download) and not known:
        return _verdict(WARN, "Check this download first.",
                        [(f"{download} can install software.", ""), (f"You haven’t used {host} in the last 30 days.", "address")],
                        "An app from the wrong place can read your files. The App Store or the maker’s own site is safer.")
    return _verdict(QUIET)


# ── Safe Browsing: which hashes to ask about ──────────────────────────────────
# https://developers.google.com/safe-browsing/reference/URLs.and.Hashing

def _escape(b: bytes) -> str:
    return "".join(f"%{c:02X}" if c <= 32 or c >= 127 or c in b"#%" else chr(c) for c in b)


def _ipv4(host: str) -> str | None:
    """Any legal spelling of an IPv4 address: decimal, octal, hex, or fewer than four parts."""
    parts = host.split(".")
    if not 1 <= len(parts) <= 4:
        return None
    nums = []
    for x in parts:
        if not re.fullmatch(r"0[xX][0-9a-fA-F]*|\d+", x):
            return None
        try:
            nums.append(int(x, 16) if x[:2].lower() == "0x" and len(x) > 2 else 0 if x.lower() == "0x"
                        else int(x, 8) if len(x) > 1 and x[0] == "0" else int(x))
        except ValueError:
            return None
    if any(n > 255 for n in nums[:-1]) or nums[-1] >= 256 ** (5 - len(nums)):
        return None
    value = nums[-1] + sum(n << 8 * (3 - i) for i, n in enumerate(nums[:-1]))
    return str(ipaddress.IPv4Address(value))


def _ipv6(host: str) -> str | None:
    try:
        ip = ipaddress.IPv6Address(host.strip("[]"))
    except ValueError:
        return None
    if ip.ipv4_mapped:
        return str(ip.ipv4_mapped)
    if ip in ipaddress.IPv6Network("64:ff9b::/96"):
        return str(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF))
    return f"[{ip.compressed}]"


def canonical(url: str) -> tuple[str, str, str | None]:
    """(host, path, query) in the form Google hashes. query is None when there is no "?"."""
    raw = re.sub(r"[\t\r\n]", "", url.strip()).split("#", 1)[0]
    raw = raw if re.match(r"[A-Za-z][\w+.-]*://", raw) else "http://" + raw
    rest = raw.split("://", 1)[1]
    m = re.match(r"([^/?]*)([^?]*)(?:\?(.*))?$", rest, re.S)
    host, path, query = m[1], m[2], m[3]

    def plain(s: str) -> bytes:
        b = s.encode("utf-8", "surrogatepass")
        for _ in range(50):
            if (n := unquote_to_bytes(b)) == b:
                break
            b = n
        return b
    host = host.rsplit("@", 1)[-1]
    if not host.startswith("["):
        host = host.split(":", 1)[0]
    else:
        host = host.split("]", 1)[0] + "]"
    h = plain(host)
    try:
        text = h.decode("utf-8")
        text = text if text.isascii() else text.encode("idna").decode()
    except UnicodeError:
        text = h.decode("latin-1")
    text = re.sub(r"\.{2,}", ".", text).strip(".").lower()
    if text.startswith("["):
        text = _ipv6(text) or text
    else:
        text = _ipv4(text) or _escape(text.encode("latin-1", "replace"))
    out = []
    parts = (plain(path) or b"/").split(b"/")[1:]
    for i, seg in enumerate(parts):
        last = i == len(parts) - 1
        if seg == b"..":
            if out:
                out.pop()
        if seg in (b".", b"..", b""):
            if last:
                out.append(b"")
            continue
        out.append(seg)
    return text, "/" + _escape(b"/".join(out)), None if query is None else _escape(plain(query))


def expressions(url: str) -> list[str]:
    """Up to 30 host-suffix and path-prefix combinations, as Google describes."""
    host, path, query = canonical(url)
    hosts = [host]
    if not host.startswith("[") and _ipv4(host) is None:
        parts = host.split(".")
        hosts += [".".join(parts[-n:]) for n in range(5, 1, -1) if len(parts) > n]
    paths = [f"{path}?{query}"] if query is not None else []
    paths.append(path)
    dirs = path.split("/")[1:-1]
    paths += ["/" + "".join(d + "/" for d in dirs[:n]) for n in range(0, min(len(dirs), 3) + 1)]
    return [h + p for h in hosts for p in dict.fromkeys(paths)]


def digest(expression: str) -> bytes:
    return hashlib.sha256(expression.encode()).digest()


def prefix(expression: str) -> str:
    return base64.b64encode(digest(expression)[:4]).decode()
