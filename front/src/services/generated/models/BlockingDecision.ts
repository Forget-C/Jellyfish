/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BlockingMove } from './BlockingMove';
/**
 * 按发生顺序保存各方职责。一次交接仅有一个结果，无独立完成标志。
 */
export type BlockingDecision = {
    trigger: string;
    continuity?: string;
    outcome: 'none' | 'pending' | 'missed' | 'caught';
    moves: Array<BlockingMove>;
};
