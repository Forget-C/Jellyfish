/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ObjectChoice } from './ObjectChoice';
/**
 * 不接受调用方提供的画布文档或候选正文。
 */
export type DeliveryRequest = {
    revision: number;
    task_ids: Array<string>;
    defer?: boolean;
    canvas_id?: (string | null);
    discard_edits_version?: (number | null);
    choices?: Record<string, ObjectChoice>;
};
