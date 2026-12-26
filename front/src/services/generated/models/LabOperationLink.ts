/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 明确指定同稿接续或独立重做。服务端重新核实原轮次与执行资格。
 */
export type LabOperationLink = {
    turn_id: string;
    intent: 'continue' | 'redo';
};
