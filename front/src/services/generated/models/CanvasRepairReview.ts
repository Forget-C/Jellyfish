/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CanvasRepairReview = {
    run_id: string;
    node_id: string;
    position: number;
    request_id: string;
    check_model_id: string;
    expected_calls: number;
    confirmed_basis?: (string | null);
    joint_side?: ('left' | 'right' | null);
};
