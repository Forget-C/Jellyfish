/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 核对划分修订，指定场次时仅发起该场，不改变生成范围。
 */
export type GenerationRequest = {
    revision: number;
    scene_id?: (string | null);
    retry_task_id?: (string | null);
};
