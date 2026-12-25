/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 从直接关联演员采用已保存的五官特征，按双方原值核对。
 */
export type ActorLibraryUpdate = {
    request_id: string;
    target_id: string;
    expected_source: string;
    expected_target: (string | null);
};
