/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 一张生成卡本次涉及的配置整体，缺少可靠对应时只显示原因。
 */
export type VideoConfigChange = {
    shot_card_id: string;
    position_id: string;
    card_id: (string | null);
    reason: (string | null);
    previous: Record<string, string>;
    actual: Record<string, string>;
    proposed: Record<string, string>;
    selectable?: boolean;
    kept?: boolean;
    decision_revision?: number;
};
