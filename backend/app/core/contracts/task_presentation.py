"""Read-only task result declarations stored with admitted operations."""

from typing import Literal

from pydantic import BaseModel, Field


class TaskDisplayField(BaseModel):
    """An admitted field path and its meaning for readers."""

    field: str
    label: str
    description: str | None = None
    value_labels: dict[str, str] = Field(default_factory=dict)


class TaskDisplaySection(TaskDisplayField):
    """A renderer choice over one field or the task's ordered file outputs."""

    kind: Literal["text", "list", "media"]
    fields: list[TaskDisplayField] = Field(default_factory=list)


class TaskResultPresentation(BaseModel):
    """An ordered read-only projection of the result fields."""

    sections: list[TaskDisplaySection]


def _field(field: str, label: str, description: str | None = None, **value_labels: str) -> TaskDisplayField:
    return TaskDisplayField(field=field, label=label, description=description, value_labels=value_labels)


def _text(field: str, label: str, description: str | None = None) -> TaskDisplaySection:
    return TaskDisplaySection(kind="text", field=field, label=label, description=description)


def _list(field: str, label: str, *fields: TaskDisplayField) -> TaskDisplaySection:
    return TaskDisplaySection(kind="list", field=field, label=label, fields=list(fields))


def _asset(**asset_fields: str) -> list[TaskDisplaySection]:
    return [
        _list("suggestions", "资产建议",
              _field("field", "字段", "建议所属的资产字段", **asset_fields, supplementary_info="补充信息"),
              _field("value", "建议值", "供核对的候选内容"),
              _field("source", "来源", "区分原文内容与模型推断", explicit="原文明示", inferred="推断"),
              _field("evidence", "原文依据", "输入原文中的可核对引文")),
        _list("issues", "待确认事项"),
    ]


# The canonical descriptors for results that predate persisted declarations.
_DEFAULT_SECTIONS = {
    "script_simplify": [
        _text("simplified_script_text", "精简正文", "按本次原文生成的精简稿"),
        _text("simplification_summary", "精简摘要", "本次精简的调整原则"),
    ],
    "script_optimize": [
        _text("optimized_script_text", "修复稿", "按本次明确选择的问题生成的完整修复稿"),
        _text("change_summary", "改动摘要", "本次修复涉及的变更"),
    ],
    "script_consistency": [
        _text("summary", "检查摘要"),
        _list("issues", "原文问题", _field("description", "问题"), _field("excerpt", "原文摘录"),
              _field("suggestion", "处理建议")),
    ],
    "script_character_portrait": _asset(age_appearance="外观年龄", gender="性别设定", build="体型",
                                       facial_features="五官特征", skin_tone="肤色", hair="发型发色"),
    "script_scene_info": _asset(scene_type="场所类型", spatial_layout="空间布局",
                                environment_features="环境特征", materials="主要材质", color_palette="色彩"),
    "script_prop_info": _asset(prop_type="道具类型", shape="外形结构", size_description="尺寸或相对尺度",
                               materials="材质", colors="颜色"),
    "script_costume_info": _asset(costume_type="服装类型", structure="款式层次", materials="材质",
                                  colors="颜色", patterns_accessories="纹样与附属配饰"),
    "directing_divide": [_list("scenes", "划场建议", _field("title", "场次名称"),
                               _field("excerpt", "原文摘录"), _field("purpose", "场次作用"))],
    "directing_shooting_check": [_list("issues", "检查问题", _field("problem", "问题"),
                                      _field("suggestion", "处理建议"))],
    "directing_object_extract": [_list("objects", "场次对象候选", _field("name", "名称"),
                                       _field("kind", "类型", character="角色", scene="场景", prop="道具"),
                                       _field("description", "描述"), _field("excerpt", "原文依据"))],
    "directing_storyboard_check": [_list("review.issues", "分镜连续性问题",
                                        _field("kind", "类型", conflict="冲突", insufficient_basis="依据不足", suggestion="普通建议"),
                                        _field("requirements", "问题"), _field("suggestion", "处理建议"))],
    "text_chat": [_text("text", "正文", "本次任务生成的完整正文")],
    "image_generation": [TaskDisplaySection(kind="media", field="outputs", label="图片")],
    "video_generation": [TaskDisplaySection(kind="media", field="outputs", label="视频")],
}


def default_task_presentation(kind: str) -> TaskResultPresentation | None:
    """Resolve the known presentation for an operation or a pre-protocol task."""
    sections = _DEFAULT_SECTIONS.get(kind)
    return TaskResultPresentation(sections=sections) if sections else None
