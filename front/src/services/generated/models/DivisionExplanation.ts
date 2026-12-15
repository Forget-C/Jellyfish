/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按本次返回的说明和场次顺序编号，来源与应用范围分别给出。
 */
export type DivisionExplanation = {
    text: string;
    source_numbers: Array<number>;
    scene_numbers: (string | Array<number>);
    kind: 'explicit' | 'suggestion' | 'pending' | 'conflict' | 'handoff' | 'future';
    conflict_excerpt?: string;
};
