/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceExplanation } from './SourceExplanation';
/**
 * 同版正文的待同步解释和会改变实际生成依据的场次。
 */
export type ExplanationUpdate = {
    version: string;
    notes: Array<SourceExplanation>;
    scene_ids: Array<string>;
};
