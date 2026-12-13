/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasCheckProduct } from './CanvasCheckProduct';
import type { CanvasJointContent } from './CanvasJointContent';
export type CanvasJointPreview = {
    basis_hash: string;
    products: Array<(CanvasCheckProduct | CanvasJointContent)>;
    check_model_id: (string | null);
    check_model_name: (string | null);
    method: 'sequence' | 'frames' | 'text' | 'image';
    scope: string;
    estimated_calls: number;
    reason?: (string | null);
};
