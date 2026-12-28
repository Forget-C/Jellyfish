/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasDelivery } from './CanvasDelivery';
import type { DeliveredSharedDesign } from './DeliveredSharedDesign';
import type { DeliveredShotBasis } from './DeliveredShotBasis';
import type { SourceClassification } from './SourceClassification';
import type { SourceIdentity } from './SourceIdentity';
/**
 * 服务端建立的固定原文身份，适用于从任一入口打开的同一画布。
 */
export type CanvasFixedSource = {
    card_id: string;
    chapter_id: string;
    chapter_version: string;
    whole_chapter?: boolean;
    source_explanations?: Array<Record<string, any>>;
    source_identities?: Array<SourceIdentity>;
    source_classifications?: Array<SourceClassification>;
    shooting_notes?: Array<Record<string, any>>;
    direct_understanding?: (Record<string, Array<Record<string, any>>> | null);
    shared_designs?: Array<DeliveredSharedDesign>;
    shot_basis?: Record<string, DeliveredShotBasis>;
    shooting_plan_id?: (string | null);
    delivery?: (CanvasDelivery | null);
};
