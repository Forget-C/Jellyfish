/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasDiagnostic } from './CanvasDiagnostic';
import type { CanvasResolvedOutput } from './CanvasResolvedOutput';
import type { CanvasSourceMapping } from './CanvasSourceMapping';
import type { NamedImageMapping } from './NamedImageMapping';
import type { PromptBasisStatus } from './PromptBasisStatus';
import type { VideoMediaInput_Output } from './VideoMediaInput_Output';
/**
 * 单次展开与实际使用映射，媒体位置为实际提交子集内的序号。
 */
export type CanvasCompiledInput = {
    card_id: string;
    revision?: (number | null);
    text?: string;
    used?: Array<CanvasResolvedOutput>;
    media?: Array<CanvasResolvedOutput>;
    video_media?: (VideoMediaInput_Output | null);
    prompt_basis_status?: Array<PromptBasisStatus>;
    automatic_subject_images?: Record<string, string>;
    mapping?: Array<(CanvasSourceMapping | NamedImageMapping)>;
    diagnostics?: Array<CanvasDiagnostic>;
    can_run?: boolean;
};
