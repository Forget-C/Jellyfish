/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceClassification } from './SourceClassification';
import type { SourceIdentity } from './SourceIdentity';
/**
 * 当前正式章节可供画布采用的有效内容。
 */
export type ChapterCanvasBasis = {
    text: string;
    source_explanations: Array<Record<string, any>>;
    source_identities: Array<SourceIdentity>;
    source_classifications: Array<SourceClassification>;
    understanding: Record<string, Array<Record<string, any>>>;
};
