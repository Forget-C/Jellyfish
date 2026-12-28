"""核对分镜语义并组装共同画布；不分配运行或写文档。"""

import re
from functools import lru_cache
from uuid import NAMESPACE_URL, uuid5

from pydantic import ValidationError

from app.core.contracts.directing.scene_storyboard import MAX_SCENE_DESIGNS, MAX_SHOT_DESIGNS, SceneStoryboard, StoryboardField
from app.schemas.generation_canvas import CanvasDocument, CanvasModelCapability
from app.services.generation_canvas.capabilities import video_timing
from app.services.directing.storyboard_scope import (
    REQUIRED_SUBJECTS, SUBJECT_TOPICS, StoryboardDesignPlan, has_production_reference, shot_spans, source_span,
)
from app.services.directing.storyboard_fields import DESIGN_FIELDS
from app.services.generation_canvas.prompt_basis import capture_basis, production_scope

STORYBOARD_KIND = 'directing_storyboard'


def _action_wording(text: str) -> str:
    """只交换处置句中的动词与宾语，保留人物、方向和所有修饰语。"""
    text = text.strip().rstrip('。')
    match = re.fullmatch(r'([^把将，。！？、；\s]+)[把将](\w+)(收回|伸出|举起|放下|拿起|推开|拉开|转向|移开|抓住)', text)
    if not match:
        return text
    subject, target, action = match.groups()
    return subject + action + target


def _creative_design(note: StoryboardField, args: dict) -> bool:
    """仅在无额外约束时重分类独立的拍摄术语，拒绝混合剧情或动作。"""
    if note.purpose != 'design' or args.get('source_explanations') or args.get('continuity'):
        return False
    if any(item.get('choice') != 'delegate' for item in args.get('shooting_notes') or []):
        return False
    if re.search(r'固定|机位|运镜|镜头|跟拍|推镜|拉镜|摇镜|移镜|俯拍|仰拍|角度|灯光|构图|静止|锁定|禁止|不得|不许', args['script_text']):
        return False
    return bool(re.fullmatch(r'(?:(?:低角度|高角度|平视|俯视|仰视)?(?:跟拍|跟镜|推镜|拉镜|摇镜|移镜|固定机位)'
                             r'|(?:柔光|侧光|逆光|顶光|三分法构图|居中构图|对称构图))[。.]?', note.text))


def _validate_field(note: StoryboardField, args: dict, shot_span: tuple[int, int]) -> None:
    """两模式均要求原文事实可核实，只有完整模式允许标记创作提议。"""
    text = args['script_text']
    complete = args['mode'] == 'complete'
    if note.excerpt:
        local = text[slice(*shot_span)]
        try:
            start, end = source_span(local, note.excerpt)
        except ValueError as error:
            if note.excerpt in text and note.excerpt not in local:
                raise ValueError('设计字段出处不属于当前镜头') from error
            raise
        note.excerpt = local[start:end]
        if note.state == 'fact' and note.text and note.text not in note.excerpt:
            try:
                start, end = source_span(note.excerpt, note.text)
            except ValueError as error:
                if complete and _creative_design(note, args):
                    note.state = 'proposal'
                    return
                if _action_wording(note.text) != _action_wording(note.excerpt):
                    raise ValueError('原文事实必须逐字来自已核对原文') from error
                note.text = note.excerpt
            else:
                note.text = note.excerpt[start:end]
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
    """分镜任务沿用稳定的业务字段，不从画布反推可用设计。"""
    return {kind: list(fields) for kind, fields in DESIGN_FIELDS.items()}


def storyboard_design_inputs(args: dict) -> dict:
    """Expose only frozen evidence and the shared design vocabulary to the model."""
    inputs = {'mode': args['mode'], 'script_text': args['script_text'],
            'objects': [{key: item[key] for key in ('id', 'kind', 'name', 'excerpt', 'story_id', 'description',
                                                       'appearance_id', 'appearance_name', 'appearance_description',
                                                       'manual_scene_id', 'span') if key in item}
                        for item in args['objects']],
            'source_explanations': args.get('source_explanations', []), 'source_start': args.get('source_start'),
            'shooting_notes': args.get('shooting_notes', []), 'supported_design_fields': storyboard_design_fields(),
            'subject_topics': sorted(SUBJECT_TOPICS), 'required_subject_topics': sorted(REQUIRED_SUBJECTS)}
    for item in inputs['objects']:
        if item.get('story_id') in args.get('unrevealed_names', {}):
            item.pop('appearance_name', None)
            item.pop('appearance_description', None)
    for key in ('related_scenes', 'chapter_clues', 'original_shots'):
        if args.get(key):
            inputs[key] = args[key]
    if args.get('continuity'):
        inputs['continuity'] = args['continuity']
    capability = args.get('production_capability') or {}
    if capability.get('modality') == 'video':
        inputs['video_timing'] = video_timing(CanvasModelCapability.model_validate(capability))
        inputs['prepared_reference_ids'] = [item['id'] for item in args['objects'] if has_production_reference(item)]
    return inputs


class AmbiguousShotIdentity(ValueError):
    """多个镜头共用身份，无法把修正绑定到原草案。"""


def validate_storyboard(result: SceneStoryboard, args: dict) -> None:
    """在模型纠错周期内拒绝无出处、非法身份与无法表达的字段。"""
    from app.output_tracing import validation
    with validation("SceneStoryboard", fields=("shots", "designs", "excerpt", "object_ids", "fields", "occurrences")):
        _validate_storyboard(result, args)


def _validate_storyboard(result, args):
    source = args['script_text']
    complete = args['mode'] == 'complete'
    objects = {item['id']: item['kind'] for item in args['objects']}
    object_sources = {(item['kind'], item['name'], item['excerpt'], None) for item in args['objects']}
    errors = []
    unrevealed = {name for names in args.get('unrevealed_names', {}).values() for name in names}

    def report(path, error):
        errors.append({'type': 'value_error', 'loc': path, 'ctx': {'error': ValueError(error)}})

    def check_field(field, path, span):
        if field.text and any(name in field.text for name in unrevealed):
            report(path, '镜头提前揭示后场称呼，请沿用本场称呼及遮挡')
        if span is None and field.excerpt:
            return
        try:
            _validate_field(field, args, span)
        except ValueError as error:
            report(path, error)

    for index, item in enumerate(result.missed_objects):
        try:
            item.excerpt = source[slice(*source_span(source, item.excerpt))]
        except ValueError as error:
            report(('missed_objects', index, 'excerpt'), error)
        source_key = (item.kind, item.name, item.excerpt, item.appearance)
        if source_key in object_sources:
            raise ValueError('同名同类型对象出处已存在，必须使用现有对象身份')
        if item.id in objects:
            raise ValueError('补漏对象身份不能重复或覆盖已准备对象')
        if item.name not in item.excerpt:
            report(('missed_objects', index, 'name'), '补漏对象名称必须来自原文')
        objects[item.id] = item.kind
        object_sources.add(source_key)
    catalog = storyboard_design_fields()
    shot_ids, occurrence_ids, last = set(), set(), 0
    if not complete and any(value not in source for value in result.conditions.values()):
        raise ValueError('忠实提取的条件须逐字来自原文')
    if originals := args.get('original_shots'):
        if [shot.excerpt for shot in result.shots] != originals:
            raise ValueError('沿用原稿必须逐镜保留原镜号、镜数、顺序和完整摘录')
        # 只采用明确标注的镜头时长，动作中的停顿和切点不等于整镜时长。
        for shot in result.shots:
            timing = re.search(r'(?:时长\s*[:：]?\s*|^(?:镜(?:头)?\s*[\d-]+[A-Za-z]?|第\d+镜)[\s｜|（(：:]+)(\d{1,3})\s*(?:秒|[sS]\b)',
                               shot.excerpt)
            if timing and 0 < int(timing[1]) <= 600:
                shot.estimated_seconds = int(timing[1])
                shot.estimated_duration = StoryboardField(state='fact', text=timing[0], excerpt=timing[0])
    spans = shot_spans(result.shots, args, report=report)
    ordered = list(enumerate(result.shots))
    if args.get('allow_shot_reorder'):
        ordered.sort(key=lambda row: spans[row[1].id] or (len(source), len(source)))
    for index, shot in ordered:
        path = ('shots', index)
        span = spans[shot.id]
        if shot.id in shot_ids:
            raise AmbiguousShotIdentity('镜头身份必须唯一')
        shot_ids.add(shot.id)
        if span:
            shot.excerpt = source[slice(*span)]
            if span[0] < last:
                report((*path, 'excerpt'), '镜头身份必须唯一并按原文顺序排列，范围不得重叠')
            last = max(last, span[1])
        if len(shot.object_ids) != len(set(shot.object_ids)) or any(item not in objects for item in shot.object_ids):
            report((*path, 'object_ids'), '镜头参与对象必须明确存在且不可重复')
        for key in ('narrative_role', 'visible_result', 'estimated_duration', 'beat'):
            if field := getattr(shot, key):
                if field.scope or field.dependencies:
                    report((*path, key), '镜头与节拍基本字段须保留唯一故事身份，复杂设计另列')
                check_field(field, (*path, key), span)
        if shot.estimated_seconds is not None and not complete and (
                not shot.estimated_duration or shot.estimated_duration.state != 'fact'):
            raise ValueError('忠实提取的预计时长必须有原文明示证据')
        try:
            _validate_occurrences(shot, result.conditions, occurrence_ids)
        except ValueError as error:
            report((*path, 'occurrences'), error)
    design_rows = [(('designs',), None, result.designs)] + [
        (('shots', index, 'designs'), shot, shot.designs) for index, shot in enumerate(result.shots)]
    for path, owner, designs in design_rows:
        span = spans[owner.id] if owner else (0, len(source))
        for index, design in enumerate(designs):
            try:
                _validate_design(design, catalog)
            except ValueError as error:
                report((*path, index), error)
            for key, field in design.fields.items():
                check_field(field, (*path, index, 'fields', key), span)
            if issue := _design_subject_issue(design, objects):
                report((*path, index, 'object_id'), issue)
    if errors:
        raise ValidationError.from_exception_data('SceneStoryboard', errors)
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
        kind = design.topic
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
                  for note in design.fields.values()
                  for dep in note.dependencies}
    reserved = references | {design.id for design in designs}
    for group, limit in groups:
        for design in list(group):
            if design.topic not in catalog or set(design.fields) <= set(catalog[design.topic]):
                continue
            if design.id in references or design.object_id:
                continue
            parts = _catalog_field_groups(design, catalog)
            if not parts or len(group) + len(parts) - 1 > limit:
                continue
            primary = design.topic if design.topic in parts else next(iter(parts))
            ids = {kind: f'{design.id}.{kind}' for kind in parts if kind != primary}
            if any(key in reserved or len(key) > 64 for key in ids.values()):
                continue
            reserved.update(ids.values())
            for kind, key in ids.items():
                group.append(design.model_copy(update={'id': key, 'topic': kind, 'fields': parts[kind]}))
            design.topic, design.fields = primary, parts[primary]


def _validate_design(design, catalog) -> None:
    if design.topic not in catalog:
        raise ValueError(f'设计 {design.id} 使用了未知分镜主题 {design.topic}')
    misplaced = sorted(set(design.fields) - set(catalog[design.topic]))
    if misplaced:
        owners = [f"{key}（{', '.join(kind for kind, fields in catalog.items() if key in fields) or '目录无此字段'}）"
                  for key in misplaced]
        raise ValueError(f"设计 {design.id} 的 {design.topic} 不能使用以下字段：{'、'.join(owners)}。")
    if not design.fields:
        raise ValueError(f'设计 {design.id} 的 {design.topic} 缺少字段')


def _design_subject_issue(design, objects) -> str | None:
    """区分设计主体与镜头参与对象，为一次模型纠错提供可执行的原因。"""
    if design.object_id:
        if design.topic not in SUBJECT_TOPICS:
            return f'{design.topic} 不接受设计主体。省略 object_id，保留设计正文和真实镜头参与对象。'
        if design.object_id not in objects:
            return '设计主体未登记。引用真实参与对象的已准备 ID 或有原文证据的补漏 ID。'
        if objects[design.object_id] == 'scene':
            return '场所可以是镜头参与对象，但不能作为此主题的设计主体。使用实际参与的人物或道具 ID。'
    elif design.topic in REQUIRED_SUBJECTS and any(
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
        self.spans = {}
        self.objects = {}
        self.production_notes = {}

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

    def _card(self, key: str, card_type: str, *, sources: list[dict] | None = None,
              manual_scene_id: str | None = None, **fields) -> dict:
        card = {'id': self._id(f'{key}:{card_type}'), 'type': card_type, **fields}
        self.document['cards'].append(card)
        self.index['origins'][card['id']] = {'semantic_key': key, 'sources': sources or []}
        if manual_scene_id:
            self.index['origins'][card['id']]['manual_scene_ids'] = [manual_scene_id]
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
            manual = row.get('manual_scene_id')
            span = row.get('span') if manual else None
            sources = [] if manual and not row['excerpt'] else [
                self._source(row['excerpt'], start=span['start'] if span else None)]
            origin = {'sources': sources, 'manual_scene_id': manual}
            key = f'object:{object_id}'
            description = self._card(key, f'content.{category}', **origin, name=distinct_name,
                                     object_id=object_id, text=row['excerpt'] or row.get('description') or name)
            reference = self._card(key + ':ref', f'reference.{category}', **origin, type_version=2,
                                   name=distinct_name, name_binding=self._output(description, 'object', object_id))
            self._edge(description, 'object', reference, 'name')
            members += [description['id'], reference['id']]
            # 新角色卡只保留身份，不建立对旧角色相册的动态选图。
            if category != 'character' and self.args.get('scene_object_sequence_id') and 'semantic_id' not in row:
                reference['scene_object_source'] = {'sequence_id': self.args['scene_object_sequence_id'], 'object_id': object_id}
            elif file_id := row.get('image_file_id'):
                image = self._card(key + ':image', 'content.image', file_id=file_id, **origin)
                self._edge(image, 'image', reference, 'image_source')
                reference['image_binding'] = {'file_id': file_id, 'source': self._output(image, 'image')}
                members.append(image['id'])
            self.index['objects'].append({'object_id': object_id, 'description_card_id': description['id'],
                                          'reference_card_id': reference['id'],
                                          'origin': 'missed' if 'semantic_id' in row else 'prepared'})
            self.objects[row.get('semantic_id', object_id)] = (description, reference)
        common = next((group for group in self.document['groups'] if group['id'] == self._id('common')), None)
        if common:
            common['card_ids'].extend(members[1:])
        else:
            self._group('common', '原文与共享对象', members)

    def append_confirmed(self) -> CanvasDocument:
        """交付时仅为已确认但未授权续修的补漏建卡，不修改任何镜头或制作片段。"""
        self.document['storyboard'] = self.index = self.baseline.storyboard.model_dump()
        self._prepare_objects([])
        return CanvasDocument.model_validate(self.document)

    @staticmethod
    def _field(note: StoryboardField) -> dict:
        """标记显式提取编辑策略；作者变化不覆盖状态、用途或证据。"""
        return {'text': note.text, 'state': note.state, 'purpose': note.purpose, 'authorship': 'model',
                'source_locator': note.excerpt, 'extraction_context': 'storyboard', 'extraction_reason': note.reason or None,
                'metadata_fields': ['state', 'purpose', 'source_locator']}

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

    def _production(self, key, evidence, object_keys, *, segment=None, seconds=None, excluded=()) -> dict:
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
        mode_aware = modality == 'video' and self.args.get('model_aware_production')
        if capability and (not mode_aware or segment and segment.mode == 'subject_reference'):
            port = 'image' if modality == 'image' else 'subject_image'
            available = {row['id'] for row in self.args['objects'] if has_production_reference(row)} if mode_aware else None
            for object_key in object_keys:
                _, reference = self.objects[object_key]
                if object_key in excluded or (available is not None and object_key not in available):
                    continue
                if (reference.get('image_binding') or reference.get('scene_object_source')) and port in capability['input_ports']:
                    self._adopt(reference, 'image', model, port,
                                subject_name=reference['name'] if modality == 'video' else None)
        return model

    def _story_card(self, key, shot, shot_id, ordinal):
        prefix = f"第{self.args['scene_number']}场 · " if self.args.get('scene_number') else ''
        visible = shot.visible_result or StoryboardField(state='fact', text=shot.excerpt, excerpt=shot.excerpt)
        offset = self.spans[shot.id][0]

        def field_source(excerpt, field):
            start = source_span(shot.excerpt, excerpt)[0]
            return self._source(excerpt, field, start=offset + start)

        source = field_source(visible.excerpt, 'visible_result') if visible.excerpt else self._source(shot.excerpt, start=offset)
        card = self._card(key, 'direction.shot', sources=[source], shot_id=shot_id, name=f'{prefix}镜头 {ordinal:02d}',
                          visible_result=self._field(visible))
        for field in ('narrative_role', 'estimated_duration'):
            note = getattr(shot, field)
            if field == 'narrative_role' and not note:
                note = shot.beat
            if note is None and field == 'estimated_duration' and shot.estimated_seconds is not None:
                note = StoryboardField(state='proposal', text=f'{shot.estimated_seconds} 秒')
            note = note or StoryboardField(state='undecided')
            card[field] = self._field(note)
            if note.excerpt:
                self.index['origins'][card['id']]['sources'].append(field_source(note.excerpt, field))
        for object_key in shot.object_ids:
            description = self.objects[object_key][0]
            if description['type'] != 'content.place':
                self._adopt(description, 'object', card, 'participant', object_id=description['object_id'])
        return card

    def _shot_production(self, key, result, shot, story, plan):
        phase = self.production_modality
        occurrences = {item.id: item for item in shot.occurrences}
        organized = result.production_segments(shot.id)
        models, segments, uses = [], [], []
        cursor = self.spans[shot.id][0]
        for configuration in organized or [None]:
            split = len(organized) > 1
            occurrence = occurrences.get(configuration.id) if configuration else next(iter(occurrences.values()), None) if len(occurrences) == 1 else None
            conditions = set(shot.condition_ids) | set(occurrence.condition_ids if occurrence else ())
            objects = occurrence.object_ids if occurrence and occurrence.object_ids is not None else shot.object_ids
            excerpt = configuration.excerpt if split else shot.excerpt
            start = self.args['script_text'].find(excerpt, cursor)
            cursor = start + len(excerpt)
            evidence = self._source(excerpt, start=start)
            model_key = (f'{key}:segment:{configuration.id}' if split else key) + ':model'
            notes, subjects = plan.production_notes(shot, phase, objects, conditions, occurrence, self.objects)
            objects = list(dict.fromkeys([*objects, *subjects]))
            model = self._production(model_key, evidence, objects,
                segment=configuration, seconds=shot.estimated_seconds,
                excluded=self.args.get('excluded_production_references', {}).get(shot.id, ()))
            if phase == 'image':
                visible = story['visible_result']['text'].strip() or excerpt
                lines = list(dict.fromkeys([visible, *(row['card']['text'] for row in notes)]))
                model['prompt'] = {'segments': [{'kind': 'text', 'id': self._id(model_key + ':body'),
                                                  'text': '\n'.join(lines)}]}
            else:
                self.production_notes[model['id']] = notes
            models.append(model['id'])
            uses.extend(self._reference_uses(model, objects))
            if configuration and (split or shot.planned_frame_mode or configuration.mode):
                execution = configuration.model_dump(include={'seconds', 'resolution', 'mode', 'start_state',
                    'end_state', 'cut_reason'}, exclude_none=True)
                segments.append({**execution, 'id': self._id(f'{key}:segment:{configuration.id}'), 'occurrence_id': configuration.id,
                                 'model_card_id': model['id'], 'basis_card_id': story['id'],
                                 'object_ids': [self.objects[item][0]['object_id'] for item in objects],
                                 'condition_ids': sorted(conditions)})
        return models, segments, uses

    def _explanations(self, result: SceneStoryboard) -> None:
        """解释以相交的原文范围定位，普通文本的标题不参与语义判断。"""
        text = self.args['script_text']
        offset = self.args.get('source_start') or 0
        notes = [('source_explanation', '原文补充解释', row, row) for row in self.args.get('source_explanations', [])
                 if row.get('kind') != 'normal']
        # 章节交付时统一合并跨场拍摄解释。
        if not self.baseline.fixed_source.whole_chapter:
            notes.extend(('note', '拍摄解释', row, row.get('scope') or {}) for row in self.args.get('shooting_notes', [])
                         if row.get('choice') == 'adopt')
        spans = [(shot['shot_id'], self.spans[draft.id])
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

    def build(self, result: SceneStoryboard) -> CanvasDocument:
        """制作方案沿用同一组镜头，只有已选制作模型时才生成制作卡。"""
        self.spans = shot_spans(result.shots, self.args)
        self._prepare_objects(result.missed_objects)
        plan = StoryboardDesignPlan(result) if self.production_modality else None
        for ordinal, shot in enumerate(result.shots, 1):
            key = f'shot:{shot.id}'
            shot_id = self._id(key + ':identity')
            story = self._story_card(key, shot, shot_id, ordinal)
            models, segments, uses = self._shot_production(key, result, shot, story, plan) if plan else ([], [], [])
            role = 'image' if self.production_modality == 'image' else 'segment'
            story['productions'] = [{'model_card_id': model, 'role': role} for model in models]
            group = self._group(key + ':group', story['name'], [story['id'], *models])
            participants = [self.objects[item][0]['object_id'] for item in shot.object_ids]
            self.index['shots'].append({
                'shot_id': shot_id, 'card_id': story['id'], 'group_id': group, 'model_card_ids': models,
                'object_ids': list(dict.fromkeys([*participants, *(use['object_id'] for use in uses)])),
                'segments': segments, 'reference_uses': uses, 'estimated_seconds': shot.estimated_seconds,
            })
        self._explanations(result)
        # 保留镜头索引中的稳定身份，单卡不需要可视外壳。
        self.document['groups'] = [group for group in self.document['groups'] if len(group['card_ids']) > 1]
        document = CanvasDocument.model_validate(self.document)
        record_production_basis(document)
        return document


def record_production_basis(document: CanvasDocument) -> None:
    """以最终交付的场次、镜头及实际使用的对象身份记录创作依据。"""
    cards = {card.id: card for card in document.cards}
    for shot in document.storyboard.shots:
        for model_id in shot.model_card_ids:
            model = cards[model_id]
            scope = production_scope(document, [model_id], '')
            sources = [key for key, item in scope.items() if item['kind'] in (
                'shot_intent', 'scene', 'original', 'source_explanation', 'shooting_note', 'participant')]
            sources.extend(binding.source.card_id for binding in model.input_bindings)
            model.prompt_basis = capture_basis(document, model, sources)
