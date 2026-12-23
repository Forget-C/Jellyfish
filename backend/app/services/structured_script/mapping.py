"""从已定位的结构化剧本构建双向原文映射。"""

from dataclasses import dataclass, replace

from app.services.structured_script.locations import ScriptLocation
from app.services.structured_script.structure import ScriptRow


@dataclass(frozen=True)
class MappingEntry:
    """剧本表达或原文取舍。目标标识仅在本次转换内使用。"""

    target_id: str
    scene_id: str | None
    field: str
    sources: tuple[ScriptLocation, ...]
    text: str
    destination: str = 'scene'
    method: str = 'verbatim'
    reason: str = ''
    edited: bool = False


@dataclass(frozen=True)
class ScriptMapping:
    """同一份转换结果同时提供两个查询方向。"""

    entries: tuple[MappingEntry, ...]
    body: tuple[ScriptLocation, ...]

    def origins(self, target_id: str):
        """保留每一处依据，不将中间的间隔算作原文。"""
        for item in self.entries:
            if item.target_id == target_id:
                return item.sources
        raise KeyError(target_id)

    def destinations(self, location: ScriptLocation):
        """按原稿单元和实际交集查询，不用同文替代。"""
        if location.issue or not location.span:
            return ()
        start, end = location.span
        return tuple(item for item in self.entries if any(
            set(source.units).intersection(location.units)
            and source.span[0] < end and start < source.span[1] for source in item.sources))

    def convert(self, inputs: list[str], *, target_id: str, scene_id: str | None,
                field: str, text: str, destination: str, method: str, reason: str,
                share: bool = False):
        """转换时指定已有依据。默认就地取代，跨场共享时保留原目标。"""
        sources = tuple(dict.fromkeys(
            source for key in inputs for source in self.origins(key)))
        if method not in {'format', 'paraphrase', 'inference', 'manual'} or (
                (method == 'manual') != (not sources)):
            raise ValueError('形成方式与原文依据不符')
        if destination not in {'scene', 'narrative', 'requirement', 'merged'} or not reason.strip():
            raise ValueError('转换去向和理由必须明确')
        entry = MappingEntry(target_id, scene_id, field, sources, text, destination, method, reason)
        retained = [item for item in self.entries if share or item.target_id not in inputs]
        if any(item.target_id == target_id for item in retained):
            raise ValueError('目标标识重复')
        index = len(retained) if share or not inputs else next(
            i for i, item in enumerate(self.entries) if item.target_id in inputs)
        retained.insert(index, entry)
        return replace(self, entries=tuple(retained))

    def dispose(self, target_id: str, destination: str, reason: str):
        """记录未转换原因，保留原处。"""
        if not reason.strip() or destination not in {
                'story_only', 'manual_excluded', 'duplicate', 'document_excluded',
                'review', 'unprocessed', 'failed'}:
            raise ValueError('未转换去向和理由必须明确')
        self.origins(target_id)
        return replace(self, entries=tuple(
            replace(item, destination=destination, reason=reason, text='', method='')
            if item.target_id == target_id else item for item in self.entries))

    def edit(self, target_id: str, text: str):
        """人工修改保留原形成方式与依据。"""
        self.origins(target_id)
        return replace(self, entries=tuple(
            replace(item, text=text, edited=True) if item.target_id == target_id else item
            for item in self.entries))


def map_script(rows: list[ScriptRow]) -> ScriptMapping:
    """直接按本稿位置建立目标与字段的对应。"""
    entries = []
    for row in rows:
        for field, location in row.fields.items():
            entries.append(MappingEntry(
                f'{row.line.span[0]}:{field}', row.scene_id, field, (location,),
                location.evidence.quote, 'requirement' if field == 'requirement' else 'scene'))
        if row.issue or not row.fields:
            document = row.kind in ('separator', 'table_header') and not row.issue
            entries.append(MappingEntry(
                f'{row.line.span[0]}:line', row.scene_id, 'line', (row.line,), '',
                'document_excluded' if document else 'review', '', row.issue or row.kind))
    body = tuple(row.line for row in rows)
    end = 0
    for start, stop in sorted(line.span for line in body):
        if start < end:
            raise ValueError("正文重复消费")
        end = stop
    return ScriptMapping(tuple(entries), body)
