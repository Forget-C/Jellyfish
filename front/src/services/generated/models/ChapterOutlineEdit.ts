/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 编辑文字或选用已核验的更新建议。原大纲仅用于校验顺序和依据。
 */
export type ChapterOutlineEdit = {
    original: Record<string, any>;
    summary: string;
    items: Array<string>;
    /**
     * 采用建议的范围。0 为概述，线索从 1 开始。
     */
    adopt?: Array<number>;
};
