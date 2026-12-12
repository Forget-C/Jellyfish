/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 本次复核看到的指纹，缺失来源仅提示，不阻止生成。
 */
export type PromptBasisStatus = {
    card_id: string;
    fingerprint: string;
    changed: boolean;
    missing: boolean;
};
