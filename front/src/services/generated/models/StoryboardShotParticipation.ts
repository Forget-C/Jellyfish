/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardSegmentParticipation } from './StoryboardSegmentParticipation';
/**
 * 镜头使用审查稿标识，参与对象对应冻结的本场成员。
 */
export type StoryboardShotParticipation = {
    shot_id: string;
    object_ids: Array<string>;
    segments: Array<StoryboardSegmentParticipation>;
};

