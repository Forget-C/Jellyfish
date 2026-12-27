/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 创作者为后场明确引用的剧本条目，独立于由改编任务生成的出处。
 */
export type PlanCarry = {
    source: string;
    target: string;
    participant: string;
    subject: string;
    need: 'script' | 'note' | 'look' | 'footage' | 'material' | 'board';
    explanation: string;
};
