"""
Obsidian vault graph — notes as nodes, [[wikilinks]] / markdown links / shared tags as edges.
Cached for 30 s; the vault is small (hundreds of notes) so a full rescan is cheap.
"""
import re
import time
from pathlib import Path

from tools import OBSIDIAN_VAULT

_WIKI = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]")
_MDLINK = re.compile(r"\]\(([^)]+?\.md)\)")
_TAG = re.compile(r"(?<![\w/])#([A-Za-z][\w/-]*)")
_cache = {"at": 0.0, "graph": None}


def _scan() -> dict:
    notes = {}
    for md in OBSIDIAN_VAULT.rglob("*.md"):
        if ".obsidian" in md.parts or ".trash" in md.parts:
            continue
        rel = md.relative_to(OBSIDIAN_VAULT).as_posix()
        try:
            text = md.read_text(errors="replace")
        except Exception:
            text = ""
        notes[rel[:-3]] = {"path": rel, "text": text, "mtime": md.stat().st_mtime, "size": len(text)}

    by_name = {}
    for nid in notes:
        by_name.setdefault(nid.rsplit("/", 1)[-1].lower(), nid)

    def resolve(target: str):
        t = target.strip().replace("\\", "/")
        if t.endswith(".md"):
            t = t[:-3]
        if t in notes:
            return t
        return by_name.get(t.rsplit("/", 1)[-1].lower())

    nodes, links, seen = [], [], set()
    tags_of = {}
    for nid, n in notes.items():
        folder = nid.split("/")[0] if "/" in nid else ""
        tags = sorted(set(_TAG.findall(n["text"])))[:8]
        tags_of[nid] = set(tags)
        for m in _WIKI.findall(n["text"]) + _MDLINK.findall(n["text"]):
            tgt = resolve(m)
            if tgt and tgt != nid and (nid, tgt) not in seen:
                seen.add((nid, tgt)); links.append({"source": nid, "target": tgt, "kind": "link"})
        nodes.append({"id": nid, "name": nid.rsplit("/", 1)[-1], "folder": folder, "path": n["path"],
                      "size": n["size"], "mtime": n["mtime"], "tags": tags})

    # Shared-tag edges (Obsidian shows tags as nodes; we link notes that share one, capped)
    tag_index = {}
    for nid, tags in tags_of.items():
        for t in tags:
            tag_index.setdefault(t, []).append(nid)
    for t, members in tag_index.items():
        if 1 < len(members) <= 12:
            for i in range(len(members)):
                for j in range(i + 1, len(members)):
                    a, b = members[i], members[j]
                    if (a, b) not in seen and (b, a) not in seen:
                        seen.add((a, b)); links.append({"source": a, "target": b, "kind": "tag", "tag": t})

    # Folder hierarchy: each note links to its folder node, folders to their parent (client can hide these)
    folder_nodes = {}
    for n in nodes:
        parts = n["id"].split("/")[:-1]
        for i in range(len(parts)):
            fid = "folder:" + "/".join(parts[: i + 1])
            if fid not in folder_nodes:
                folder_nodes[fid] = {"id": fid, "name": parts[i], "folder": parts[0], "path": "", "size": 0, "mtime": 0, "tags": [], "kind": "folder"}
                if i > 0:
                    links.append({"source": fid, "target": "folder:" + "/".join(parts[:i]), "kind": "folder"})
        if parts:
            links.append({"source": n["id"], "target": "folder:" + "/".join(parts), "kind": "folder"})
    nodes.extend(folder_nodes.values())

    deg = {}
    for l in links:
        deg[l["source"]] = deg.get(l["source"], 0) + 1
        deg[l["target"]] = deg.get(l["target"], 0) + 1
    for n in nodes:
        n["degree"] = deg.get(n["id"], 0)
        n.setdefault("kind", "note")
    folders = sorted({n["folder"] for n in nodes})
    return {"nodes": nodes, "links": links, "folders": folders, "vault": OBSIDIAN_VAULT.name, "scanned_at": time.time()}


def graph(force: bool = False) -> dict:
    if force or _cache["graph"] is None or time.time() - _cache["at"] > 30:
        _cache["graph"], _cache["at"] = _scan(), time.time()
    return _cache["graph"]


def note(path: str) -> dict:
    rel = path.strip().lstrip("/")
    if not rel.endswith(".md"):
        rel += ".md"
    p = (OBSIDIAN_VAULT / rel).resolve()
    if not str(p).startswith(str(OBSIDIAN_VAULT.resolve())) or not p.exists():
        return {"path": rel, "content": "", "error": "not found"}
    return {"path": rel, "content": p.read_text(errors="replace")[:20000]}
