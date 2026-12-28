/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PhotoUpdatePosition } from './PhotoUpdatePosition';
/**
 * 同一制作对象逐处采用同一张图。仅替换固定参考，不改变形象或选角。
 */
export type PhotoUpdate = {
    object_id: string;
    source_name: string;
    additional: Array<PhotoUpdatePosition>;
};
