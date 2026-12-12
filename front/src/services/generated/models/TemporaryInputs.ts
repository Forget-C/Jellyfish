/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ObjectChoice } from './ObjectChoice';
import type { TemporaryOpinion } from './TemporaryOpinion';
/**
 * 任务 ID 定位意见与镜头，描述卡 ID 定位待整合决定。
 */
export type TemporaryInputs = {
    version: number;
    opinions: Record<string, TemporaryOpinion>;
    descriptions: Record<string, Record<string, string>>;
    choices: Record<string, ObjectChoice>;
};
