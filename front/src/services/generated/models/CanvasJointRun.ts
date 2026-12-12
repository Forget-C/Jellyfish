/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasJointProduct } from './CanvasJointProduct';
export type CanvasJointRun = {
    products: Array<CanvasJointProduct>;
    check_model_id?: (string | null);
    request_id?: (string | null);
    basis_hash: string;
    expected_calls: number;
};
