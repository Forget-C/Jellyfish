/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 随方案共同退出的当前画布内容与运行历史。
 */
export type PairedCanvasLoss = {
    id: string;
    name: string;
    revision: number;
    cards: Array<string>;
    extra_shots: Array<string>;
    files: Array<string>;
    runs: number;
    results: number;
    blocked: (string | null);
};
