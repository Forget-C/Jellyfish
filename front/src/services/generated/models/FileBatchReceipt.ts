/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type FileBatchReceipt = {
    batch_id: string;
    older_batch_id: (string | null);
    results: Record<string, 'accepted' | 'rejected' | 'unknown'>;
};
