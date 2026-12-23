/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Omit id to make the implicit stage explicit or add a further stage.
 */
export type RoleWrite = {
    id?: (string | null);
    name: string;
    identification?: (string | null);
    stage: string;
    plot_scope?: (string | null);
    traits?: Array<string>;
    evidence: string;
    confirmation: 'pending' | 'confirmed';
};
