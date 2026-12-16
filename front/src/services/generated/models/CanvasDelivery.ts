/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DeliveredScene } from './DeliveredScene';
/**
 * 方案采用的判断和逐场依据，不包含未决问题或模型内部分析。
 */
export type CanvasDelivery = {
    understanding: (Record<string, Array<Record<string, any>>> | null);
    scenes: Array<DeliveredScene>;
};
