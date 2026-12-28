/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasResolvedOutput } from './CanvasResolvedOutput';
import type { CanvasRunRead } from './CanvasRunRead';
/**
 * 一致切点及其之后的恢复游标。
 */
export type CanvasSnapshot = {
    cursor: number;
    runs: Array<CanvasRunRead>;
    current_outputs: Record<string, Array<CanvasResolvedOutput>>;
    /**
     * 按当前制作结果集标明有效生成输入是否仍与产出时一致，独立于素材可用性。
     */
    production_inputs_current?: Record<string, boolean>;
};
