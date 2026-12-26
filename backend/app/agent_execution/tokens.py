"""完整拟发送输入和逐项用量事实。"""

from dataclasses import dataclass


def _units(value):
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise ValueError("用量须为非负整数")
    return value


@dataclass(frozen=True)
class TokenRequest:
    """按最终发送内容分项计量，未使用的输入项须显式传零。"""

    instructions: int
    material: int
    history: int
    tool_definitions: int
    tool_results: int
    skills: int
    feedback: int
    output_limit: int

    def required(self) -> dict[str, int]:
        """输入全量与允许的最大输出。"""
        parts = (self.instructions, self.material, self.history, self.tool_definitions,
                 self.tool_results, self.skills, self.feedback)
        return {"input": sum(map(_units, parts)), "output": _units(self.output_limit)}


@dataclass(frozen=True)
class TokenUsage:
    """可信返回值，未报保留 None。费用按原币种百万分之一计。"""

    input: int | None = None
    output: int | None = None
    cached: int | None = None
    cost_micros: int | None = None

    estimated_input: int | None = None
    estimated_output: int | None = None
    source: str | None = None

    def __post_init__(self):
        if self.estimated_input is not None or self.estimated_output is not None:
            if not isinstance(self.source, str) or not self.source.strip():
                raise ValueError("保守估算须注明来源")
        for value in (self.input, self.output, self.cached, self.cost_micros,
                      self.estimated_input, self.estimated_output):
            if value is not None:
                _units(value)

    def charges(self) -> dict[str, int]:
        """缓存及费用不参与额度结算。"""
        amounts = {}
        for key in ("input", "output"):
            value = getattr(self, key)
            if value is None:
                value = getattr(self, f"estimated_{key}")
            if value is not None:
                amounts[key] = value
        return amounts

    def supplement(self, incoming: "TokenUsage") -> "TokenUsage | None":
        """保留已知实报，冲突时整份拒收。实报可替代原估算。"""
        values = {}
        for key in ("input", "output", "cached", "cost_micros"):
            old, new = getattr(self, key), getattr(incoming, key)
            if old is not None and new is not None and old != new:
                return None
            values[key] = old if old is not None else new
        for key in ("input", "output"):
            if values[key] is not None:
                continue
            name = f"estimated_{key}"
            for item in (self, incoming):
                estimate = getattr(item, name)
                if estimate is None:
                    continue
                if values.get("source", item.source) != item.source or values.get(name, estimate) != estimate:
                    return None
                values[name] = estimate
                values["source"] = item.source
        return TokenUsage(**values)
