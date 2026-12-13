/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 直连内容卡在本次验收时的正文或固定文件，独立于生成运行。
 */
export type CanvasCheckContent = {
    card_id: string;
    modality?: 'text' | 'image' | 'video';
    text?: (string | null);
    file_id?: (string | null);
};
