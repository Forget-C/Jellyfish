/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { UpdateResult } from './UpdateResult';
/**
 * 原请求对应的章史和当前正式版分列。
 */
export type UpdateReceipt = {
    request_id: string;
    results: Array<UpdateResult>;
    history_id: number;
    current_history_id: number;
    current_matches: Record<string, string>;
};

