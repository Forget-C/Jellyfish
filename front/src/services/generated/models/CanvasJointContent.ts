/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OutputIdentity } from './OutputIdentity';
/**
 * 独立视频的实际身份与文件，不附加生成运行信息。
 */
export type CanvasJointContent = {
    source: OutputIdentity;
    file_id: string;
    revision: number;
    modality?: string;
};
