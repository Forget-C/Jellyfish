/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { RoleEdit } from './RoleEdit';
/**
 * 逐身份核对角色差异，保存时携带预览结果的确认值。
 */
export type RoleChanges = {
    edits: Record<string, Array<RoleEdit>>;
    /**
     * 原故事角色编号。edits 指定拆分结果、同身份合并目标或原编号的新归属。
     */
    reassignment?: (string | null);
    /**
     * 核对章内归属时传入预览返回的选择键，空数组仅用于查询。
     */
    selections?: (Array<string> | null);
    confirmation?: (string | null);
};
