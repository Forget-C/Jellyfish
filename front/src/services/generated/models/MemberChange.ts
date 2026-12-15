/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 同一请求中具有相同目标身份的成员归入同组。
 */
export type MemberChange = {
    appearance_id?: (string | null);
    appearance_name?: (string | null);
    task_id: (string | null);
    /**
     * 本草稿同类型身份，或仅本次请求有效的 new: 临时标识，后者须在 group_names 中命名。
     */
    story_id: string;
    /**
     * 仅用于未列入 decisions 的未采用候选。已采用对象（含待核对更新）修改参考须通过 decisions 提交。
     */
    reference_changed?: boolean;
    asset_id?: (string | null);
    image_file_id?: (string | null);
};
