/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { TemporaryChoice } from './TemporaryChoice';
/**
 * 意见同时绑定任务、问题和提问时的修订。
 */
export type TemporaryOpinion = {
    question_id: string;
    draft_revision: string;
    text: string;
    decisions?: Record<string, TemporaryChoice>;
};

