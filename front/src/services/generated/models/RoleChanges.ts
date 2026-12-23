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
    confirmation?: (string | null);
};
