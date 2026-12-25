/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CounterevidenceReview } from './CounterevidenceReview';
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
     * 按身份选择键指定项目身份，或单独按章内角色选择键指定该身份下的项目故事角色。仅保存章节对应。
     */
    project_matches?: (Record<string, string> | null);
    /**
     * 单章改派时明确指定原项目身份。保存时重核新旧目标和本章出处。
     */
    correct_from?: (string | null);
    /**
     * 阻止所选判断按相同依据入图或追加出处。
     */
    retain_in_chapter?: boolean;
    review?: (CounterevidenceReview | null);
    /**
     * 逐处反证决定，不能与单项 review 混用。
     */
    reviews?: (Array<CounterevidenceReview> | null);
    /**
     * 核对章内归属时传入预览返回的选择键，空数组仅用于查询。
     */
    selections?: (Array<string> | null);
    confirmation?: (string | null);
};
