/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 来自候选文档编译的提交预览，只包含画布公开参数。
 */
export type PromptDraftPreview = {
    model_id: (string | null);
    text: string;
    parameters: Record<string, (string | number | boolean)>;
    uses: Record<string, Array<string>>;
    diagnostics: Array<string>;
    shot_card_id?: (string | null);
    segment_index?: (number | null);
    segment_count?: (number | null);
};
