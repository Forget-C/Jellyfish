/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Replace an existing plain-text prompt segment on any model card.
 */
export type ModelPromptSegmentEdit = {
    kind: string;
    segment_id: string;
    match_text?: (string | null);
    text_source_id?: (string | null);
    requirement_id?: (string | null);
    exclude?: boolean;
    /**
     * 初稿实际采用的已读来源卡 ID，不包含仅浏览过的材料。
     */
    basis_ids?: (Array<string> | null);
};
