/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 只处理明确勾选的场次，之前的任务身份用于核实重新提取意图。
 */
export type ObjectBatch = {
    request_id: string;
    revision: number;
    targets: Record<string, (string | null)>;
    /**
     * 按场次只准备所选建议。
     */
    suggestion_ids?: Record<string, Array<string>>;
    discard_candidate_scenes?: Array<string>;
};
