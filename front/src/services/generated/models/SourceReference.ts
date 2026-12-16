/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ReferenceEvidence } from './ReferenceEvidence';
/**
 * 本身份在具体词句或动作上的人工指代。
 */
export type SourceReference = {
    start: number;
    end: number;
    excerpt: string;
    reason?: string;
    evidence?: Array<ReferenceEvidence>;
};
