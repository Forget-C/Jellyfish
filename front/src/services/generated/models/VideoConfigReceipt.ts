/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { VideoConfigChange } from './VideoConfigChange';
export type VideoConfigReceipt = {
    prompts?: Array<string>;
    canvas_id: string;
    canvas_revision: number;
    applied?: (VideoConfigChange | null);
    kept?: (VideoConfigChange | null);
};
