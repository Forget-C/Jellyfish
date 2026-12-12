/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasCheckProduct } from './CanvasCheckProduct';
/**
 * 只提供可选历史产物和当前镜头已明确标记的连续片段顺序。
 */
export type CanvasJointChoices = {
    products: Array<CanvasCheckProduct>;
    segment_order: Array<string>;
};
