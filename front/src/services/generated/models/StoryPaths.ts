/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PathPeriod } from './PathPeriod';
import type { PathStep } from './PathStep';
/**
 * Only whole paths and their endpoint names are returned.
 */
export type StoryPaths = {
    paths: Array<Array<PathStep>>;
    /**
     * 同期查询中与确定路径一一对应的共同年份，含首尾
     */
    periods: Array<PathPeriod>;
    /**
     * 时间依据不足的候选，与确定路径共享返回限额
     */
    uncertain_paths: Array<Array<PathStep>>;
    names: Record<string, string>;
    basis: string;
    status: 'complete' | 'no_match' | 'limited';
    reason?: ('nodes' | 'relations' | 'paths' | null);
};

