/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasContinuitySuspension } from './CanvasContinuitySuspension';
/**
 * 工作台选帧采用的实际绑定；素材及视频结果身份保留在来源图片中。
 */
export type CanvasVisualContinuity = {
    binding_id: (string | null);
    suspended?: (CanvasContinuitySuspension | null);
    restored?: boolean;
};

