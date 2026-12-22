"""Shared chapter and project story definitions, independent of persistence."""

from dataclasses import dataclass
from math import isfinite


_KIND_NAMES = {
    "person": ("人物", "Person"),
    "group": ("群体或组织", "Group or organization"),
    "creature": ("生物", "Creature"),
    "place": ("场所", "Place"),
    "object": ("物件", "Object"),
    "other": ("其他独立存在", "Other independent entity"),
}


def kinds(language="zh"):
    """Return stable codes with localized names."""
    return {code: names[language.startswith("en")] for code, names in _KIND_NAMES.items()}


@dataclass(frozen=True)
class Attribute:
    """Scope is common when kinds is empty. Evidence attaches to individual facts."""

    label: str
    kinds: tuple[str, ...] = ()
    multiple: bool = False
    required: bool = False
    searchable: bool = True
    value_type: str = "text"
    options: tuple[str, ...] = ()
    units: tuple[str, ...] = ()

    def accepts(self, value):
        """Check one atomic value without coercion or field registration."""
        if self.value_type == "boolean":
            return isinstance(value, bool)
        if self.value_type == "quantity":
            if not isinstance(value, dict) or value.keys() != {"unit", "value"}:
                return False
            number = value["value"]
            return value["unit"] in self.units and (
                (isinstance(number, int) and not isinstance(number, bool))
                or isinstance(number, float)
                and isfinite(number)
            )
        if self.value_type == "option":
            return isinstance(value, str) and value in self.options
        return (
            self.value_type == "text"
            and isinstance(value, str)
            and bool(value.strip())
            and len(value) <= 255
        )

    @property
    def evidence(self):
        """Each list item can be sourced independently."""
        return "per_item" if self.multiple else "per_value"


def _definitions(language):
    def field(zh, en, *scope, **rules):
        return Attribute(en if language.startswith("en") else zh, scope, **rules)

    return {
        "kind": field(
            "主类型", "Kind", required=True, value_type="option", options=tuple(_KIND_NAMES)
        ),
        "display_name": field("显示名称", "Display name", required=True),
        "identification": field("辨识说明", "Identification"),
        "summary": field("简要设定", "Summary"),
        "aliases": field("称谓", "Aliases", multiple=True),
        "experiences": field("经历", "Experiences", multiple=True),
        "identifying_traits": field("辨识特征", "Identifying traits", multiple=True),
        "origin": field("出身", "Origin", "person"),
        "species": field("物种", "Species", "person", "creature"),
        "occupations": field("职业", "Occupations", "person", multiple=True),
        "personality_traits": field("性格特征", "Personality traits", "person", multiple=True),
        "abilities": field("稳定能力", "Stable abilities", "person", "creature", multiple=True),
        "group_nature": field("群体性质", "Group nature", "group"),
        "functions": field("职能", "Functions", "group", multiple=True),
        "collective_traits": field("集体特征", "Collective traits", "group", multiple=True),
        "physiological_traits": field(
            "稳定生理特征", "Stable physiological traits", "creature", multiple=True
        ),
        "place_category": field("场所类别", "Place category", "place"),
        "environment_traits": field(
            "固定环境特征", "Fixed environmental traits", "place", multiple=True
        ),
        "model": field("型号", "Model", "object"),
        "materials": field("材质", "Materials", "object", multiple=True),
        "uses": field("用途", "Uses", "place", "object", multiple=True),
        "markings": field("独特标记", "Distinctive markings", "object", multiple=True),
        "category": field("具体类别描述", "Specific category", "other", required=True),
        "existence_mode": field("存在方式", "Mode of existence", "other"),
        "properties": field("特有性质", "Distinctive properties", "other", multiple=True),
    }


def attributes(kind, language="zh"):
    """Return applicable declarations. Explicit None selects common fields."""
    if kind is not None and kind not in _KIND_NAMES:
        raise ValueError("Unknown kind")
    return {
        key: field
        for key, field in _definitions(language).items()
        if not field.kinds or kind in field.kinds
    }


@dataclass
class Validation:
    """Valid values and path-specific issues. Source data remains untouched."""

    values: dict
    errors: dict[str, str]


def validate(data):
    """Validate story attribute values independently of identity and evidence storage."""
    kind = data.get("kind")
    definitions = _definitions("zh")
    errors = {}
    values = {}
    if kind is not None and not definitions["kind"].accepts(kind):
        errors["kind"] = "invalid"
        kind = None
    fields = attributes(kind)
    for key, field in fields.items():
        if field.required and key not in data:
            errors[key] = "required"
    for key, value in data.items():
        if key not in fields:
            errors[key] = "inapplicable" if key in definitions else "unknown"
        elif key == "kind" and value is None:
            values[key] = value
        elif fields[key].multiple:
            if not isinstance(value, list):
                errors[key] = "invalid"
                continue
            values[key] = []
            for index, item in enumerate(value):
                if fields[key].accepts(item):
                    values[key].append(item)
                else:
                    errors[f"{key}[{index}]"] = "invalid"
        elif not fields[key].accepts(value):
            errors[key] = "invalid"
        elif key == "category" and value.strip().lower() in {"待定", "tbd", "pending"}:
            errors[key] = "specific_category_required"
        else:
            values[key] = value
    return Validation(values, errors)
