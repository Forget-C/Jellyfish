/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 未交付流程的恢复入口，不在列表中返回整章正文。
 */
export type StoryboardDraftSummary = {
    id: string;
    name: string;
    revision: number;
    stage: 'division' | 'configure';
    delivering?: boolean;
    verifying_delivery?: boolean;
    delivery_failed?: boolean;
    progress?: (string | null);
    analysis_status?: (string | null);
};

