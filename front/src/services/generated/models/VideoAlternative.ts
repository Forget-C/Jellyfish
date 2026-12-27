/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { VideoPosition } from './VideoPosition';
/**
 * 按顺序替代连续主位置，备选位置共用独立拍法编号。
 */
export type VideoAlternative = {
    source_ids: Array<string>;
    positions: Array<VideoPosition>;
};
