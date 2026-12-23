"""Read the latest decision for each relation, regardless of traversal direction."""
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.story_relations import Endpoint, assess, relations
from app.models import StoryDecision
from app.models.story_evidence import StoryPending
from app.models import StoryRelationDecision as Decision
from app.schemas.studio.story_relations import DirectQuery, RelationWrite, StoryRelation
from app.services.studio.relation_query import matching
from app.services.studio.story_reviews import protect_relation


async def _endpoint(db: AsyncSession, project: str, identity: UUID):
    key = str(identity)
    data = await db.scalar(select(StoryDecision.receipt).where(
        StoryDecision.project_id == project, StoryDecision.identity_id == key,
    ).order_by(StoryDecision.revision.desc()).limit(1).with_for_update())
    if not data or data.get("merged_into") or data.get("removed"):
        raise HTTPException(404, "找不到本项目的关系端点")
    return Endpoint(key, data["attributes"].get("kind"), project, key)


# A bare conventional term is not an independent project setting, even if
# the optional original term was left empty. Free prose requires author confirmation.
_ELDER = {"哥哥", "姐姐", "older brother", "older sister"}
_TERMS = _ELDER | {"弟弟", "妹妹", "爸爸", "妈妈", "叔叔", "阿姨", "父亲", "母亲", "哥哥姐姐",
                   "爷爷", "奶奶", "外公", "外婆", "brother", "sister", "father", "mother", "uncle", "aunt"}


async def _validate(db: AsyncSession, project: str, change: RelationWrite):
    category = relations()[change.semantic].category
    if change.reusable is False or (category in {"ownership", "spatial", "composition", "other"}
                                    and not change.reusable):
        raise HTTPException(422, "请核实长期或跨章联系，临时动作和摄影构图请留在章节")
    if category == "other" and (change.name or "").casefold() in {
            "", "未知", "不明", "待定", "其他", "所属", "影响", "unknown", "other"}:
        raise HTTPException(422, "请填写具体特殊联系，未知联系请留待核对")
    if not change.confirmed_setting:
        raise HTTPException(422, "请确认关系设定")
    if change.start_year is not None and change.end_year is not None and change.start_year > change.end_year:
        raise HTTPException(422, "剧情结束年份早于开始年份")
    if category == "kinship" and (change.evidence == change.term
            or change.evidence.casefold().strip("。.!！") in _TERMS):
        raise HTTPException(422, "请独立确认亲属关系，不能只凭称呼建立关系")
    if change.source_id == change.target_id:
        raise HTTPException(422, "关系两端必须是不同身份")
    if (change.term or "").casefold() in _ELDER and change.semantic != "older_sibling":
        raise HTTPException(422, "年长手足称呼与关系含义不符，请核对")
    source = await _endpoint(db, project, change.source_id)
    target = await _endpoint(db, project, change.target_id)
    fields = {"term", "kinship_type", "position", "share", "name", "source_role", "target_role", "role"}
    if category == "other":
        fields.update({"condition", "evidence"})
    qualifiers = change.model_dump(include=fields, exclude_none=True)
    try:
        assessment = assess(change.semantic, source, target, category=category, qualifiers=qualifiers,
                            reusable=True, evidenced=True, approved=True)
    except ValueError as exc:
        if category == "other":
            raise HTTPException(422, "请核对特殊联系名称、双方作用、方向、叙事条件和出处") from exc
        if category in {"ownership", "spatial", "composition"}:
            raise HTTPException(422, "请核对关系限定，只有拥有关系可填写份额") from exc
        raise HTTPException(422, "请核对关系限定，职务仅用于任职，其他明确亲属需填写亲属细节") from exc
    if assessment.scope != "project":
        raise HTTPException(422, "该关系不适用于项目")


async def _equivalent(db, project, values, editing):
    """Compare current assertions for this pair under the project write lock."""
    query = matching(project, DirectQuery(identity=values["source_id"], peer=values["target_id"]))
    fields = set(values) - {"request_id", "evidence", "confirmed_setting"}
    for row in await db.scalars(query):
        item = StoryRelation.model_validate(row)
        if all(getattr(item, key) == values[key] for key in fields):
            if item.id == editing:
                raise HTTPException(409, "关系内容未变化，请在原事实下补充独立依据")
            if editing:
                raise HTTPException(409, "修改后与已有关系重复，请核对关系编号")
            return item
        if item.id == editing:
            continue
        scope_fields = ("scope", "condition", "start_year", "end_year")
        if (values["semantic"] == "unspecified_kin" and item.category == "kinship"
                and item.semantic != "unspecified_kin"
                and all(getattr(item, key) == values[key] for key in scope_fields)):
            raise HTTPException(409, "已有更具体的亲属关系，请核对原有依据")
    return None


async def write_relation(db: AsyncSession, project: str, change: RelationWrite) -> StoryRelation:
    """Serialize replay and revisions under the caller's project lock."""
    definition = relations()[change.semantic]
    values = change.model_dump(exclude={"expected_revision", "relation_id"})
    if definition.symmetric and str(change.source_id) > str(change.target_id):
        values["source_id"], values["target_id"] = change.target_id, change.source_id
    prior = await db.scalar(select(Decision.receipt).where(
        Decision.project_id == project, Decision.request_id == str(change.request_id),
    ).with_for_update())
    if prior:
        original = StoryRelation.model_validate(prior)
        appended = original.evidence_start is not None
        if (original.model_dump(include=set(values)) != values
                or (0 if appended else original.revision - 1) != change.expected_revision
                or change.relation_id != (original.id if original.revision > 1 and not appended else None)):
            raise HTTPException(409, "请求标识已用于其他关系设定")
        return original
    await _validate(db, project, change)
    await protect_relation(db, project, change)
    revision = 0
    if change.relation_id:
        latest = await db.scalar(select(Decision.receipt).where(
            Decision.project_id == project, Decision.relation_id == str(change.relation_id),
        ).order_by(Decision.revision.desc()).limit(1).with_for_update())
        if not latest or not latest["confirmed_setting"]:
            raise HTTPException(404, "关系不存在")
        revision = latest["revision"]
    if revision != change.expected_revision:
        raise HTTPException(409, "关系已变化，请重新核对")
    existing = await _equivalent(db, project, values, change.relation_id)
    if existing:
        revision = existing.revision
    receipt = StoryRelation(
        **values, project_id=project, id=existing.id if existing else change.relation_id or uuid4(),
        category=definition.category, symmetric=definition.symmetric, revision=revision + 1,
        evidence_start=(existing.evidence_start or revision) if existing else None,
    )
    if change.relation_id:
        # An explicit new assertion replaces the old fact IDs, never their source history.
        await db.execute(delete(StoryPending).where(
            StoryPending.project_id == project, StoryPending.kind == "relation",
            StoryPending.subject_id == str(change.relation_id),
        ))
    db.add(Decision(project_id=project, request_id=str(receipt.request_id), relation_id=str(receipt.id),
                    source_id=str(receipt.source_id), target_id=str(receipt.target_id),
                    revision=receipt.revision, receipt=receipt.model_dump(mode="json")))
    await db.flush()
    return receipt


def migrate_relation(graph, before: StoryRelation, after: StoryRelation):
    """Append a checked endpoint reassignment without inventing a new source decision.

    The caller holds the project lock and has checked duplicate and review constraints.
    A redundant edge may be retired in the same transaction as its evidence transfer.
    """
    if before.project_id != graph.project_id or after.id != before.id or after.source_id == after.target_id:
        raise HTTPException(409, "请核对迁移的关系及端点")
    source, target = after.source_id, after.target_id
    if before.symmetric and source > target:
        source, target = target, source
    edge = before.model_copy(update={
        "source_id": source, "target_id": target, "confirmed_setting": after.confirmed_setting,
        "request_id": uuid4(), "revision": before.revision + 1,
        "evidence_start": before.evidence_start or before.revision, "migrated": True, "restored_from": None,
    })
    graph.db.add(Decision(project_id=graph.project_id, relation_id=str(edge.id), request_id=str(edge.request_id),
                          source_id=str(source), target_id=str(target), revision=edge.revision,
                          receipt=edge.model_dump(mode="json")))
    return edge


async def check_restoration(graph, edge):
    """Check endpoints, competing assertions and exclusion guards before reinstating a relation."""
    values = edge.model_dump(include=set(RelationWrite.model_fields))
    change = RelationWrite(**values, relation_id=edge.id, expected_revision=edge.revision)
    await _validate(graph.db, graph.project_id, change)
    await protect_relation(graph.db, graph.project_id, change)
    await _equivalent(graph.db, graph.project_id, values, edge.id)
