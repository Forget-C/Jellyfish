"""核对分镜语义并组装共同画布；不分配运行或写文档。"""

from functools import lru_cache
from uuid import NAMESPACE_URL, uuid5

from pydantic import ValidationError

from app.core.contracts.directing.scene_storyboard import MAX_SCENE_DESIGNS, MAX_SHOT_DESIGNS, SceneStoryboard, StoryboardField
from app.schemas.generation_canvas import CanvasDocument, CanvasModelCapability
from app.services.generation_canvas.capabilities import video_timing
from app.services.directing.storyboard_scope import (
    RELATIONS, REQUIRED_SUBJECTS, SUBJECT_PORTS, StoryboardDesignPlan, source_span,
)
from app.services.generation_canvas.catalog import CARD_TITLES, canvas_catalog
from app.services.generation_canvas.output_resolution import CanvasOutputContext

STORYBOARD_KIND = 'directing_storyboard'
NESTED_FIELDS = frozenset(('direction.style', 'direction.camera', 'direction.lighting',
                           'direction.focus', 'direction.composition', 'direction.movement'))
IDENTITY_FIELDS = {'direction.anchor': 'anchor_id', 'direction.blocking': 'blocking_id',
                   'direction.dialogue': 'dialogue_id',
                   'direction.criterion': 'criterion_id', 'direction.event': 'event_id',
                   'direction.beat': 'beat_id'}


def _validate_field(note: StoryboardField, text: str, shot_span: tuple[int, int], *, complete: bool) -> None:
    """两模式均要求原文事实可核实，只有完整模式允许标记创作提议。"""
    if note.excerpt:
        start, end = source_span(text, note.excerpt)
        if not shot_span[0] <= start < end <= shot_span[1]:
            raise ValueError('设计字段出处不属于当前镜头')
    if note.state == 'proposal':
        if not complete or not note.text.strip():
            raise ValueError('创作提议必须包含内容，且只允许在完整分镜模式使用')
        return
    if note.state == 'fact' and (not note.excerpt or not note.text.strip() or note.text not in note.excerpt):
        raise ValueError('原文事实必须逐字来自已核对原文')
    if note.state != 'fact' and note.text:
        raise ValueError('待确定或不适用字段不得带推断内容')
    if note.state in ('absent', 'not_applicable') and (not note.reason.strip() or not note.excerpt):
        raise ValueError('明确没有或不适用必须保留原文证据与理由')


@lru_cache(maxsize=1)
def storyboard_design_fields() -> dict[str, list[str]]:
    """与当前真实卡片目录对齐，不接受临时字段。"""
    return {card.type: [field.id for field in card.fields] for card in canvas_catalog().cards
            if card.type.startswith('direction.') and card.type != 'direction.shot'}


def storyboard_design_inputs(args: dict) -> dict:
    """Expose only frozen evidence and the shared design vocabulary to the model."""
    inputs = {'mode': args['mode'], 'script_text': args['script_text'],
            'objects': [{key: item[key] for key in ('id', 'kind', 'name', 'excerpt')} for item in args['objects']],
            'source_explanations': args.get('source_explanations', []), 'source_start': args.get('source_start'),
            'shooting_notes': args.get('shooting_notes', []), 'supported_design_fields': storyboard_design_fields(),
            'subject_card_types': sorted(SUBJECT_PORTS), 'required_subject_card_types': sorted(REQUIRED_SUBJECTS)}
    if args.get('continuity'):
        inputs['continuity'] = args['continuity']
    capability = args.get('production_capability') or {}
    if capability.get('modality') == 'video':
        inputs['video_timing'] = video_timing(CanvasModelCapability.model_validate(capability))
        inputs['prepared_reference_ids'] = [item['id'] for item in args['objects'] if item.get('image_file_id')]
    return inputs


def validate_storyboard(result: SceneStoryboard, args: dict) -> None:
    """在模型纠错周期内拒绝无出处、非法身份与无法表达的字段。"""
    source = args['script_text']
    complete = args['mode'] == 'complete'
    objects = {item['id']: item['kind'] for item in args['objects']}
    object_sources = {(item['kind'], item['excerpt']) for item in args['objects']}
    for item in result.missed_objects:
        source_key = (item.kind, item.excerpt)
        if source_key in object_sources:
            raise ValueError('同类型对象出处已存在，必须使用现有对象身份')
        if item.id in objects:
            raise ValueError('补漏对象身份不能重复或覆盖已准备对象')
        if item.name not in item.excerpt:
            raise ValueError('补漏对象名称必须来自原文')
        source_span(source, item.excerpt)
        objects[item.id] = item.kind
        object_sources.add(source_key)
    catalog = storyboard_design_fields()
    shot_ids, occurrence_ids, last = set(), set(), 0
    if not complete and any(value not in source for value in result.conditions.values()):
        raise ValueError('忠实提取的条件须逐字来自原文')
    ordered = sorted(result.shots, key=lambda shot: source_span(source, shot.excerpt)) if args.get('allow_shot_reorder') else result.shots
    for shot in ordered:
        span = source_span(source, shot.excerpt)
        if shot.id in shot_ids or span[0] < last:
            raise ValueError('镜头身份必须唯一并按原文顺序排列，范围不得重叠')
        shot_ids.add(shot.id)
        last = span[1]
        if len(shot.object_ids) != len(set(shot.object_ids)) or any(item not in objects for item in shot.object_ids):
            raise ValueError('镜头参与对象必须明确存在且不可重复')
        for field in (shot.narrative_role, shot.visible_result, shot.estimated_duration, shot.beat):
            if field:
                if field.scope or field.dependencies:
                    raise ValueError('镜头与节拍基本字段须保留唯一故事身份，复杂设计另列')
                _validate_field(field, source, span, complete=complete)
        if shot.estimated_seconds is not None and not complete and (
                not shot.estimated_duration or shot.estimated_duration.state != 'fact'):
            raise ValueError('忠实提取的预计时长必须有原文明示证据')
        _validate_occurrences(shot, result.conditions, occurrence_ids)
    design_rows = [(('designs',), None, result.designs)] + [
        (('shots', index, 'designs'), shot, shot.designs) for index, shot in enumerate(result.shots)]
    subject_errors = []
    for path, owner, designs in design_rows:
        span = source_span(source, owner.excerpt) if owner else (0, len(source))
        for index, design in enumerate(designs):
            _validate_design(design, catalog, source, span, complete=complete)
            if issue := _design_subject_issue(design, objects):
                subject_errors.append({'type': 'value_error', 'loc': (*path, index, 'object_id'),
                                       'input': design.object_id, 'ctx': {'error': ValueError(issue)}})
    if subject_errors:
        raise ValidationError.from_exception_data('SceneStoryboard', subject_errors)
    StoryboardDesignPlan(result).validate_relations(result)


def _validate_occurrences(shot, conditions, occurrence_ids) -> None:
    if len(set(shot.condition_ids)) != len(shot.condition_ids) or not set(shot.condition_ids) <= conditions.keys():
        raise ValueError('镜头引用未声明或重复的条件')
    cursor = 0
    for occurrence in shot.occurrences:
        if occurrence.id in occurrence_ids:
            raise ValueError('镜头出现项身份必须唯一')
        occurrence_ids.add(occurrence.id)
        start = shot.excerpt.find(occurrence.excerpt, cursor)
        if start < 0 or shot.excerpt[cursor:start].strip():
            raise ValueError('镜头出现项必须按顺序连续覆盖原文')
        cursor = start + len(occurrence.excerpt)
        if not set(occurrence.condition_ids) <= conditions.keys() or len(set(occurrence.condition_ids)) != len(occurrence.condition_ids):
            raise ValueError('镜头出现项引用未声明或重复的条件')
        if occurrence.object_ids is not None and (not set(occurrence.object_ids) <= set(shot.object_ids)
                or len(set(occurrence.object_ids)) != len(occurrence.object_ids)):
            raise ValueError('镜头出现项只能采用该镜头的明确参与对象')
    if shot.occurrences and shot.excerpt[cursor:].strip():
        raise ValueError('镜头出现项遗漏原镜头范围')


def _catalog_field_groups(design, catalog):
    groups = {}
    for name, note in design.fields.items():
        kind = design.card_type
        if name not in catalog[kind]:
            owners = [key for key, fields in catalog.items() if name in fields]
            if len(owners) != 1 or owners[0] in REQUIRED_SUBJECTS:
                return {}
            kind = owners[0]
        groups.setdefault(kind, {})[name] = note
    return groups


def organize_design_fields(draft: SceneStoryboard, catalog: dict[str, list[str]]) -> None:
    """Split unreferenced draft cards only when the catalog uniquely identifies every misplaced field."""
    groups = [(draft.designs, MAX_SCENE_DESIGNS), *((shot.designs, MAX_SHOT_DESIGNS) for shot in draft.shots)]
    designs = [design for group, _ in groups for design in group]
    references = {dep.design_id for design in designs
                  for note in [*design.fields.values(), *(phase.frame for phase in design.phases)]
                  for dep in note.dependencies}
    references.update(target.design_id for shot in draft.shots for target in shot.frame_targets)
    references.update(design.frame_target.design_id for design in designs if design.frame_target)
    reserved = references | {design.id for design in designs}
    for group, limit in groups:
        for design in list(group):
            if design.card_type not in catalog or set(design.fields) <= set(catalog[design.card_type]):
                continue
            if design.id in references or design.object_id or design.phases or design.frame_target:
                continue
            parts = _catalog_field_groups(design, catalog)
            if not parts or len(group) + len(parts) - 1 > limit:
                continue
            primary = design.card_type if design.card_type in parts else next(iter(parts))
            ids = {kind: f'{design.id}.{kind.removeprefix("direction.")}' for kind in parts if kind != primary}
            if any(key in reserved or len(key) > 64 for key in ids.values()):
                continue
            reserved.update(ids.values())
            for kind, key in ids.items():
                group.append(design.model_copy(update={'id': key, 'card_type': kind, 'fields': parts[kind]}))
            design.card_type, design.fields = primary, parts[primary]


def _validate_design(design, catalog, source, span, *, complete) -> None:
    if design.card_type not in catalog:
        raise ValueError(f'设计 {design.id} 使用了未知卡型 {design.card_type}')
    misplaced = sorted(set(design.fields) - set(catalog[design.card_type]))
    if misplaced:
        owners = [f"{key}（{', '.join(kind for kind, fields in catalog.items() if key in fields) or '目录无此字段'}）"
                  for key in misplaced]
        raise ValueError(f"设计 {design.id} 的 {design.card_type} 不能使用以下字段：{'、'.join(owners)}。")
    if not (design.fields or design.phases):
        raise ValueError(f'设计 {design.id} 的 {design.card_type} 缺少字段或阶段')
    phase_ids = {item.id for item in design.phases}
    if design.phases and (design.card_type != 'direction.movement' or len(phase_ids) != len(design.phases)):
        raise ValueError('运镜阶段必须具有唯一身份并属于运镜卡')
    if design.frame_target and design.card_type != 'direction.composition':
        raise ValueError('构图定位必须声明在实际构图卡')
    for note in [*design.fields.values(), *(phase.frame for phase in design.phases)]:
        _validate_field(note, source, span, complete=complete)


def _design_subject_issue(design, objects) -> str | None:
    """区分卡片主体与镜头参与对象，为一次模型纠错提供可执行的原因。"""
    if design.object_id:
        if design.card_type not in SUBJECT_PORTS:
            return f'{design.card_type} 不接受设计主体。省略 object_id，保留设计正文和真实镜头参与对象。'
        if design.object_id not in objects:
            return '设计主体未登记。引用真实参与对象的已准备 ID 或有原文证据的补漏 ID。'
        if objects[design.object_id] == 'scene':
            return '场所可以是镜头参与对象，但不能作为此卡的设计主体。使用实际参与的人物或道具 ID。'
    elif design.card_type in REQUIRED_SUBJECTS and any(
            note.state in ('fact', 'proposal') for note in design.fields.values()):
        return '有内容的此类设计需明确主体。使用实际参与的人物或道具 ID。'
    return None


def _identity(canvas_id: str, key: str) -> str:
    """同一画布同一结果重开时保留身份，不接受模型生成的卡片 ID。"""
    return uuid5(NAMESPACE_URL, f'scene-storyboard:{canvas_id}:{key}').hex


def storyboard_design_stack_id(shot_id: str | None = None) -> str:
    """自动设计堆叠使用场次分镜身份，不给公共分组增加归属字段。"""
    return f'storyboard-stack-{shot_id or "shared"}'


class StoryboardAssembly:
    """把明确范围转换为真实卡片、采用及独立来源索引。"""

    def __init__(self, args: dict, task_id: str, baseline: CanvasDocument):
        self.args, self.baseline = args, baseline
        capability = args.get('production_capability')
        self.production_modality = capability['modality'] if capability else None
        self.document = baseline.model_dump()
        self.document['storyboard'] = self.index = {
            'task_id': task_id, 'mode': args['mode'], 'source_version': args['source_version'],
            'origins': {}, 'objects': [], 'shots': [],
        }
        self.objects = {}

    def _id(self, key: str) -> str:
        # 每场模型都可能从相同的镜头编号开始。场次范围区分同一画布内的局部身份。
        if self.baseline.fixed_source.whole_chapter:
            key = f"scene:{self.args['source_start']}:{key}"
        return _identity(self.baseline.id, key)

    def _source(self, excerpt: str, field_id: str | None = None, *, start: int | None = None) -> dict:
        start, end = source_span(self.args['script_text'], excerpt) if start is None else (start, start + len(excerpt))
        if self.baseline.fixed_source.whole_chapter:
            offset = self.args['source_start']
            start, end = start + offset, end + offset
        return {'card_id': self.baseline.fixed_source.card_id, 'field_id': field_id,
                'start': start, 'end': end, 'excerpt': excerpt, 'source_version': self.args['source_version']}

    def _card(self, key: str, card_type: str, *, sources: list[dict] | None = None, **fields) -> dict:
        card = {'id': self._id(f'{key}:{card_type}'), 'type': card_type, **fields}
        self.document['cards'].append(card)
        self.index['origins'][card['id']] = {'semantic_key': key, 'sources': sources or []}
        return card

    def _edge(self, source: dict, port: str, target: dict, target_port: str) -> str:
        key = self._id(f"edge:{source['id']}:{port}:{target['id']}:{target_port}")
        order = self.document['input_order'].setdefault(target['id'], {}).setdefault(target_port, [])
        if key not in order:
            self.document['edges'].append({'id': key, 'source_card': source['id'], 'source_port': port,
                                           'target_card': target['id'], 'target_port': target_port})
            order.append(key)
        return key

    def _output(self, card: dict, port: str, object_id: str | None = None) -> dict:
        result = {'canvas_id': self.baseline.id, 'card_id': card['id'], 'port_id': port, 'position': 0}
        if object_id:
            result['object_id'] = object_id
        return result

    def _adopt(self, source: dict, port: str, target: dict, target_port: str, *,
               object_id: str | None = None, subject_name: str | None = None) -> str:
        edge_id = self._edge(source, port, target, target_port)
        binding = {'id': edge_id, 'source': self._output(source, port, object_id),
                   'input_port': target_port, 'prompt_owned': False}
        if subject_name:
            binding['subject_name'] = subject_name
        target.setdefault('input_bindings', []).append(binding)
        return edge_id

    def _group(self, key: str, name: str, cards: list[str]) -> str:
        group_id = self._id(key)
        self.document['groups'].append({'id': group_id, 'name': name, 'card_ids': cards})
        return group_id

    def _stack_designs(self, name: str, members: list[str], shot_id: str | None = None) -> None:
        if members:
            group_id = storyboard_design_stack_id(shot_id)
            if not shot_id and self.baseline.fixed_source.whole_chapter:
                group_id = self._id(group_id)
            self.document['groups'].append({'id': group_id, 'name': name,
                                            'kind': 'stack', 'card_ids': members})

    def _prepare_objects(self, missed_objects) -> None:
        rows = self.args['objects'] + [{
            **item.model_dump(), 'id': self._id(f'missed:{item.id}'), 'semantic_id': item.id,
        } for item in missed_objects]
        members = [self.baseline.fixed_source.card_id]
        names = set()
        for row in rows:
            object_id, name = row['id'], row['name'].strip()
            category = 'place' if row['kind'] == 'scene' else row['kind']
            distinct_name, number = name, 2
            while (category, distinct_name) in names:
                distinct_name = f'{name[:244]}（{number}）'
                number += 1
            names.add((category, distinct_name))
            source = self._source(row['excerpt'])
            key = f'object:{object_id}'
            description = self._card(key, f'content.{category}', sources=[source], name=distinct_name,
                                     object_id=object_id, text=row['excerpt'])
            reference = self._card(key + ':ref', f'reference.{category}', sources=[source], type_version=2,
                                   name=distinct_name, name_binding=self._output(description, 'object', object_id))
            self._edge(description, 'object', reference, 'name')
            members += [description['id'], reference['id']]
            if self.args.get('scene_object_sequence_id') and 'semantic_id' not in row:
                reference['scene_object_source'] = {'sequence_id': self.args['scene_object_sequence_id'], 'object_id': object_id}
            elif file_id := row.get('image_file_id'):
                image = self._card(key + ':image', 'content.image', file_id=file_id, sources=[source])
                self._edge(image, 'image', reference, 'image_source')
                reference['image_binding'] = {'file_id': file_id, 'source': self._output(image, 'image')}
                members.append(image['id'])
            self.index['objects'].append({'object_id': object_id, 'description_card_id': description['id'],
                                          'reference_card_id': reference['id'],
                                          'origin': 'missed' if 'semantic_id' in row else 'prepared'})
            self.objects[row.get('semantic_id', object_id)] = (description, reference)
        self._group('common', '原文与共享对象', members)

    @staticmethod
    def _field(note: StoryboardField) -> dict:
        """标记显式提取编辑策略；作者变化不覆盖状态、用途或证据。"""
        return {'text': note.text, 'state': note.state, 'purpose': note.purpose, 'authorship': 'model',
                'source_locator': note.excerpt, 'extraction_context': 'storyboard', 'extraction_reason': note.reason or None,
                'metadata_fields': ['state', 'purpose', 'source_locator']}

    def _design(self, piece, shot_ids, conditions) -> dict:
        fields, phases, sources, declared = {}, [], [], []
        design = piece.design
        for field, note in piece.notes.items():
            if field.startswith('phase:'):
                logical_id = field.removeprefix('phase:')
                phase = next(item for item in design.phases if item.id == logical_id)
                phase_id = self._id(f'{piece.key}:phase:{logical_id}')
                phases.append({'id': phase_id, 'name': phase.name, 'frame': self._field(note)})
                field = 'phase:' + phase_id
            else:
                fields[field] = self._field(note)
            if note.excerpt:
                sources.append(self._source(note.excerpt, field))
            if note.scope:
                declared.append(field)
        data = {'fields': fields} if design.card_type in NESTED_FIELDS else fields
        if phases:
            data['phases'] = phases
        if identity := IDENTITY_FIELDS.get(design.card_type):
            data[identity] = self._id(piece.key + ':identity')
            if design.card_type != 'direction.dialogue':
                data['name'] = f"{CARD_TITLES[design.card_type]} {self._id(piece.key)[:6]}"
        scope = piece.scope
        if declared:
            labels = [f'镜头 {ordinal:02d}' for ordinal, key in enumerate(shot_ids, 1) if key in scope.shots]
            description = '全场' if not piece.owner and not scope.declared_shots and not scope.occurrences else '、'.join(labels)
            data['scope'] = {'description': description, 'phase': scope.phase if scope.phase != 'all' else None,
                             'condition': conditions.get(scope.condition, '')}
        card = self._card(piece.key, design.card_type, sources=sources, **data)
        if declared:
            self.index['origins'][card['id']]['applicability'] = {
                'fields': declared, 'shot_ids': [shot_ids[key] for key in scope.declared_shots],
                'phase': scope.phase, 'condition_id': scope.condition, 'occurrence_ids': list(scope.occurrences),
            }
        if design.object_id:
            subject = self.objects[design.object_id][0]
            self._adopt(subject, 'object', card, SUBJECT_PORTS[design.card_type], object_id=subject['object_id'])
        return card

    def _frame_target(self, piece, phase_id, cards) -> dict:
        return {'card_id': cards[piece.key]['id'], 'state_id': 'phase:' + self._id(f'{piece.key}:phase:{phase_id}')}

    def _connect_designs(self, plan, cards) -> None:
        for piece in plan.pieces:
            card = cards[piece.key]
            for field, source_piece, relation in plan.relations(piece):
                source = cards[source_piece.key]
                output, port = RELATIONS[relation.relation]
                if relation.candidate or relation.relation in ('context', 'anchor'):
                    edge = self._edge(source, output, card, port)
                    if not relation.candidate:
                        self._field_dependency(piece, field, card, source, output, edge)
                else:
                    self._adopt(source, output, card, port, object_id=source.get(output + '_id'))
            if target := piece.design.frame_target:
                movement = plan.frame(piece.owner, target)
                card['frame_target'] = self._frame_target(movement, target.phase_id, cards)
                self._edge(cards[movement.key], 'text', card, 'text')

    def _field_dependency(self, piece, field, card, source, port, edge):
        if field.startswith('phase:'):
            phase = self._id(f'{piece.key}:phase:{field.removeprefix("phase:")}')
            value = next(item['frame'] for item in card['phases'] if item['id'] == phase)
        else:
            value = card.get('fields', card)[field]
        segments = value.setdefault('document', {'segments': [
            {'id': self._id(f'{piece.key}:{field}:text'), 'kind': 'text', 'text': value['text'], 'literal': True},
        ]})['segments']
        segments.append({'id': self._id(f'{edge}:{field}'), 'kind': 'reference',
                         'source': self._output(source, port, source.get(port + '_id'))})

    def _reference_uses(self, model: dict, object_keys: list[str]) -> list[dict]:
        """即使缺图，也登记可由用户明确补齐的当前镜头参考。"""
        port = 'image' if model['type'] == 'model.image' else 'subject_image'
        active_ids = {item['id'] for item in model.get('input_bindings', [])}
        uses = []
        for object_key in object_keys:
            description, reference = self.objects[object_key]
            binding_id = self._id(f"edge:{reference['id']}:image:{model['id']}:{port}")
            uses.append({'object_id': description['object_id'], 'model_card_id': model['id'],
                         'binding_id': binding_id, 'active': binding_id in active_ids})
        return uses

    def _production(self, key, sources, evidence, object_keys, *, segment=None, seconds=None, targets=(), excluded=()) -> dict:
        capability = self.args.get('production_capability')
        modality = self.production_modality
        config = {}
        if capability and modality == 'image':
            config['count'] = capability['min_count']
        if capability and modality == 'video':
            ratios = capability['ratios']
            config['ratio'] = segment.ratio if segment else '16:9' if '16:9' in ratios else next(iter(ratios), None)
            minimum, maximum = capability['min_seconds'], capability['max_seconds']
            if segment:
                config['seconds'] = segment.seconds
                if segment.mode:
                    config['resolution'] = segment.resolution
            elif self.args.get('model_aware_production'):
                config = {}
            elif seconds is not None and maximum is not None and (minimum or 0) <= seconds <= maximum:
                config['seconds'] = seconds
        model = self._card(key, f'model.{modality}', sources=[evidence],
                           model_id=self.args.get('production_model_id'), config=config)
        image_targets = {target['card_id']: target['state_id'] for target in targets}
        for source in sources:
            binding_id = self._adopt(source, 'text', model, 'text')
            if modality == 'image' and source['id'] in image_targets:
                model.setdefault('frame_targets', []).append({'binding_id': binding_id, 'state_id': image_targets[source['id']]})
        mode_aware = modality == 'video' and self.args.get('model_aware_production')
        if capability and (not mode_aware or segment and segment.mode == 'subject_reference'):
            port = 'image' if modality == 'image' else 'subject_image'
            available = {row['id'] for row in self.args['objects'] if row.get('image_file_id')} if mode_aware else None
            for object_key in object_keys:
                _, reference = self.objects[object_key]
                if object_key in excluded or (available is not None and object_key not in available):
                    continue
                if (reference.get('image_binding') or reference.get('scene_object_source')) and port in capability['input_ports']:
                    self._adopt(reference, 'image', model, port,
                                subject_name=reference['name'] if modality == 'video' else None)
        return model

    def _story_cards(self, key, shot, shot_id, ordinal):
        prefix = f"第{self.args['scene_number']}场 · " if self.args.get('scene_number') else ''
        visible = shot.visible_result or StoryboardField(state='fact', text=shot.excerpt, excerpt=shot.excerpt)
        source = self._source(visible.excerpt, 'visible_result') if visible.excerpt else self._source(shot.excerpt)
        card = self._card(key, 'direction.shot', sources=[source], shot_id=shot_id, name=f'{prefix}镜头 {ordinal:02d}',
                          visible_result=self._field(visible))
        for field in ('narrative_role', 'estimated_duration'):
            note = getattr(shot, field)
            if not self.production_modality and field == 'narrative_role' and not note:
                note = shot.beat
            if note is None and field == 'estimated_duration' and shot.estimated_seconds is not None:
                note = StoryboardField(state='proposal', text=f'{shot.estimated_seconds} 秒')
            note = note or StoryboardField(state='undecided')
            card[field] = self._field(note)
            if note.excerpt:
                self.index['origins'][card['id']]['sources'].append(self._source(note.excerpt, field))
        cards = [card]
        if self.production_modality and shot.beat:
            beat = self._card(key + ':beat', 'direction.beat', beat_id=self._id(key + ':beat:identity'),
                              name=f'{prefix}节拍 {ordinal:02d}', audience_must_see=self._field(shot.beat),
                              sources=[self._source(shot.beat.excerpt, 'audience_must_see')] if shot.beat.excerpt else [])
            self._adopt(beat, 'beat', card, 'covered_beat', object_id=beat['beat_id'])
            cards.append(beat)
        for object_key in shot.object_ids:
            description = self.objects[object_key][0]
            if description['type'] != 'content.place':
                self._adopt(description, 'object', card, 'participant', object_id=description['object_id'])
        return cards

    def _shot_production(self, key, result, shot, story, plan, designs, executable):
        phase = self.production_modality
        occurrences = {item.id: item for item in shot.occurrences}
        organized = result.production_segments(shot.id)
        cards, models, segments, uses = [], [], [], []
        cursor = source_span(self.args['script_text'], shot.excerpt)[0]
        for ordinal, configuration in enumerate(organized or [None], 1):
            segment = configuration if len(organized) > 1 else None
            occurrence = occurrences.get(configuration.id) if configuration else next(iter(occurrences.values()), None) if len(occurrences) == 1 else None
            conditions = set(shot.condition_ids) | set(occurrence.condition_ids if occurrence else ())
            objects = occurrence.object_ids if occurrence and occurrence.object_ids is not None else shot.object_ids
            excerpt = segment.excerpt if segment else shot.excerpt
            start = self.args['script_text'].find(excerpt, cursor)
            cursor = start + len(excerpt)
            evidence = self._source(excerpt, start=start)
            model_key = key + ':model'
            basis = story[0]
            if segment:
                segment_key = f'{key}:segment:{segment.id}'
                model_key = segment_key + ':model'
                note = StoryboardField(state='fact', text=excerpt, excerpt=excerpt)
                basis = self._card(segment_key + ':basis', 'direction.guidance', name=f'制作片段 {ordinal:02d}',
                                   priority=self._field(note), sources=[{**evidence, 'field_id': 'priority'}])
                cards.append(basis)
                sources = [basis]
            else:
                sources = list(story)
            targets = [self._frame_target(plan.frame(shot.id, target), target.phase_id, designs)
                       for target in shot.frame_targets] if phase == 'image' else []
            target_cards = {item['card_id'] for item in targets}
            pieces = [piece for piece in plan.pieces
                      if piece.key in executable and (piece.design.adoption == 'model' or designs[piece.key]['id'] in target_cards)
                      and piece.scope.applies(shot.id, phase, conditions, occurrence.id if occurrence else None)
                      and (not piece.design.object_id or piece.design.object_id in objects or piece.carries_subject)]
            sources += [designs[piece.key] for piece in pieces]
            continuity_subjects = [piece.design.object_id for piece in pieces if piece.carries_subject]
            objects = list(dict.fromkeys([*objects, *continuity_subjects]))
            model = self._production(model_key, sources, evidence, objects,
                segment=configuration, seconds=shot.estimated_seconds, targets=targets,
                excluded=self.args.get('excluded_production_references', {}).get(shot.id, ()))
            cards.append(model)
            models.append(model['id'])
            uses.extend(self._reference_uses(model, objects))
            if configuration and (segment or shot.planned_frame_mode):
                execution = configuration.model_dump(include={'seconds', 'resolution', 'mode', 'start_state',
                    'end_state', 'cut_reason'}, exclude_none=True) if configuration.mode else {}
                segments.append({**execution, 'id': self._id(f'{key}:segment:{configuration.id}'), 'occurrence_id': configuration.id,
                                 'model_card_id': model['id'], 'basis_card_id': basis['id'],
                                 'object_ids': [self.objects[item][0]['object_id'] for item in objects],
                                 'condition_ids': sorted(conditions)})
        return cards, models, segments, uses

    def _explanations(self, result: SceneStoryboard) -> None:
        """解释以相交的原文范围定位，普通文本的标题不参与语义判断。"""
        text = self.args['script_text']
        offset = self.args.get('source_start') or 0
        notes = [('source_explanation', '原文补充解释', row, row) for row in self.args.get('source_explanations', [])
                 if row.get('kind') != 'normal']
        notes.extend(('note', '拍摄解释', row, row.get('scope') or {}) for row in self.args.get('shooting_notes', [])
                     if row.get('choice') == 'adopt')
        spans = [(shot['shot_id'], source_span(text, draft.excerpt))
                 for shot, draft in zip(self.index['shots'], result.shots, strict=True)]
        for kind, title, row, scope in notes:
            start, end = 0, len(text)
            if scope.get('start') is not None:
                start, end = max(0, scope['start'] - offset), min(end, scope['end'] - offset)
            elif scope.get('excerpt'):
                start = text.find(scope['excerpt'])
                end = start + len(scope['excerpt'])
            if start < 0 or end <= start:
                continue
            source = self._source(text[start:end], start=start)
            card = self._card(f"{kind}:{row['id']}", 'content.text', text=row['text'], sources=[source])
            self.document.setdefault('display_titles', {})['card:' + card['id']] = title
            self.document['groups'][0]['card_ids'].append(card['id'])
            self.index['origins'][card['id']]['applicability'] = {
                'fields': ['text'], 'phase': 'all', 'occurrence_ids': [],
                'shot_ids': [key for key, (left, right) in spans if start < right and left < end],
            }

    def _design_only(self, result: SceneStoryboard) -> CanvasDocument:
        for ordinal, shot in enumerate(result.shots, 1):
            key = f'shot:{shot.id}'
            shot_id = self._id(key + ':identity')
            [card] = self._story_cards(key, shot, shot_id, ordinal)
            group = self._group(key + ':group', card['name'], [card['id']])
            self.index['shots'].append({
                'shot_id': shot_id, 'card_id': card['id'], 'group_id': group, 'model_card_ids': [],
                'object_ids': [self.objects[item][0]['object_id'] for item in shot.object_ids],
                'estimated_seconds': shot.estimated_seconds,
            })
        self._explanations(result)
        return CanvasDocument.model_validate(self.document)

    def build(self, result: SceneStoryboard) -> CanvasDocument:
        """共用卡一份，镜头及制作按顺序编组，实际采用在这里确定。"""
        self._prepare_objects(result.missed_objects)
        if not self.production_modality:
            return self._design_only(result)
        common = self.document['groups'][-1]['card_ids']
        plan = StoryboardDesignPlan(result)
        shot_ids = {shot.id: self._id(f'shot:{shot.id}:identity') for shot in result.shots}
        designs = {piece.key: self._design(piece, shot_ids, result.conditions) for piece in plan.pieces}
        self._connect_designs(plan, designs)
        context = CanvasOutputContext(CanvasDocument.model_validate(self.document))
        executable = {piece.key for piece in plan.pieces
                      if any(note.state in ('fact', 'proposal', 'absent') for note in piece.notes.values())
                      and any(output.source.port_id == 'text' and output.available for output in
                              context.published_outputs(designs[piece.key]['id'], model_outputs={}))}
        shared_designs = [designs[piece.key]['id'] for piece in plan.pieces if len(piece.scope.shots) > 1]
        stack_designs = self.production_modality == 'video'
        if stack_designs:
            self._stack_designs('共享设计', shared_designs)
        else:
            common.extend(shared_designs)
        for ordinal, shot in enumerate(result.shots, 1):
            key = f'shot:{shot.id}'
            story = self._story_cards(key, shot, shot_ids[shot.id], ordinal)
            cards = story + [designs[piece.key] for piece in plan.pieces if piece.scope.shots == (shot.id,)]
            production, models, segments, uses = self._shot_production(key, result, shot, story, plan, designs, executable)
            members = [item['id'] for item in cards + production]
            if stack_designs:
                self._stack_designs(f"{story[0]['name']} · 设计", [item for item in members if item not in models],
                                    shot_ids[shot.id])
                members = models
            group_id = self._group(key + ':group', story[0]['name'], members)
            participants = [self.objects[item][0]['object_id'] for item in shot.object_ids]
            production_objects = [use['object_id'] for use in uses]
            self.index['shots'].append({'shot_id': shot_ids[shot.id], 'card_id': story[0]['id'], 'group_id': group_id,
                                        'object_ids': list(dict.fromkeys([*participants, *production_objects])),
                                        'model_card_ids': models, 'segments': segments, 'reference_uses': uses,
                                        **({'estimated_seconds': shot.estimated_seconds} if self.args.get('model_aware_production') else {})})
        self._explanations(result)
        return CanvasDocument.model_validate(self.document)
