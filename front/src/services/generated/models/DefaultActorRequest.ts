/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 明确传 null 解除选角，省略字段不生效。
 */
export type DefaultActorRequest = {
    actor_id: (string | null);
    /**
     * 编辑前的选角，null 表示未选角
     */
    expected_actor_id?: (string | null);
};
