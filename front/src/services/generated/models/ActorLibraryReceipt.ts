/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅首次追加成功返回来源成员到新增目标成员的编号映射，重放时映射为空。
 */
export type ActorLibraryReceipt = {
    request_id: string;
    target_id: string;
    appended_ids: Record<string, number>;
};
