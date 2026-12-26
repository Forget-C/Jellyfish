/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ImpactScope } from './ImpactScope';
/**
 * 对应正式版本里一条可单独核对的身份或阶段。
 */
export type ChapterImpact = {
    chapter_id: string;
    index: number;
    title: string;
    history_id: number;
    owner: string;
    project_identity_id?: (string | null);
    target: string;
    name: string;
    original: string;
    current: string;
    question: string;
    adopted: boolean;
    excerpt: string;
    start: (number | null);
    source_version: string;
    scope: ImpactScope;
};
