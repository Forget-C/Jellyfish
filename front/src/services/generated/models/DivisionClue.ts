/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 场内正文是出处；解释须另外关联同版原意解释。
 */
export type DivisionClue = {
    kind: 'fact' | 'explanation' | 'inference' | 'question';
    excerpt: string;
    summary: string;
    explanation_id?: (string | null);
};
