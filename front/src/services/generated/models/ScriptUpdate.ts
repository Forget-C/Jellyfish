/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptLink } from './ScriptLink';
/**
 * 跨稿更新只保留本项新采用的出处，不覆盖首次整稿回执。
 */
export type ScriptUpdate = {
    task_id: string;
    source_version: string;
    links: Array<ScriptLink>;
};
