"""Vidu Q3 官方各创建端点接受的精确型号及参数。"""
from app.core.contracts.model_capabilities import VideoDurationRange, VideoModeDeclaration

RATIOS = ("16:9", "9:16", "1:1", "4:3", "3:4")
FRAME_MODELS = {"viduq3-pro", "viduq3-pro-fast", "viduq3-turbo"}
SUBJECT_MODELS = {"viduq3", "viduq3-turbo", "viduq3-drama"}
REFERENCE_MODELS = SUBJECT_MODELS | {"viduq3-mix", "viduq3-ad"}
Q3_MODELS = FRAME_MODELS | REFERENCE_MODELS


def official_modes(model: str) -> dict[str, VideoModeDeclaration]:
    """Return fresh declarations so model overrides never mutate the documented limits."""
    modes = {}
    drama = model == "viduq3-drama"
    resolutions = ("720p", "1080p") if model in {"viduq3-mix", "viduq3-ad", "viduq3-drama", "viduq3-pro-fast"} else ("540p", "720p", "1080p")

    def add(mode, low, high, ratios, limit, audio=True):
        modes[mode] = VideoModeDeclaration(supported=True, ratios=list(ratios),
            duration_by_resolution={r: VideoDurationRange(min_seconds=low, max_seconds=high) for r in resolutions},
            max_references=limit, reference_kinds=["image"] if limit else [],
            native_audio_output=True, audio_switch=audio)

    if model in FRAME_MODELS:
        if model != "viduq3-pro-fast":
            add("text_to_video", 1, 16, RATIOS, 0)
        add("first_frame", 1, 16, ("auto",), 1)
        add("first_last_frames", 1, 16, ("auto",), 2)
    ratios = ("16:9", "9:16", "auto") if drama else (*RATIOS, "auto")
    if model in REFERENCE_MODELS:
        add("reference_images", 2 if drama else 3, 16 if drama or model == "viduq3" else 15,
            ratios, 7, audio=model in {"viduq3", "viduq3-drama"})
    if model in SUBJECT_MODELS:
        add("subject_reference", 2 if drama else 3, 16, ratios, 21)
    return modes
