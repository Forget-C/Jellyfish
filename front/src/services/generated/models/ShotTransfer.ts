/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 只记录实际换手的瞬间，递出准备和观看不重复登记。
 */
export type ShotTransfer = {
    prop: string;
    giver: string;
    receiver: string;
    from_hand: string;
    to_hand: string;
    moment: string;
};
