/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OutputIdentity } from './OutputIdentity';
/**
 * 本次问题中代号、稳定来源和实际版本的对应关系。
 */
export type CanvasCheckMaterial = {
    token: string;
    source: OutputIdentity;
    modality: 'text' | 'image' | 'video';
    result_set_id?: (string | null);
    file_id?: (string | null);
    text?: (string | null);
    duration_ms?: (number | null);
};
