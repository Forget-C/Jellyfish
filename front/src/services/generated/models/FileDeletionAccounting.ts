/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按对象长度核实变化，无法推算物理磁盘或计费变化。
 */
export type FileDeletionAccounting = {
    state: 'unknown' | 'rejected' | 'pending' | 'failed' | 'deleted';
    estimated_bytes: (number | null);
    original_bytes: (number | null);
    thumbnail_bytes: (number | null);
};
