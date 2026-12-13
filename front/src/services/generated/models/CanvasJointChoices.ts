/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasCheckProduct } from './CanvasCheckProduct';
import type { CanvasJointContent } from './CanvasJointContent';
/**
 * 可用的当前视频和镜头已明确标记的连续片段顺序。
 */
export type CanvasJointChoices = {
    products: Array<(CanvasCheckProduct | CanvasJointContent)>;
    segment_order: Array<string>;
};
