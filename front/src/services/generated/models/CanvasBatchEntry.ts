/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasCheckBasis } from './CanvasCheckBasis';
import type { CanvasCheckContent } from './CanvasCheckContent';
import type { CanvasCheckItem } from './CanvasCheckItem';
import type { CanvasCheckMaterial } from './CanvasCheckMaterial';
import type { CanvasCheckProduct } from './CanvasCheckProduct';
/**
 * 一份可核对的材料。没有实际产物时仅返回目标和原因。
 */
export type CanvasBatchEntry = {
    key: string;
    target_card_id: string;
    current: boolean;
    revision: number;
    basis?: (CanvasCheckBasis | null);
    product?: (CanvasCheckProduct | null);
    materials?: Array<CanvasCheckMaterial>;
    content?: (CanvasCheckContent | null);
    check_model_id?: (string | null);
    items?: Array<CanvasCheckItem>;
    estimated_calls?: number;
    observation_method?: (string | null);
    reason?: (string | null);
};
