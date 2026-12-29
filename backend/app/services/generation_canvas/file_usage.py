"""Project live card use of persisted canvas files without reading old execution inputs."""

from collections import defaultdict

from app.schemas.generation_canvas import CanvasDocument, ModelCard, NamedImageReferenceCard
from app.services.generation_canvas.current_state import CanvasCurrentState
from app.services.generation_canvas.media_processing import processing_sources, published_videos
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.generation_canvas.saved_media import collect_media_references


def _adopted_input_reasons(compiled):
    reasons = defaultdict(set)
    if video := compiled.video_media:
        for reason, refs in (
            ('first_frame', [video.frames.first]),
            ('last_frame', [video.frames.last]),
            ('key_frame', video.frames.keys),
            ('subject_reference', [item for subject in video.subjects for item in subject.media]),
            ('ordinary_reference', [*video.reference_images, *video.reference_videos, *([video.base_video] if video.base_video else [])]),
        ):
            for media in refs:
                if media is not None:
                    reasons[media.file_id].add(reason)
    for media in compiled.media:
        if media.available and media.file_id:
            for reason in reasons.get(media.file_id) or ('adopted_input',):
                yield media.file_id, reason


async def current_file_usage(db, canvas, file_ids, *, selections=None):
    """Observe one saved document and the same effective media as run precheck."""
    if file_ids is not None and not file_ids:
        return {}
    document = CanvasDocument.model_validate(canvas.document)
    context = CanvasOutputContext(document)
    state = CanvasCurrentState(db, canvas.project_id)
    outputs = await state.current_outputs(canvas, context=context)
    holdings = collect_media_references(document)
    usage = defaultdict(lambda: defaultdict(set))

    def add(file_id, card_id, reason):
        if file_ids is None or file_id in file_ids:
            usage[file_id][card_id].add(reason)

    for card in document.cards:
        reason = 'reference_image' if isinstance(card, NamedImageReferenceCard) else 'card_content'
        for held in holdings.get(card.id, ()):
            if held.position_id:
                add(held.file_id, card.id, 'selection')
                if selections is not None:
                    selections[held.file_id, card.id].append(held)
            else:
                add(held.file_id, card.id, reason)
        if isinstance(card, (ModelCard, NamedImageReferenceCard)) or card.type.startswith('processor.'):
            reason = 'reference_image' if isinstance(card, NamedImageReferenceCard) else 'current_output'
            for item in outputs.get(card.id, ()):
                if item.available:
                    add(item.file_id, card.id, reason)
        if isinstance(card, ModelCard) and context.incoming.get(card.id):
            basis = await state.current_basis(canvas, card.id, outputs, context=context)
            for file_id, input_reason in _adopted_input_reasons(basis.compiled):
                add(file_id, card.id, input_reason)

    if any(card.type.startswith('processor.') for card in document.cards):
        for card, _, snapshot in processing_sources(document, await published_videos(db, document)):
            # 手动选帧只在确认时读取视频，已保存的图片独立可用。
            if not snapshot or card.type == 'processor.pick_frame':
                continue
            # 音轨发布后可独立播放。动态首尾帧和未完成的处理仍依赖当前视频。
            if card.type == 'processor.audio_track' and any(item.available for item in outputs.get(card.id, ())):
                continue
            add(snapshot['source_file_id'], card.id, 'adopted_input')
    return usage
