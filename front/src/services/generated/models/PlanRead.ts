/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdoptedScript } from './AdoptedScript';
import type { PlanDirection } from './PlanDirection';
import type { PlanRequirements } from './PlanRequirements';
import type { ProductionObject } from './ProductionObject';
export type PlanRead = {
    id: string;
    name: string;
    revision: number;
    requirements: (PlanRequirements | null);
    chapter_id: string;
    basis_version: string;
    structured_script: AdoptedScript;
    production_objects?: Array<ProductionObject>;
    shooting_order: Array<string>;
    direction: (PlanDirection | null);
};
