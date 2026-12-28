/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按制作角色选用本方案演员。明确传 null 解除，须核对当前方案和项目默认。
 */
export type PlanCast = {
    scene_id: string;
    participant_id: string;
    item_id?: (string | null);
    character_id: string;
    actor_id: (string | null);
    expected_actor_id: (string | null);
    expected_default_actor_id: (string | null);
};
