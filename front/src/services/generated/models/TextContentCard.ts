/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasContentOrigin } from './CanvasContentOrigin';
/**
 * 一张卡一份文本，空字符串可以保存但没有可用输出。
 */
export type TextContentCard = {
    id: string;
    type_version?: number;
    type?: string;
    text?: string;
    origin?: (CanvasContentOrigin | null);
};

