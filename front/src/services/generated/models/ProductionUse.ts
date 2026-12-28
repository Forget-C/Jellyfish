/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FixedActorPhoto } from './FixedActorPhoto';
import type { FixedLookPhoto } from './FixedLookPhoto';
import type { LocalCastRead } from './LocalCastRead';
import type { LookActorRead } from './LookActorRead';
export type ProductionUse = {
    look_angle?: (string | null);
    scene_cast?: (LocalCastRead | null);
    action_cast?: (LocalCastRead | null);
    look_photo?: (FixedLookPhoto | null);
    look_actor?: (LookActorRead | null);
    look_retained?: boolean;
    look_photo_name?: (string | null);
    /**
     * 本次明确不用定妆照，独立于档案照
     */
    no_look_photo?: boolean;
    look_photo_unavailable?: boolean;
    actor_photo?: (FixedActorPhoto | null);
    photo_unavailable?: boolean;
    character_id?: (string | null);
    /**
     * 选用时的项目制作角色名称
     */
    character_name?: (string | null);
    from_project_default?: boolean;
    review_reason?: ('appearance' | 'independent' | null);
    position?: string;
    state?: string;
    /**
     * 未指定时沿用剧本参与方式
     */
    modes?: (Array<'present' | 'voice' | 'hidden' | 'media' | 'memory' | 'imagined' | 'reflection'> | null);
    look_id?: (string | null);
    separate_medium?: boolean;
    medium_id?: (string | null);
    separate?: boolean;
    scene_id: string;
    item_id?: (string | null);
    participant_id?: (string | null);
    manual_mode?: ('present' | 'voice' | 'hidden' | 'media' | 'memory' | 'imagined' | 'reflection' | null);
};
