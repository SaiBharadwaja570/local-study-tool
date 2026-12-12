import re
from typing import Any, Iterator

from fastapi import APIRouter, Query

from library import Record, records
from storage import LOCK

router = APIRouter()


def text_parts(node: dict[str, Any]) -> Iterator[str]:
    if isinstance(node.get("text"), str):
        yield node["text"]
    attrs = node.get("attrs") or {}
    if node.get("type") == "image":
        for key in ("alt", "caption"):
            if attrs.get(key):
                yield str(attrs[key])
    if node.get("type") in ("blockMath", "inlineMath") and attrs.get("latex"):
        yield str(attrs["latex"])
    inline = node.get("type") in ("paragraph", "heading", "codeBlock")
    if inline:
        yield "".join(part for child in node.get("content", []) for part in text_parts(child))
    else:
        for child in node.get("content", []):
            yield from text_parts(child)


@router.get("/search")
def search(q: str = Query(max_length=160)) -> list[Record]:
    query = q.strip()
    if not query:
        return []
    pattern = re.compile(re.escape(query), re.IGNORECASE)
    with LOCK:
        folders = {item["id"]: item for item in records("folders")}
        matches = []
        for row in records("notes"):
            title = row["title"]
            body = " ".join(text_parts(row["content"]))
            title_match = pattern.search(title)
            body_match = pattern.search(body)
            if not (title_match or body_match):
                continue
            folder = row["folder"]
            path = []
            seen = set()
            while folder in folders and folder not in seen:
                seen.add(folder)
                path.append(folders[folder]["name"])
                folder = folders[folder]["parent"]
            snippet = body[:140]
            if body_match:
                start, end = max(0, body_match.start()-45), min(len(body), body_match.end()+75)
                snippet = ("…" if start else "") + body[start:end] + ("…" if end < len(body) else "")
            match = {"id": row["id"], "title": title, "folder": row["folder"],
                     "path": " / ".join(reversed(path)) or "All notes", "snippet": snippet}
            matches.append((0 if title_match else 1, title.casefold(), row["id"], match))
        return [match for _, _, _, match in sorted(matches)[:60]]

