/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasJointContentRef } from './CanvasJointContentRef';
import type { CanvasJointProduct } from './CanvasJointProduct';
export type CanvasJointRun = {
    products: Array<(CanvasJointProduct | CanvasJointContentRef)>;
    check_model_id?: (string | null);
    request_id: string;
    basis_hash: string;
    expected_calls: number;
};
