/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DesignChoice } from './DesignChoice';
/**
 * 只有明确取舍的冲突可提交，未取舍的普通字段仍须沿用原值。
 */
export type DesignUpdateRequest = {
    /**
     * 本次增量操作号。相同主体和内容重试只返回原回执。
     */
    request_id?: (string | null);
    revision: number;
    edit_token: string;
    basis_version: string;
    canvas_revision: number;
    selected: Record<string, Array<'camera' | 'intent' | 'picture' | 'sound' | 'duration' | 'continuity'>>;
    choices?: Record<string, Record<string, DesignChoice>>;
};
