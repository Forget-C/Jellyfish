/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AlternativeBridge } from './AlternativeBridge';
import type { FollowStillBridge } from './FollowStillBridge';
import type { OutputBridge } from './OutputBridge';
import type { PendingBridge } from './PendingBridge';
/**
 * 在镜内使用范围记录声画和实际发生次数。来源只追溯拆合，不绑定素材。
 */
export type SegmentNotes = {
    action?: string;
    count?: (number | null);
    dialogue?: string;
    pause?: string;
    sound?: string;
    sources?: Array<string>;
    bridge?: (PendingBridge | OutputBridge | AlternativeBridge | FollowStillBridge | null);
};
