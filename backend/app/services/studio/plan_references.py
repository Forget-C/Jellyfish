"""以方案当前场次和制作对象为准，文件归属登记不随方案编辑改变。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.models.studio import Chapter, FileUsage
from app.models.studio_projects import ShootingPlan
from app.schemas.studio.files import FilePlanLocation
from app.services.studio.asset_access import require_candidate_reference
from app.services.studio.image_upload import require_readable_image
from app.services.studio.project_access import allows_chapter, require_project
from app.services.studio.resource_references import saved_reference_matches


async def require_plan_image(db, chapter: Chapter, file_id: str) -> None:
    """与删除共用原件锁。即使能下载，也只允许直接选用本项目目录中的图片。"""
    project_id = chapter.project_id
    try:
        image = await require_candidate_reference(db, project_id, file_id)
        owner = await db.scalar(select(FileUsage.project_id).where(
            FileUsage.file_id == file_id, FileUsage.project_id == project_id,
        ).limit(1).with_for_update())
        await require_project(db, project_id, "read")
        if owner != project_id or not await allows_chapter(db, chapter, "update") or not await allows_chapter(db, chapter, "read"):
            raise HTTPException(409)
        await require_readable_image(db.access.storage, image, "设计参考图")
    except HTTPException as error:
        raise HTTPException(409, "无法核实本项目参考图，未保存本次用途。请重新选择或仅保留文字。") from error


async def plan_references(db, ids: set[str], project_id: str | None = None) -> list[FilePlanLocation]:
    """返回租户内所有匹配位置。删除按实际范围保护，展示方另行过滤无权查看的项目。"""
    query = select(Chapter.project_id, Chapter.id, Chapter.title, ShootingPlan.id,
                   ShootingPlan.name, ShootingPlan.object_designs).select_from(ShootingPlan).join(
        Chapter, Chapter.id == ShootingPlan.chapter_id,
    ).where(ShootingPlan.object_designs.is_not(None))
    if project_id is not None:
        query = query.where(Chapter.project_id == project_id)
    if len(ids) == 1:
        query = query.where(saved_reference_matches(
            db, ShootingPlan, {"reference_file_id": next(iter(ids))}, column=ShootingPlan.object_designs,
        ))
    result = []
    for project, chapter, title, plan, name, designs in await db.execute(query):
        for row in designs or []:
            if row.get("reference_file_id") in ids:
                result.append(FilePlanLocation(
                    file_id=row["reference_file_id"], project_id=project, chapter_id=chapter, chapter_title=title,
                    plan_id=plan, plan_name=name, scene_id=row["scene_id"], object_id=row["object_id"],
                    purpose=row.get("reference_note", ""),
                ))
    # 只认当前镜头。拆合的历史快照及未采用的提案均不登记。
    shots = select(Chapter.project_id, Chapter.id, Chapter.title, ShootingPlan.id, ShootingPlan.name,
                   ShootingPlan.structured_script, ShootingPlan.design_data).select_from(ShootingPlan).join(
        Chapter, Chapter.id == ShootingPlan.chapter_id,
    ).where(ShootingPlan.design_data["_shots"].as_string().is_not(None))
    if project_id is not None:
        shots = shots.where(Chapter.project_id == project_id)
    for project, chapter, title, plan, name, script, saved in await db.execute(shots):
        rows = saved.get("_shots") or []
        scenes = {p["id"]: scene["id"] for scene in script["scenes"] for p in scene.get("participants", [])}
        for shot, participant, span_id, ref in player_images(rows or []):
            if ref["file_id"] in ids:
                result.append(FilePlanLocation(
                    file_id=ref["file_id"], project_id=project, chapter_id=chapter, chapter_title=title,
                    plan_id=plan, plan_name=name, scene_id=scenes[participant], object_id=ref["object_id"],
                    shot_id=shot["id"], participant_id=participant, span_id=span_id, purpose=ref["purpose"],
                ))
        items = {item["id"]: scene["id"] for scene in script["scenes"] for item in scene["items"]}
        for shot, position, file_id, purpose in position_images(rows, saved):
            if file_id in ids:
                result.append(FilePlanLocation(
                    file_id=file_id, project_id=project, chapter_id=chapter, chapter_title=title,
                    plan_id=plan, plan_name=name, scene_id=items[shot["item_ids"][0]], object_id="",
                    shot_id=shot["id"], position_id=position, purpose=purpose,
                ))
        for shot, position, ref, purpose in member_inputs(rows, saved):
            if ref["file_id"] in ids:
                result.append(FilePlanLocation(
                    file_id=ref["file_id"], project_id=project, chapter_id=chapter, chapter_title=title,
                    plan_id=plan, plan_name=name, scene_id=items[shot["item_ids"][0]], object_id=ref["object_id"],
                    shot_id=shot["id"], position_id=position, participant_id=ref["participant_id"],
                    span_id=ref.get("span_id"), purpose=purpose,
                ))
    return result


def member_inputs(shots, saved):
    """按保存时的原件和成员核对正文，不随之后的镜头换图漂移。"""
    current = {shot["id"]: shot for shot in shots}
    for prompt in saved.get("_position_prompts", []):
        if prompt["shot_id"] in current:
            for ref in prompt.get("references", []):
                yield current[prompt["shot_id"]], prompt["position_id"], ref, "正文：" + ref["purpose"]


def position_images(shots, saved):
    """仅保护现有镜头的正式制作位置，不把待补位置登记为原件。"""
    current = {shot["id"]: shot for shot in shots}
    for row in saved.get("_still_positions", []):
        if row["shot_id"] in current and row.get("file_id"):
            position = row["position"]
            yield current[row["shot_id"]], position["position_id"], row["file_id"], position["purpose"]


def player_images(shots):
    """按实际参与位置列出固定原件。明确不用及待核对都不占用文件。"""
    for shot in shots:
        for player in (shot.get("staging") or {}).get("players", []):
            ref = player.get("reference")
            if isinstance(ref, dict):
                yield shot, player["participant_id"], None, ref
            for span in player.get("spans", []):
                ref = span.get("reference")
                if isinstance(ref, dict):
                    yield shot, player["participant_id"], span["id"], ref


async def visible_plan_references(db, ids: set[str], projects) -> tuple[list[FilePlanLocation], set[str]]:
    """文件可见不代表可查看章节资料。隐藏位置仍然阻止闲置判定。"""
    visible, blocked, readable = [], set(), {}
    for row in await plan_references(db, ids):
        if row.chapter_id not in readable:
            chapter = await db.get(Chapter, row.chapter_id)
            readable[row.chapter_id] = (row.project_id in projects and chapter is not None
                                        and await allows_chapter(db, chapter, "read"))
        if readable[row.chapter_id]:
            visible.append(row)
        else:
            blocked.add(row.file_id)
    return visible, blocked
