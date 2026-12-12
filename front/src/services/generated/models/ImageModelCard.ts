/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AcceptanceRequirement } from './AcceptanceRequirement';
import type { AutomaticCheck } from './AutomaticCheck';
import type { CanvasDetachedResult } from './CanvasDetachedResult';
import type { ImageFrameTarget } from './ImageFrameTarget';
import type { ImageModelConfig } from './ImageModelConfig';
import type { InputBinding } from './InputBinding';
import type { PromptBasis } from './PromptBasis';
import type { PromptDocument } from './PromptDocument';
/**
 * 图片处理卡，参考图片必须被接收端明确使用。
 */
export type ImageModelCard = {
    id: string;
    type_version?: number;
    automatic_check?: (AutomaticCheck | null);
    prompt_basis?: Array<PromptBasis>;
    acceptance_requirements?: Array<AcceptanceRequirement>;
    model_id?: (string | null);
    /**
     * 在画布展开正式结果，仅控制显示
     */
    show_result_cards?: boolean;
    detached_results?: Array<CanvasDetachedResult>;
    prompt?: PromptDocument;
    input_bindings?: Array<InputBinding>;
    type?: string;
    config?: ImageModelConfig;
    frame_targets?: Array<ImageFrameTarget>;
};
