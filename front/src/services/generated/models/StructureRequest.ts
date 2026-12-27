/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type StructureRequest = {
    action: 'cue' | 'merge' | 'move' | 'split' | 'add' | 'delete' | 'handoff';
    ids: Array<string>;
    guidance?: (string | null);
    cut_ids?: (Array<string> | null);
};
