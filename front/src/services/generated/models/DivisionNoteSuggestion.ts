/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按原文顺序返回与场次共同覆盖本章的非叙事说明。
 */
export type DivisionNoteSuggestion = {
    excerpt: string;
    category?: 'production' | 'background' | 'shooting' | 'continuity' | 'cross_episode' | 'pending' | 'other';
    needs_review?: boolean;
};
