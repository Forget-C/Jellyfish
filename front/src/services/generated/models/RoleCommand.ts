/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type RoleCommand = {
    owner: string;
    role: string;
    action: 'split' | 'merge' | 'move';
    target?: (string | null);
    request_id: string;
    basis: string;
    choices: Record<string, string>;
    name?: (string | null);
    stage?: (string | null);
    evidence?: (string | null);
};
