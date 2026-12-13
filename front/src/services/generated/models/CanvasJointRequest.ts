/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasJointContentRef } from './CanvasJointContentRef';
import type { CanvasJointProduct } from './CanvasJointProduct';
export type CanvasJointRequest = {
    products: Array<(CanvasJointProduct | CanvasJointContentRef)>;
    check_model_id?: (string | null);
};
