"""视频 adapter 的请求映射事实；画布策略、能力覆盖和诊断由调用方负责。"""
from app.core.contracts.provider import ProviderKey
from app.core.contracts.provider_media import ProviderVideoFrames
from app.core.contracts.video_generation import VideoAdapterUsage, VideoFrameRole, _strip_optional_b64

KLING_FRAME_ROLES: tuple[VideoFrameRole, ...] = ("first_frame", "last_frame")


def resolve_video_adapter_usage(*, provider: ProviderKey, model: str | None) -> VideoAdapterUsage:
    """返回当前代码可映射的用途；不验证输入、不保证远端接受该模型。"""
    if provider == "openai":
        return VideoAdapterUsage(("key_frame", "first_frame", "last_frame"), (), True)
    if provider == "kling":
        name = (model or "").strip().lower()
        if name in {"kling-4.0", "kling-4.0-flash"}:
            roles = ("first_frame", "key_frame", "last_frame") if name == "kling-4.0" else ("first_frame",)
            return VideoAdapterUsage(roles, (), True)
        if name == "kling-3.0":
            return VideoAdapterUsage(KLING_FRAME_ROLES, ("image",), True)
        if name == "kling-3.0-turbo":
            return VideoAdapterUsage(("first_frame",), (), True)
        return VideoAdapterUsage((), (), False)
    return VideoAdapterUsage(("first_frame", "last_frame", "key_frame"),
                             ("image", "video") if provider == "vidu" else (),
                             bool((model or "").strip()) if provider == "vidu" else True)


def video_route_sends_ratio(provider: ProviderKey, model: str | None, mode: str) -> bool:
    """Whether the selected request route can send an explicit aspect ratio."""
    if mode not in {'first_frame', 'first_last_frames'}:
        return True
    name = (model or '').strip()
    if provider == 'kling':
        from app.core.integrations.kling.video_capabilities import KLING_4_MODELS
        return name.lower() in KLING_4_MODELS
    if provider == 'vidu':
        from app.core.integrations.vidu.q3 import FRAME_MODELS
        return name not in FRAME_MODELS
    return True


def preferred_video_reference_ports(ports: set[str], *, combine_subjects_and_frames: bool) -> set[str]:
    """Apply request routing precedence to mapped reference ports for canvas projection."""
    if ports & {'reference_video', 'base_video'}:
        return ports
    if 'reference_image' in ports:
        return {'reference_image'}
    subjects = ports & {'subject_image', 'subject_video'}
    if subjects and not combine_subjects_and_frames:
        return subjects
    return ports


def ordered_video_frames(frames: ProviderVideoFrames, *, roles: tuple[VideoFrameRole, ...]) -> tuple[tuple[VideoFrameRole, str], ...]:
    """按给定用途枚举非空地址，保留重复项；不截断或按能力丢弃输入。"""
    result = []
    for role in roles:
        values = frames.key_frames if role == "key_frame" else (getattr(frames, role),)
        for raw in values:
            if value := _strip_optional_b64(raw):
                result.append((role, value))
    return tuple(result)
