/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FileDeletionAccounting } from './FileDeletionAccounting';
export type FileBatchReceipt = {
    accounting: Record<string, FileDeletionAccounting>;
    batch_id: string;
    older_batch_id: (string | null);
    results: Record<string, 'accepted' | 'rejected' | 'unknown'>;
};
