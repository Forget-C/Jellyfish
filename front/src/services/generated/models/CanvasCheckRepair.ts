/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CanvasCheckRepair = {
    id: string;
    item_id: string;
    turn_id: string;
    group_id: string;
    target_id: string;
    suggestion: string;
    changes: Array<string>;
    state?: 'pending' | 'applied' | 'rejected' | 'conflict' | 'failed' | 'no_change' | 'superseded';
    applied_revision?: (number | null);
    review_ids?: Array<string>;
};
