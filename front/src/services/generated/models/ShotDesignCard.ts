/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DesignMediaExample } from './DesignMediaExample';
import type { DesignScope } from './DesignScope';
import type { InputBinding } from './InputBinding';
import type { ReferenceDesignField } from './ReferenceDesignField';
import type { ShotProduction } from './ShotProduction';
/**
 * shot 的专用字段及可选直接关系。
 */
export type ShotDesignCard = {
    id: string;
    type_version?: number;
    scope?: DesignScope;
    source_locator?: string;
    input_bindings?: Array<InputBinding>;
    examples?: Array<DesignMediaExample>;
    name?: string;
    type?: 'direction.shot';
    shot_id?: (string | null);
    productions?: Array<ShotProduction>;
    narrative_role?: ReferenceDesignField;
    visible_result?: ReferenceDesignField;
    estimated_duration?: ReferenceDesignField;
};
