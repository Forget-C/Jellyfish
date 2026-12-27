"""不落库的对象草稿生成预览。"""

import json
from hashlib import sha256
from types import SimpleNamespace
from uuid import uuid4

from fastapi import HTTPException

from app.core.contracts.asset_prompts import AssetPromptReference
from app.core.contracts.media import ImageMediaInput, MediaReference
from app.core.contracts.generation import ImageGenerationOperationInput
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.integrations.image_capabilities import resolve_image_mode
from app.core.integrations.model_capabilities import describe_operation
from app.core.integrations.media_validation import validate_media_parameters
from app.models.llm import ModelCategoryKey, Provider
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.task_execution import freeze_generation_config
from app.services.studio.image_tasks import resolve_image_model
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.services.studio.character_looks import require_look_file
from app.services.studio.asset_access import require_asset_scope
from app.services.generation.prompts.types import PromptRendererName, RenderedPromptSnapshot
from app.services.studio.entity_specs import entity_spec
from app.services.studio.resource_references import validate_resource_references
from app.services.studio.generation.asset_image.build_base import _build_asset_prompt, _resolve_edit_options, prompt_description, resolve_source_options
from app.services.studio.generation.asset_image.prompt_rules import resolve_prompt_references


async def validate_preview_model(db, model_id: str, media: ImageMediaInput, prompt: str, *, look_angle=None, references=()) -> dict:
    """沿用提交时的模型和适配器参数校验，不请求提供方。"""
    try:
        model = await resolve_image_model(db, model_id)
        provider = await db.get(Provider, model.provider_id)
        if provider is None:
            raise HTTPException(422, "请选择可用的图片模型")
        config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.image)
        frozen = freeze_generation_config(model, provider, config)
    except HTTPException as exc:
        if exc.status_code in {401, 403}:
            raise
        raise HTTPException(422, "请选择可用的图片模型") from exc
    try:
        count = len(media.references)
        profile = ModelCapabilityProfile.model_validate(frozen.capability_profile or {})
        modes = describe_operation(frozen.provider_key, frozen.model_name, profile, "image_generation").image_modes
        rule = modes.get(resolve_image_mode(frozen.provider_key, count))
        if rule and rule.supported is False:
            purpose = "参考图生成" if count else "纯文字生成"
            raise HTTPException(422, f"所选模型不支持{purpose}，请更换图片模型")
        if rule and rule.max_reference_images is not None and count > rule.max_reference_images:
            raise HTTPException(422, f"所选模型最多支持 {rule.max_reference_images} 张参考图，当前 {count} 张")
        if rule and look_angle is not None:
            if rule.look_angles is not None and look_angle not in rule.look_angles:
                raise HTTPException(422, "所选模型不支持当前定妆照视角，请调整视角或更换图片模型")
            if rule.look_reference_roles is not None:
                labels = {"identity": "身份", "costume": "服装", "prop": "道具", "style": "风格", "design": "设计"}
                for index, ref in enumerate(references, 1):
                    if ref.role not in rule.look_reference_roles:
                        raise HTTPException(422, f"所选模型不支持第 {index} 张图的{labels.get(ref.role, ref.role)}参考用途")
        validate_media_parameters(frozen, ImageGenerationOperationInput(), media, prompt, image_purpose="asset_image")
    except ValueError as exc:
        raise HTTPException(422, "所选模型不支持本次输入，请调整参考图片或更换图片模型") from exc
    return frozen.model_dump(mode="json")


def look_description(description, look):
    """让套别及其保存的制作要求进入同一份角色设定。"""
    fields = (("定妆照", look.name), ("造型说明", look.description), ("妆发", look.hair_makeup),
              ("服装", look.costume), ("道具与配饰", look.props), ("其他要求", look.requirements))
    return "\n".join([description, *(f"{label}：{value}" for label, value in fields if value)]).strip()


async def _bind_edit_source(db, look, image_id, angle, options):
    """仅允许所选成员的文件作为依据，预览和提交均不得回退到默认图片。"""
    image = await db.get(CharacterLookImage, image_id) if image_id else None
    if not image or image.id != image_id or image.look_id != look.id or image.view_angle != angle:
        raise HTTPException(422, "原图已不可用或不属于当前套别与视角，请重新选择")
    source = [AssetPromptReference(file_id=image.file_id, role="design")]
    if options.references is not None and options.references != source:
        raise HTTPException(422, "局部修改只能使用选中的原图")
    await require_look_file(db, image.file_id)
    options.references = source


async def render_draft_preview(db, *, entity_type, resource, view_angle, options, image_id=None,
                               look_id=None, look_image_id=None, model_id=None, look_decision):
    """复用正式生成的模板及参考校验，仅使用内存中的对象与视角。"""
    spec = entity_spec(entity_type)
    values = spec.create_model.model_validate(resource).model_dump(exclude={"chapter_id", "adopt_reference"})
    asset = spec.model(**values)
    saved = await db.get(spec.model, asset.id)
    await require_asset_scope(db, saved.project_id if saved is not None else asset.project_id, "read")
    # 内存草稿不会触发入库默认值。已有演员的来源只认保存记录，避免误锁普通草稿。
    if entity_type == "actor":
        asset.origin = saved.origin if saved is not None else "created"
    if saved is not None:
        if saved.id != asset.id or ("project_id" in resource and saved.project_id != asset.project_id):
            raise HTTPException(400, "预览对象与项目不匹配")
        # 草稿覆盖事实，模板依据仍与正式提交保持一致。
        if not saved.details_editable and saved.origin != "created":
            # 名称可在草稿中编辑；其余事实来自保存值，且预览不得修改 ORM 对象。
            asset = SimpleNamespace(id=saved.id, name=values["name"], description=saved.description,
                origin=saved.origin, project_id=saved.project_id, references=saved.references,
                source_character_id=getattr(saved, "source_character_id", None), details_editable=getattr(saved, "details_editable", False),
                style=saved.style, visual_style=saved.visual_style, tags=getattr(saved, "tags", None),
                prompt_template_id=getattr(saved, "prompt_template_id", None))
        elif saved.origin != "created":
            # 已开放的图片来源可以缺少风格，草稿未提交风格时沿用真实档案。
            if "style" not in resource:
                asset.style = saved.style
            if "visual_style" not in resource:
                asset.visual_style = saved.visual_style
        asset.details_editable = saved.details_editable
        asset.prompt_template_id = getattr(saved, "prompt_template_id", None)
        asset.project_id = saved.project_id
    description = prompt_description(entity_type, asset)
    if look_image_id is not None and (not look_id or options.mode != "edit"):
        raise HTTPException(422, "请选择待修改图片所属的定妆照")
    if look_id is not None:
        if entity_type != "character" or saved is None or image_id is not None:
            raise HTTPException(422, "请选择已保存角色的定妆照")
        look = await db.get(CharacterLook, look_id)
        if look is None or look.id != look_id or look.character_id != saved.id:
            raise HTTPException(404, "当前角色下找不到该定妆照，请重新选择")
        if options.mode != "edit" and view_angle not in {"FRONT", "LEFT", "TOP", "BACK"}:
            raise HTTPException(422, "当前视角不支持新生成，请选择正面、侧面、俯视或背面")
        description = look_description(description, look)
        if options.mode == "edit":
            await _bind_edit_source(db, look, look_image_id, view_angle, options)
        elif options.references is None:
            # 长期参考只供选择，未明确选择时不随本次请求外发。
            options.references = []
    image = SimpleNamespace(view_angle=view_angle, prompt_overrides={}, file_id=None)
    if image_id is not None:
        image = await db.get(spec.image_model, image_id)
        if image is None or getattr(image, spec.id_field) != asset.id or image.view_angle != view_angle:
            raise HTTPException(400, "预览图片不属于当前对象和角度")
    options = await resolve_source_options(db, entity_type, asset, _resolve_edit_options(options, image))
    references = options.references
    if references is None:
        references = [AssetPromptReference.model_validate(value) for value in values.get("references", [])]
    await validate_resource_references(db, entity_type, asset.project_id,
        [reference.model_dump(exclude_none=True) for reference in references], for_look=look_id is not None)
    files, instruction = await resolve_prompt_references(db, references, for_look=look_id is not None)
    prompt, template_id, version, variables = await _build_asset_prompt(db,
        relation_type=f"{entity_type}_image", name=asset.name, description=description,
        tags=getattr(asset, "tags", None), visual_style=options.visual_style or asset.visual_style, style=options.style or asset.style,
        image_row=image,
        template_id=getattr(asset, "prompt_template_id", None),
        reference_instruction=instruction, options=options)
    media = ImageMediaInput(references=[
        MediaReference(file_id=file_id, media_kind="image", ordinal=i) for i, file_id in enumerate(files)
    ])
    config = None
    if model_id is not None:
        config = await validate_preview_model(db, model_id, media, prompt,
                                              look_angle=view_angle if look_id else None, references=references)
    render_id = str(uuid4())
    if look_id:
        # 预览不落库。提交重新解析相同输入，只公开摘要，不传递私有模型配置。
        decision = ["actual_actor_id" in look_decision.model_fields_set, look_decision.actual_actor_id,
                    look_decision.in_place_trial, [source.model_dump() for source in look_decision.supplement_sources]]
        basis = [asset.id, look_id, look_image_id, decision, view_angle, options.model_dump(mode="json"),
                 prompt, template_id, version, media.model_dump(mode="json"), config]
        render_id = sha256(json.dumps(basis, sort_keys=True).encode()).hexdigest()
    return RenderedPromptSnapshot(render_id=render_id, renderer=PromptRendererName.asset_image,
        execution_prompt=prompt, variables_snapshot=variables, template_id=template_id, template_version=version,
        recommended_media=media)
