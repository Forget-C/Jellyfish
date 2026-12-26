/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CandidatePhoto } from './CandidatePhoto';
/**
 * 一次补入同一演员的完整确认范围。
 */
export type CandidateAdoption = {
    request_id: string;
    project_id: (string | null);
    images: Array<CandidatePhoto>;
};
