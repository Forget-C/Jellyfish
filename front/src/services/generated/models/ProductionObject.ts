/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ProductionUse } from './ProductionUse';
export type ProductionObject = {
    id: string;
    name: string;
    source: 'identity' | 'script' | 'location' | 'prop' | 'manual';
    source_id: string;
    uses: Array<ProductionUse>;
};
