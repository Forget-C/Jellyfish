/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CuePlacement } from './CuePlacement';
/**
 * 按剧本条目共享剧情次数，反应须等触发条目的最后一次发生结束。
 */
export type SharedCue = {
    count: number;
    after: string;
    placements: Array<CuePlacement>;
};
