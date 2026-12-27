"""工作台将分镜设计落实到实际制作单元。"""

from dataclasses import dataclass, field
from unicodedata import category

from pydantic import ValidationError

from app.core.contracts.directing.scene_storyboard import StoryboardDesign, StoryboardField
from app.services.generation_canvas.capabilities import parameter_diagnostics
from app.services.directing.storyboard_fields import DESIGN_FIELDS
from app.schemas.generation_canvas import CanvasModelCapability, VideoModelCard


SUBJECT_TOPICS = frozenset(('performance', 'situation', 'activity', 'blocking', 'continuity', 'dialogue'))
REQUIRED_SUBJECTS = SUBJECT_TOPICS - {'continuity'}
UNIQUE_STORY_TOPICS = frozenset(('beat', 'event', 'dialogue', 'criterion'))


def _content(char: str) -> bool:
    return not char.isspace() and not category(char).startswith('P')


def source_span(text: str, excerpt: str) -> tuple[int, int]:
    """先核对逐字出处，再按非标点正文唯一匹配，用原始下标还原选段。"""
    error = '分镜出处必须是在本场原文可唯一定位的完整摘录'
    start = text.find(excerpt)
    if start >= 0:
        if not excerpt or text.find(excerpt, start + 1) >= 0:
            raise ValueError(error)
        return start, start + len(excerpt)
    needle = ''.join(filter(_content, excerpt))
    offsets = [i for i, char in enumerate(text) if _content(char)]
    body = ''.join(text[i] for i in offsets)
    index = body.find(needle)
    if not needle or index < 0 or body.find(needle, index + 1) >= 0:
        raise ValueError(error)
    start, end = offsets[index], offsets[index + len(needle) - 1] + 1
    if not _content(excerpt.strip()[0]):
        while start and category(text[start - 1]).startswith('P'):
            start -= 1
    if not _content(excerpt.strip()[-1]):
        while end < len(text) and category(text[end]).startswith('P'):
            end += 1
    return start, end


def shot_spans(shots, args, *, report=None):
    """重复摘录先核对本镜引用的已定位证据，再以相邻已定位镜头约束可选区间。"""
    text = args['script_text']
    evidence = {row['id']: row for row in args['objects'] if row.get('span')}
    spans = {}
    def locate(index, shot, left, right):
        try:
            start, end = source_span(text[left:right], shot.excerpt)
            spans[shot.id] = left + start, left + end
        except ValueError as error:
            if report is None:
                raise
            report(('shots', index, 'excerpt'), error)
            spans[shot.id] = None

    for i, shot in enumerate(shots):
        anchors = set()
        for key in shot.object_ids:
            if (row := evidence.get(key)) and row['excerpt'] == shot.excerpt:
                start, end = row['span']['start'], row['span']['end']
                if not 0 <= start < end <= len(text) or text[start:end] != shot.excerpt:
                    raise ValueError('分镜出处必须与已核对的原文位置一致')
                anchors.add((start, end))
        if len(anchors) == 1:
            spans[shot.id] = anchors.pop()
        elif args.get('allow_shot_reorder') or text.count(shot.excerpt) < 2:
            locate(i, shot, 0, len(text))
    left = 0
    for i, shot in enumerate(shots):
        if shot.id not in spans:
            right = next((spans[row.id][0] for row in shots[i + 1:] if spans.get(row.id)), len(text))
            locate(i, shot, left, right)
        if spans[shot.id]:
            left = spans[shot.id][1]
    return spans


@dataclass(frozen=True)
class Applicability:
    """身份集合及制作阶段仅用于组装，不改变共同画布编译规则。"""

    shots: tuple[str, ...]
    phase: str
    condition: str | None
    occurrences: tuple[str, ...]
    declared_shots: tuple[str, ...]

    def applies(self, shot: str, phase: str, conditions: set[str], occurrence: str | None = None) -> bool:
        """确定具体生产卡是否采用本片。"""
        return (shot in self.shots and self.phase in ('all', phase)
                and (self.condition is None or self.condition in conditions)
                and (not self.occurrences or occurrence in self.occurrences))

    def includes(self, dependent: 'Applicability') -> bool:
        """真实依赖须在接收片的全部适用范围内成立。"""
        return (set(dependent.shots) <= set(self.shots) and self.phase in ('all', dependent.phase)
                and self.condition in (None, dependent.condition)
                and (not self.occurrences or bool(dependent.occurrences) and set(dependent.occurrences) <= set(self.occurrences)))


@dataclass
class DesignPiece:
    """一个可独立采用的设计片段，保留其逻辑字段和出处。"""

    key: str
    owner: str | None
    design: StoryboardDesign
    scope: Applicability
    notes: dict[str, StoryboardField] = field(default_factory=dict)

    @property
    def carries_subject(self) -> bool:
        """明确范围内的可执行连续性约束可采用镜外主体。"""
        return bool(self.design.object_id and self.design.topic == 'continuity'
                    and self.design.adoption == 'model' and (self.owner or self.scope.declared_shots or self.scope.occurrences)
                    and any(note.state in ('fact', 'proposal') and note.purpose != 'background'
                            for note in self.notes.values()))


def _applicability(note, owner, design, shots, occurrences, conditions):
    explicit = note.scope
    shot_ids = explicit.shot_ids if explicit and explicit.shot_ids else [owner] if owner else list(shots)
    phase = explicit.phase if explicit else 'sound' if design.topic == 'sound' else 'all'
    condition = explicit.condition_id if explicit else None
    occurrence_ids = explicit.occurrence_ids if explicit else []
    if not set(shot_ids) <= set(shots) or len(set(shot_ids)) != len(shot_ids) or owner and shot_ids != [owner]:
        raise ValueError('设计字段引用未知镜头、重复镜头或超出所属镜头')
    if condition and condition not in conditions:
        raise ValueError('设计字段引用未声明的条件')
    if len(set(occurrence_ids)) != len(occurrence_ids) or any(occurrences.get(key) not in shot_ids for key in occurrence_ids):
        raise ValueError('设计字段引用未知或超出镜头范围的出现项')
    if occurrence_ids:
        shot_ids = [key for key in shot_ids if key in {occurrences[occurrence] for occurrence in occurrence_ids}]
    declared = tuple(key for key in shots if explicit and key in explicit.shot_ids)
    return Applicability(tuple(key for key in shots if key in shot_ids), phase, condition, tuple(sorted(occurrence_ids)), declared)


class StoryboardDesignPlan:
    """验证后拆分逻辑设计及其依赖，不复刻共享编译器。"""

    def __init__(self, result):
        shots = {shot.id: shot for shot in result.shots}
        occurrences = {item.id: shot.id for shot in result.shots for item in shot.occurrences}
        design_rows = [(None, design) for design in result.designs] + [
            (shot.id, design) for shot in result.shots for design in shot.designs]
        self.pieces = []
        self.fields = {}
        seen = set()
        subject_errors = {}
        for owner, design in design_rows:
            prefix = self.design_key(owner, design.id)
            if prefix in seen:
                raise ValueError('逻辑设计身份重复')
            seen.add(prefix)
            by_scope = {}
            for name, note in design.fields.items():
                try:
                    scope = _applicability(note, owner, design, shots, occurrences, result.conditions)
                except ValueError as error:
                    raise ValueError(f'{error}：设计 {prefix}，字段 {name}') from error
                by_scope.setdefault(scope, {})[name] = note
            if design.topic in UNIQUE_STORY_TOPICS and len(by_scope) > 1:
                raise ValueError('同一节拍、事件、对白或验收身份的范围不可冲突，请拆分适用设计')
            for scope, scoped_notes in by_scope.items():
                # Range suffix depends on the scope itself so inserting another piece cannot move its identity.
                if any(note.scope for note in scoped_notes.values()):
                    suffix = repr((scope.shots, scope.phase, scope.condition, scope.occurrences, scope.declared_shots))
                    key = prefix + ':scope:' + suffix
                else:
                    key = prefix
                piece = DesignPiece(key, owner, design, scope, scoped_notes)
                if (design.object_id and not piece.carries_subject
                        and any(design.object_id not in shots[key].object_ids for key in scope.shots)):
                    missing = [key for key in scope.shots if design.object_id not in shots[key].object_ids]
                    # Merge scope pieces of the same design so field count does not inflate issue count.
                    entry = subject_errors.setdefault(prefix, (design.object_id, [], []))
                    entry[1].extend(name for name in scoped_notes if name not in entry[1])
                    entry[2].extend(key for key in missing if key not in entry[2])
                self.pieces.append(piece)
                self.fields.update({(prefix, name): piece for name in scoped_notes})

        if subject_errors:
            raise ValidationError.from_exception_data('SceneStoryboard', [
                {'type': 'value_error', 'loc': ('design',), 'input': subject,
                 'ctx': {'error': ValueError(f'设计主体未参与其声明的镜头：设计 {prefix}，字段 {", ".join(names)}，'
                         f'对象 {subject}，镜头 {", ".join(missing)}；请核对设计范围或实际参与对象，不得机械补充对象')}}
                for prefix, (subject, names, missing) in subject_errors.items()])

    @staticmethod
    def design_key(owner, design_id):
        """全场和镜内逻辑身份分开。"""
        return f'shot:{owner}:design:{design_id}' if owner else f'scene:design:{design_id}'

    def locate(self, owner, design_id, name) -> DesignPiece:
        """同镜逻辑目标优先，后备解析全场设计。"""
        source = self.fields.get((self.design_key(owner, design_id), name))
        if source is None and owner:
            source = self.fields.get((self.design_key(None, design_id), name))
        if source is None:
            raise ValueError('设计依赖找不到声明的字段')
        return source

    def relations(self, piece):
        """同一设计的多个字段可以共享一个有明确用途的关系。"""
        used = set()
        for name, note in piece.notes.items():
            for relation in note.dependencies:
                try:
                    source = self.locate(piece.owner, relation.design_id, relation.field_id)
                except ValueError as error:
                    identity = self.design_key(piece.owner, piece.design.id)
                    raise ValueError(f'{error}：设计 {identity}，字段 {name}，引用 {relation.design_id}.{relation.field_id}') from error
                inline = not relation.candidate and relation.relation == 'context'
                marker = (name if inline else None, source.key, relation.relation, relation.candidate)
                if marker not in used:
                    used.add(marker)
                    yield name, source, relation

    def production_notes(self, shot, phase, objects, conditions, occurrence, prepared_objects):
        """只展开当前制作范围的字段和明确依赖，候选与验收条目不进入正文。"""
        selected = {}
        subjects = []

        def include(piece, field=None):
            if piece.design.topic == 'criterion':
                return
            if phase == 'image' and piece.design.topic in ('sound', 'dialogue'):
                return
            notes = selected.setdefault(piece.key, {})
            for name, note in piece.notes.items():
                if field and field != name or name in notes or note.purpose == 'background':
                    continue
                if note.state in ('fact', 'proposal', 'absent'):
                    notes[name] = note
                    for dep in note.dependencies:
                        if not dep.candidate:
                            include(self.locate(piece.owner, dep.design_id, dep.field_id), dep.field_id)

        for piece in self.pieces:
            if piece.design.adoption != 'model':
                continue
            if not piece.scope.applies(shot.id, phase, conditions, occurrence.id if occurrence else None):
                continue
            if piece.design.object_id and piece.design.object_id not in objects and not piece.carries_subject:
                continue
            include(piece)
        rows = []
        for piece in self.pieces:
            if not (notes := selected.get(piece.key)):
                continue
            design = piece.design
            if piece.carries_subject:
                subjects.append(design.object_id)
            labels = DESIGN_FIELDS[design.topic]
            lines = [f"{labels[name]}：{note.text or '明确没有'}" for name, note in notes.items()]
            subject = prepared_objects[design.object_id][0]['name'] if design.object_id else ''
            rows.append({'binding_id': piece.key, 'input_port': 'text', 'card': {
                'id': piece.key, 'type': design.topic, 'text': (subject + ' · ' if subject else '') + '，'.join(lines),
                'fields': {name: note.model_dump(mode='json', exclude_defaults=True) for name, note in notes.items()}}})
        return rows, subjects

    def validate_relations(self, result):
        """核对分镜语义与作用范围，不再借用画布的连线端口。"""
        dependency_graph = {}
        for piece in self.pieces:
            dependencies = set()
            for name, source, relation in self.relations(piece):
                kind, target = source.design.topic, piece.design.topic
                compatible = {
                    'context': kind != 'criterion',
                    'event': kind == 'event' and target in ('beat', 'continuity'),
                }
                if source.key == piece.key or not compatible[relation.relation]:
                    raise ValueError(f'设计依赖类型不匹配：设计 {self.design_key(piece.owner, piece.design.id)}，字段 {name}')
                if not relation.candidate and (not source.scope.includes(piece.scope)
                        or not self._allows_subject(result, source, piece)):
                    raise ValueError(f'设计依赖不能将其他镜头、阶段、条件或参与对象的字段带入制作：设计 {self.design_key(piece.owner, piece.design.id)}，字段 {name}')
                dependencies.add(source.key)
            dependency_graph[piece.key] = dependencies
        while dependency_graph:
            ready = {key for key, dependencies in dependency_graph.items() if not dependencies}
            if not ready:
                raise ValueError('分镜设计依赖不能形成循环')
            dependency_graph = {key: dependencies - ready for key, dependencies in dependency_graph.items() if key not in ready}

    @staticmethod
    def _allows_subject(result, source, piece):
        subject = source.design.object_id
        if not subject or subject == piece.design.object_id:
            return True
        for shot in result.shots:
            if shot.id not in piece.scope.shots:
                continue
            for occurrence in shot.occurrences:
                if piece.scope.occurrences and occurrence.id not in piece.scope.occurrences:
                    continue
                objects = occurrence.object_ids if occurrence.object_ids is not None else shot.object_ids
                if (not piece.design.object_id or piece.design.object_id in objects) and subject not in objects:
                    return False
        return True


def organization_inputs(result, args):
    """简单镜头走确定性直连，仅选定视频且确有分段需要时请求组织。"""
    capability = args.get('production_capability')
    if not capability or capability['modality'] != 'video':
        return []
    maximum = capability['max_seconds']
    return [shot.model_dump(include={'id', 'excerpt', 'estimated_seconds', 'occurrences'})
            for shot in result.shots
            if len(shot.occurrences) > 1 or maximum is not None and (shot.estimated_seconds or 0) > maximum]


def validate_organization(result, args):
    """复用共同画布参数校验，并保持冻结的完整动作覆盖和片段身份。"""
    originals = args['organization_inputs']
    if [shot.id for shot in result.shots] != [shot['id'] for shot in originals]:
        raise ValueError('生产组织必须保留待分段镜头及原始顺序')
    capability = CanvasModelCapability.model_validate(args['production_capability'])
    for shot, original in zip(result.shots, originals):
        occurrences = original['occurrences']
        segments = shot.segments
        if occurrences and [(item.id, item.excerpt) for item in segments] != [
                (item['id'], item['excerpt']) for item in occurrences]:
            raise ValueError('生产组织不能改变冻结的出现项、动作覆盖或顺序')
        if len({segment.id for segment in segments}) != len(segments):
            raise ValueError('生产分段身份不可重复')
        cursor = 0
        for segment in segments:
            position = original['excerpt'].find(segment.excerpt, cursor)
            if position < 0 or original['excerpt'][cursor:position].strip():
                raise ValueError('生产分段必须连续覆盖全部镜头原文')
            cursor = position + len(segment.excerpt)
            card = VideoModelCard(id='production', config={'ratio': segment.ratio, 'seconds': segment.seconds})
            if parameter_diagnostics(card, capability) or segment.seconds is not None and capability.max_seconds is None:
                raise ValueError('生产分段时长或画幅超出已核实模型能力')
        if original['excerpt'][cursor:].strip():
            raise ValueError('生产分段遗漏原镜头范围')
        seconds = [segment.seconds for segment in segments]
        if original['estimated_seconds'] is not None and (None in seconds or sum(seconds) != original['estimated_seconds']):
            raise ValueError('生产分段必须保留原镜头总时长')


def has_production_reference(row):
    """章节采用固定文件，独立工作台按绑定对象动态解析主图。"""
    return bool(row.get('image_file_id') or row.get('reference_state') == 'ready')
