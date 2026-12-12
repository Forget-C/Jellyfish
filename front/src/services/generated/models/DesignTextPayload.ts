/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DesignMediaReference } from './DesignMediaReference';
import type { DesignReferenceIssue } from './DesignReferenceIssue';
import type { DesignScope } from './DesignScope';
import type { NarrativeDesignRelation } from './NarrativeDesignRelation';
import type { ObjectReferencePayload } from './ObjectReferencePayload';
import type { ShotDesignFields } from './ShotDesignFields';
/**
 * 本卡完整设计及直接采用的必要对象，不包含祖先正文或示例媒体。
 */
export type DesignTextPayload = {
    kind?: 'design';
    design_type: string;
    material_references?: Array<DesignMediaReference>;
    reference_issues?: Array<DesignReferenceIssue>;
    adoption?: 'whole_card';
    text: string;
    fields: ShotDesignFields;
    scope: DesignScope;
    objects?: Array<ObjectReferencePayload>;
    narrative_relations?: Array<NarrativeDesignRelation>;
    source_locator?: string;
};
