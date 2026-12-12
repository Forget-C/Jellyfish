/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 生成前检查指定当前直连目标，仅单目标时可省略。
 */
export type CanvasCheckRequest = {
    request_id?: (string | null);
    expected_revision: number;
    basis_hash: string;
    check_model_id?: (string | null);
    expected_calls?: (number | null);
    item_id?: (string | null);
    target_card_id?: (string | null);
};
