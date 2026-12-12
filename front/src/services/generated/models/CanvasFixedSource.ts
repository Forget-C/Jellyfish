/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 服务端建立的固定原文身份，适用于从任一入口打开的同一画布。
 */
export type CanvasFixedSource = {
    card_id: string;
    chapter_id: string;
    chapter_version: string;
    whole_chapter?: boolean;
    source_explanations?: Array<Record<string, any>>;
    shooting_notes?: Array<Record<string, any>>;
};

