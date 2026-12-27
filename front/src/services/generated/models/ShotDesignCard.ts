/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasProductionPosition } from './CanvasProductionPosition';
import type { InputBinding } from './InputBinding';
import type { ReferenceDesignField } from './ReferenceDesignField';
import type { ShotAlternative } from './ShotAlternative';
import type { ShotParticipant } from './ShotParticipant';
import type { ShotProduction } from './ShotProduction';
/**
 * shot 的专用字段及可选直接关系。
 */
export type ShotDesignCard = {
    id: string;
    type_version?: number;
    name?: string;
    source_locator?: string;
    type?: 'direction.shot';
    shot_id?: (string | null);
    design_requirements?: Record<string, string>;
    design_exceptions?: Record<string, string>;
    participants?: Array<ShotParticipant>;
    production_positions?: Array<CanvasProductionPosition>;
    alternatives?: Array<ShotAlternative>;
    productions?: Array<ShotProduction>;
    narrative_role?: ReferenceDesignField;
    visible_result?: ReferenceDesignField;
    sound?: ReferenceDesignField;
    estimated_duration?: ReferenceDesignField;
    input_bindings?: Array<InputBinding>;
};
