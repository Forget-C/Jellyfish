/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 单个参与位置的动作。仅需通道的移动受通行条件限制。
 */
export type BlockingMove = {
    participant: string;
    start: string;
    facing?: string;
    focus?: string;
    path: string;
    speed?: string;
    contact?: string;
    reaction?: string;
    end: string;
    needs_passage?: boolean;
};
