"""Search a single project scan with bounded memory across all query groups."""
from hashlib import sha256
import json
from unicodedata import normalize

from fastapi import HTTPException

from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_search import StorySearchBatch, CandidatePage, CandidateResults, searchable


def normalized(text):
    return "".join(normalize("NFKC", text).casefold().split())


def matches(item, query, fields):
    """Return original matching facts, or None if any required predicate failed."""
    if query.kind and item.attributes["kind"] != query.kind:
        return None
    hits = {}
    missing = set(query.filters)
    named = not query.name
    keyword = not query.keyword
    for fact in item.facts:
        if fact.field not in fields or not fact.value:
            continue
        value = normalized(fact.value)
        if query.name and fact.field in ("display_name", "aliases"):
            if (fact.value == query.name if query.exact else value == normalized(query.name)):
                named = True
                hits[fact.id] = fact
        if query.keyword and normalized(query.keyword) in value:
            keyword = True
            hits[fact.id] = fact
        if fact.field in query.filters and normalized(query.filters[fact.field]) in value:
            missing.discard(fact.field)
            hits[fact.id] = fact
    return list(hits.values()) if named and keyword and not missing else None


def cursor(scope, offset):
    digest = sha256(json.dumps([scope, offset], sort_keys=True).encode()).hexdigest()
    return f"{offset}-{digest}"


async def candidates(project_id: str, batch: StorySearchBatch, rows):
    """Stream revisions once. Bind both directions to the same project and read basis."""
    fields = searchable()
    pages = [CandidatePage() for _ in batch.queries]
    offsets = [int((query.cursor or "0").split("-")[0]) for query in batch.queries]
    totals = [0] * len(pages)
    basis = sha256(project_id.encode())
    count = 0
    async for row in rows:
        count += 1
        basis.update(row["request_id"].encode())
        if count > batch.scan_limit:
            break
        item = StoryIdentity.model_validate(row)
        for index, query in enumerate(batch.queries):
            page = pages[index]
            if page.status == "more":
                continue
            hits = matches(item, query, fields)
            if hits is None:
                continue
            totals[index] += 1
            if totals[index] <= offsets[index]:
                continue
            if len(page.items) == batch.limit:
                page.status = "more"
                continue
            page.items.append(item)
            page.hits.append(hits)
            page.status = "complete"
    for query, offset, page in zip(batch.queries, offsets, pages):
        scope = [basis.hexdigest(), batch.limit, batch.scan_limit, query.model_dump(exclude={"cursor"})]
        if query.cursor and query.cursor != cursor(scope, offset):
            raise HTTPException(409, "项目、条件或资料已变化，请重新查找")
        if offset:
            page.previous_cursor = cursor(scope, offset - batch.limit)
        if page.status == "more":
            page.next_cursor = cursor(scope, offset + batch.limit)
        elif count > batch.scan_limit:
            page.status = "limited"
    return CandidateResults(project_id=project_id, fields=fields, empty=not count, pages=pages)
