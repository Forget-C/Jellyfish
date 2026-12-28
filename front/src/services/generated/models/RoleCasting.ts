/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CastingCharacter } from './CastingCharacter';
export type RoleCasting = {
    identity_id: string;
    identity_name: string;
    role_id: (string | null);
    stage: string;
    candidates: Array<CastingCharacter>;
    default_id: (string | null);
    basis: string;
};
