"""对象参考图片的归属、类别和项目关联规则。"""

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.asset_prompts import AssetPromptReference
from app.services.studio.image_upload import require_readable_image
from app.services.studio.asset_access import require_asset_image
from app.services.studio.entity_specs import entity_spec
from app.services.studio.files import require_available_file


async def validate_resource_references(db, kind, project_id, references, *, saving=False, saved_references=None, for_look=False,
                                       missing_image="参考图片不属于所选对象"):
    """校验明确图片来源；选择参考不创建资产或项目关联。"""
    subjects, costumes = set(), set()
    allowed_roles = {
        "actor": {"identity", "design", "style"},
        "character": {"identity", "design", "style", "costume", "prop"},
        "scene": {"layout", "design", "style"},
        "prop": {"prop", "design", "style"},
        "costume": {"costume", "design", "style"},
    }
    # 只有人物档案提交时传入原列表；套别、临时生成和其他资产沿用各自规则。
    person = kind in {"actor", "character"} and saved_references is not None
    remaining = [AssetPromptReference.model_validate(row) for row in saved_references] if person else []
    new_files = {}
    canonical_sources = {}
    if saving:
        sources = sorted({(item["source_kind"], item["source_id"]) for item in references if item.get("source_kind")})
        for source_kind, source_id in sources:
            source = await db.get(entity_spec(source_kind).model, source_id, with_for_update=True, populate_existing=True)
            if source is None:
                raise HTTPException(400, "参考来源对象不存在")
            canonical_sources[source_kind, source_id] = source.id
    for index, reference in sorted(enumerate(references, 1), key=lambda item: item[1]["file_id"]):
        position = f"第 {index} 张参考图" if for_look or person else ""
        if reference["role"] not in allowed_roles[kind]:
            raise HTTPException(400, position + "的用途不适用于定妆照" if for_look else "参考用途不适用于当前对象类别")
        try:
            if reference.get("source_kind"):
                file = await require_available_file(db, file_id=reference["file_id"], expected_type="image")
            else:
                file = await require_asset_image(db, project_id, reference["file_id"])
        except HTTPException as exc:
            if not for_look or exc.status_code not in (404, 410, 422):
                raise
            raise HTTPException(exc.status_code, position + "已不可用，请重新选择") from exc
        if saving:
            reference["file_id"] = file.id
            if reference.get("source_kind"):
                reference["source_id"] = canonical_sources[reference["source_kind"], reference["source_id"]]
        source_kind, source_id = reference.get("source_kind"), reference.get("source_id")
        if bool(source_kind) != bool(source_id):
            raise HTTPException(400, "参考来源类别和对象必须同时提供")
        retained = False
        if person:
            entry = AssetPromptReference.model_validate(reference)
            if entry in remaining:
                remaining.remove(entry)
                retained = True
            else:
                new_files[file.id] = file
        if not source_kind:
            if reference.get("source_image_id") is not None:
                raise HTTPException(400, "选择对象图片时必须明确来源对象")
            continue
        spec = entity_spec(source_kind)
        source = await db.get(spec.model, source_id)
        if source is None:
            raise HTTPException(400, position + "来源已不可用，请重新选择" if for_look else "参考来源对象不存在")
        if source.project_id is not None and source.project_id != project_id:
            raise HTTPException(400, "不能使用其他项目的专属参考")
        role = reference["role"]
        if kind == "character" and role in {"costume", "prop"}:
            if source_kind != role:
                raise HTTPException(400, "参考服装和道具必须选择相应类别")
            if role == "costume":
                costumes.add(source_id)
        else:
            allowed = {"actor", "character"} if kind in {"actor", "character"} else {kind}
            if source_kind not in allowed:
                raise HTTPException(400, "参考主体类别不匹配")
            subjects.add((source_kind, source_id))
        query = select(spec.image_model).where(
            getattr(spec.image_model, spec.id_field) == source_id,
            spec.image_model.file_id == reference["file_id"],
        )
        if reference.get("source_image_id") is not None:
            query = query.where(spec.image_model.id == reference["source_image_id"])
        # 保留同一用途的原选图角度，成员和文件仍须逐项核实。
        retained = retained and source_kind == "actor" and reference.get("source_image_id") is not None
        if reference.get("view_angle") is not None and not retained:
            query = query.where(spec.image_model.view_angle == reference["view_angle"])
        image = await db.scalar(query.limit(1))
        if image is None:
            raise HTTPException(400, position + "已变化，请重新选择" if position else missing_image)
    # 只有定妆照制作可组合不同演员的临时外貌参考，档案和套别保存仍限制单主体。
    if len(costumes) > 1 or (len(subjects) > 1 and not (for_look and kind == "character")):
        raise HTTPException(400, "最多选择一个参考主体和一项参考服装")
    for file in new_files.values():
        await require_readable_image(db.access.storage, file, "参考图片")


def saved_reference_matches(db, model, match, *, column=None):
    """在同一参考条目内匹配所有字段，供保护检查和位置查询共用。"""
    import json
    from sqlalchemy import exists, func, literal
    if column is None:
        column = model.references
    if db.get_bind().dialect.name == "sqlite":
        entries = func.json_each(column).table_valued("value")
        contains = exists(select(literal(1)).select_from(entries).where(*(
            func.json_extract(entries.c.value, "$." + key) == value for key, value in match.items()
        )).correlate(model))
    else:
        contains = func.json_contains(column, json.dumps(match))
    return contains


async def require_no_saved_references(db, match, *, label, within_project=None):
    """Find current owners of the exact saved reference, once per asset even for multiple roles."""
    from app.models.character_looks import CharacterLook
    from app.models.studio import Character, Project

    if match.get("source_kind") == "character" and "source_image_id" not in match:
        from app.models.studio_projects import ShootingPlan
        used = saved_reference_matches(db, ShootingPlan, {"character_id": match["source_id"]},
                                       column=ShootingPlan.design_data["_look_photos"])
        if await db.scalar(select(ShootingPlan.id).where(used).limit(1)):
            raise HTTPException(409, "定妆照仍被拍摄方案使用，请先解除引用")
    if match.get("source_kind") == "actor":
        from app.models.studio_projects import ShootingPlan
        source = {"actor_id": match["source_id"]}
        if "source_image_id" in match:
            source["image_id"] = match["source_image_id"]
        # 与选图共用演员锁，按具体成员或整档保护。无权查看方案也不能移除。
        used = saved_reference_matches(db, ShootingPlan, source, column=ShootingPlan.design_data["_actor_photos"])
        if await db.scalar(select(ShootingPlan.id).where(used).limit(1)):
            raise HTTPException(409, "档案照仍被拍摄方案使用，请先解除引用")
    owners = {}
    for kind, title in (("actor", "演员"), ("character", "角色"), ("scene", "场所"), ("prop", "道具"), ("costume", "服装"),
                        ("look", "定妆照")):
        model = CharacterLook if kind == "look" else entity_spec(kind).model
        contains = saved_reference_matches(db, model, match)
        # 定妆照跟随所属角色的项目，隐藏项目仍阻止删除，但不披露套名。
        owner = Character if model is CharacterLook else model
        query = select(Project.name, model.name, owner.project_id, model.id).select_from(model)
        if model is CharacterLook:
            query = query.join(Character, Character.id == CharacterLook.character_id)
        query = query.outerjoin(Project, Project.id == owner.project_id).where(contains).order_by(owner.project_id, model.id)
        if within_project is not None:
            query = query.where(owner.project_id == within_project)
        for project, name, project_id, owner_id in (await db.execute(query)).all():
            scope = f"项目《{project}》" if project is not None else "共享库"
            owners.setdefault(f"{scope} › {title}「{name}」", []).append((project_id, owner_id))
    if owners:
        from app.services.studio.project_access import readable_projects
        if within_project is None:
            readable = set(await readable_projects(db))
            if any(pid is not None and pid not in readable for ids in owners.values() for pid, _ in ids):
                raise HTTPException(409, "素材仍被业务使用")
        labels = [text if len(ids) == 1 else f"{text}（项目 {project_id}，对象 {owner_id}）"
                  for text, ids in owners.items() for project_id, owner_id in ids]
        raise HTTPException(409, f"{label}仍被 {len(labels)} 个对象用作长期参考：{'、'.join(labels)}。请先在对象的参考区更换或移除图片。")
