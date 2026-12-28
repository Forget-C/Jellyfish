/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 指定本场参与者或单个剧本条目，撤销整层与保留角色暂不选角分开。
 */
export type LocalCast = {
    scene_id: string;
    participant_id: string;
    item_id?: (string | null);
    character_id: string;
    scope: 'scene' | 'action';
    inherit: boolean;
    actor_id: (string | null);
};
