"""Compile grounded prose only after the final production units have been assembled."""
import hashlib
import json
import re

from app.core.contracts.directing.storyboard_prompt import GeneratedVideoPrompt, StoryboardPromptOutput, StoryboardPromptPlacements
from app.schemas.generation_canvas import CanvasDocument, PromptDocument, VideoModelCard
from app.services.directing.errors import DirectingOutputError
from app.services.directing.storyboard_review import invoke_storyboard_json


def prompt_units(checkpoint):
    """Public review evidence includes the exact editable text and attachment plan."""
    document = CanvasDocument.model_validate(checkpoint['document'])
    notes = checkpoint.get('production_notes', {})
    return [{'card_id': card.id, 'prompt': card.prompt.model_dump(mode='json'),
             'adopted_design_keys': [row['card']['id'] for row in notes.get(card.id, [])],
             'generated_prompt': card.generated_prompt.model_dump(mode='json'),
             'inputs': writing_inputs(document, card, {'script_text': '', 'mode': document.storyboard.mode if document.storyboard else 'complete'}, notes)}
            for card in document.cards if isinstance(card, VideoModelCard) and card.generated_prompt]


def writing_inputs(document, card, args, notes):
    """Offer actual adopted identities, including references awaiting their media output."""
    cards = {row.id: row for row in document.cards}
    designs, references = notes.get(card.id, []), []
    for binding in card.input_bindings:
        source = cards.get(binding.source.card_id)
        if source is None:
            continue
        row = {'binding_id': binding.id, 'card': source.model_dump(mode='json'),
               'input_port': binding.input_port, 'subject_name': binding.subject_name}
        references.append(row)
    unit = next((shot.model_dump(mode='json') for shot in document.storyboard.shots if card.id in shot.model_card_ids), None) if document.storyboard else None
    segment = next((item for item in (unit or {}).get('segments', []) if item['model_card_id'] == card.id), None)
    continuity = {}
    if unit:
        shot = cards[unit['card_id']]
        continuity['shot_intent'] = shot.model_dump(mode='json', include={'visible_result', 'narrative_role', 'estimated_duration'})
    if segment and unit:
        ordered = unit['model_card_ids']
        index = ordered.index(card.id)
        continuity.update(segment_number=index + 1, segment_count=len(ordered))
        if index and isinstance(previous := cards.get(ordered[index - 1]), VideoModelCard):
            continuity['previous_segment_text'] = '\n'.join(part.text for part in previous.prompt.segments if part.kind == 'text')
        unit['segments'] = [segment]
        unit['object_ids'] = segment['object_ids']
        unit['model_card_ids'] = [card.id]
        if 'reference_uses' in unit:
            unit['reference_uses'] = [use for use in unit['reference_uses'] if use['model_card_id'] == card.id]
    origin = document.storyboard.origins.get(card.id) if unit else None
    source = origin.sources[0] if origin and origin.sources else None
    excerpt = source.excerpt if source else ''
    offset = 0 if document.fixed_source and document.fixed_source.whole_chapter else args.get('source_start') or 0
    relevant = []
    for note in args.get('shooting_notes', []):
        if note.get('target_member_ids') and (not unit or not set(note['target_member_ids']).intersection(unit['object_ids'])):
            continue
        if note.get('last_shot_only') and (not unit or card.id != document.storyboard.shots[-1].model_card_ids[-1]):
            continue
        if scope := note.get('scope'):
            if not source or source.start is None or source.end is None:
                continue
            if scope['end'] <= source.start + offset or scope['start'] >= source.end + offset:
                continue
        relevant.append(note)
    return {'prompt_unit': {'card_id': card.id, 'shot': unit, 'segment': segment, **continuity, **({'excerpt': excerpt} if excerpt else {})},
            'script_text': excerpt or args['script_text'],
            **({'shooting_notes': relevant} if relevant else {}),
            'designs': designs, 'references': references, 'config': card.config.model_dump(mode='json'), 'mode': args['mode'],
            'correction_notes': args.get('structure_resume', {}).get('correction_notes', args.get('correction_notes', ''))}


def _writer_inputs(inputs):
    offered = dict(inputs)
    if shot := inputs.get('prompt_unit', {}).get('shot'):
        # Reference planning also contains unavailable assets and bindings belonging to other units.
        offered['prompt_unit'] = {**inputs['prompt_unit'], 'shot': {
            key: value for key, value in shot.items() if key not in ('reference_uses', 'reference_overrides')}}
    return offered


def input_identity(inputs, generated=None):
    """Only changes to incorporated content invalidate fixed prose, not attachment edits."""
    inputs = json.loads(json.dumps(_writer_inputs(inputs)))
    attached = {row['card_id'] for row in (generated or {}).get('designs', []) if row['placement'] in ('before', 'after')}
    for row in [*inputs['designs'], *inputs['references']]:
        row['card'].pop('sources', None)
        if row['card']['id'] in attached:
            row['card'] = {'id': row['card']['id'], 'type': row['card']['type']}
    return hashlib.sha256(json.dumps(inputs, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def write_video_prompt(llm, inputs, guidance=''):
    """Write the unit once and validate placement of every adopted design."""
    # Locally scoped labels keep the writer from having to transcribe UUIDs.
    offered = _writer_inputs(inputs)
    binding_ids, card_ids = {}, {}
    for group in ('designs', 'references'):
        offered[group] = []
        for row in inputs.get(group, []):
            binding = binding_ids.setdefault(row['binding_id'], f'input-{len(binding_ids) + 1}')
            card = card_ids.setdefault(row['card']['id'], f'card-{len(card_ids) + 1}')
            offered[group].append({**row, 'binding_id': binding, 'card': {**row['card'], 'id': card}})
    if 'current_prompt' in inputs:
        offered['current_prompt'] = [
            {'kind': 'text', 'text': part['text']} if part['kind'] == 'text'
            else {'kind': 'reference', 'binding_id': binding_ids[part['binding_id']]}
            for part in inputs['current_prompt']
            if part['kind'] == 'text' or part.get('binding_id') in binding_ids]
    result = invoke_storyboard_json(llm, offered, StoryboardPromptOutput,
        f'{guidance}\n'
        '编写此视频单元的设计性提示词，原文仅为事实依据，结合设计编写可执行的动作、表演、对白与镜头描述，不能照抄原文或仅排列引用。'
        'mode 为 faithful 时不新增原文之外的事实或动作，只组织已提供设计。仅编写 prompt_unit 所属单元，不将其他镜头动作带入。reference 片段只能选用本次 designs 或 references 行首的 input-N；references 为空时人物和道具只写名称。人物素材引用以 reference 片段插入句中，不自行编造素材或名称映射。'
        '沿用本镜称呼和遮挡，参考仅用于本段可见部分，不能借形象、素材名或后文提前揭示面貌、隐藏道具或结局。'
        'shooting_notes 为全场创作者拍摄说明，仅采用属于本段的要求。写清本段的起始姿态、机位、取景范围和结束姿态。'
        '每个运镜阶段统一取景表述，保留指定的景别变化和焦距。按该阶段画幅写可见动作；未指定景别时直接写画面边界和主体相对位置，省略未指定的术语和参数。'
        '动作发生不等于局部细节必须入画。用画内可见的变化表现动作，省略原文和设计未要求的局部特写。'
        '原文已明确的动作必须保留实际动作及其结果。画幅看不到脚时，仍写明走动或迈步，用画内的身体位置变化表现，不能用倾身代替位移。'
        '跨镜接触或持物状态以原文和既有设计为准。没有依据指定左右手时沿用“一只手”或“同一只手”，不自行指定。'
        '同镜分段按 segment_number / segment_count 定位。继承 previous_segment_text 的收尾姿态、机位与取景，'
        '按本段 excerpt 安排动作与声音的时点，结合本单元采用的声音设计；已结束的事件不可再演。'
        'designs 必须逐一列出输入 designs 的 card.id，不重不漏。body 表示已融合到文字，不再追加；reference 表示按此位置写入设计原文且不重复转述；before/after 表示写入正文开头或结尾。对白、声音和运镜的时点要融入对应动作。'
        '动作、节拍、事件、表演、站位、活动、对白、运镜默认融入正文；整体风格、摄影机、灯光、情境、锚点、叙事、环境默认前置；规则、事实、创作控制、指导、验收默认后置。'
        '具体阶段、动作、目标画面优先于类型，焦点、构图、连续性、声音按实际作用判断；制作片段指导融入正文。保留未定和适用范围。'
        '原文或拍摄说明未限定全部声音时，不自行写“只有这些声音”。保留明确的禁声与静默要求。'
        '局部修正以 current_prompt 的原文和内联引用为底稿，只修改 review_findings 指出的矛盾，保留其余动作、时序和声画要求。'
        '调整取景时，保留原文的动作种类、数量和发生顺序；画幅里的可见线索不能取代实际动作。'
        '若取景名称与明确的可见范围矛盾，先保留创作者和已采用设计的约束，统一相关表述，避免再叠加一个景别名称。'
        '参考 creator_opinion，排除 rejected_approaches。segments 仅含可拍摄的提示词与引用，省略面向用户的来源说明和取舍说明。'
        '只返回 JSON。', '视频提示词生成结果无效，请重试提示词生成', response_label='提示词响应')
    assert isinstance(result, StoryboardPromptOutput)
    if any(part.kind == 'text' and re.search(r'(?<!\\)@', part.text) for part in result.segments):
        raise DirectingOutputError('提示词中的 @ 引用尚未绑定，请重试提示词生成')
    bindings = {row['binding_id']: row for row in [*offered['designs'], *offered['references']]}
    expected = {row['card']['id'] for row in offered['designs']}
    placements = {row.card_id: row.placement for row in result.designs}
    references = {part.binding_id for part in result.segments if part.kind == 'reference'}
    if (not placements.keys() <= expected or len(placements) != len(result.designs)
            or not references <= bindings.keys()
            or not any(part.kind == 'text' and part.text.strip() for part in result.segments)):
        raise DirectingOutputError('视频提示词包含缺失设计、无效引用或空正文，请重试提示词生成')
    if missing := expected - placements.keys():
        correction = invoke_storyboard_json(llm, {
            'segments': [part.model_dump() for part in result.segments],
            'missing_designs': [row for row in offered['designs'] if row['card']['id'] in missing],
        }, StoryboardPromptPlacements,
            '这份提示词正文已生成。只补齐 missing_designs 的采用方式，每个 card.id 恰好一次。'
            '已融入正文选 body，已有绑定引用选 reference，其余按实际设计选择 before 或 after。不得重写正文。',
            '提示词缺少的设计采用方式未能补齐')
        assert isinstance(correction, StoryboardPromptPlacements)
        additions = {row.card_id: row.placement for row in correction.designs}
        if additions.keys() != missing or len(additions) != len(correction.designs):
            raise DirectingOutputError('提示词缺少的设计采用方式未能补齐')
        result.designs.extend(correction.designs)
        placements.update(additions)
    for binding_id in references:
        source_id = bindings[binding_id]['card']['id']
        if source_id in placements and placements[source_id] != 'reference':
            raise DirectingOutputError('正文设计引用与附加方式冲突，请重试提示词生成')
    for source_id, placement in placements.items():
        if placement == 'reference' and not any(bindings[key]['card']['id'] == source_id for key in references):
            raise DirectingOutputError('设计声明正文引用但没有引用片段，请重试提示词生成')
    original_bindings = {label: key for key, label in binding_ids.items()}
    original_cards = {label: key for key, label in card_ids.items()}
    for part in result.segments:
        if part.kind == 'reference':
            part.binding_id = original_bindings[part.binding_id]
    for design in result.designs:
        design.card_id = original_cards[design.card_id]
    return result


def apply_video_prompt(card, result, designs):
    """将本段设计一次性写入可编辑正文，只有真实素材保留动态绑定。"""
    text = {row['card']['id']: row['card']['text'] for row in designs}
    bindings = {row['binding_id']: row['card']['text'] for row in designs}
    placements = {row.card_id: row.placement for row in result.designs}
    segments = []

    def literal(value):
        segments.append({'id': f'{card.id}-{len(segments)}', 'kind': 'text', 'text': value})

    for key, value in text.items():
        if placements[key] == 'before':
            literal(value + '\n')
    for part in result.segments:
        if part.kind == 'text':
            literal(part.text)
        elif part.binding_id in bindings:
            literal(bindings[part.binding_id])
        else:
            segments.append({'id': f'{card.id}-{len(segments)}', 'kind': 'reference', 'binding_id': part.binding_id})
    for key, value in text.items():
        if placements[key] == 'after':
            literal('\n' + value)
    card.prompt = PromptDocument.model_validate({'segments': segments})
    card.generated_prompt = GeneratedVideoPrompt()
