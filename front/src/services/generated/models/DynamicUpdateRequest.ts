/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按当前方案的共同决定更新所选镜头的显式动态引用。
 */
export type DynamicUpdateRequest = {
    revision: number;
    edit_token: string;
    basis_version: string;
    canvas_revision: number;
    shared_index: number;
    role: 'direction' | 'performance' | 'staging' | 'cinematography' | 'continuity' | 'prompt';
    shot_ids: Array<string>;
    scene_ids: Array<string>;
};
