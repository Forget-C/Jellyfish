/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { LookImageRead } from './LookImageRead';
/**
 * 只返回有可用图片的套别。
 */
export type CharacterLookRead = {
    id: string;
    character_id: string;
    name: string;
    images: Array<LookImageRead>;
};

