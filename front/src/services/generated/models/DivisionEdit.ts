/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DraftScene } from './DraftScene';
/**
 * 仅提交用户可编辑的字段，正文由服务端按版本确定。
 */
export type DivisionEdit = {
    revision: number;
    source_version: string;
    name?: (string | null);
    scenes: Array<DraftScene>;
    stage: 'division' | 'configure';
};
