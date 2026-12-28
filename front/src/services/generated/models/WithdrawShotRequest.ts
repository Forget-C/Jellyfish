/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅撤下一张退出交付范围的镜卡，不接受客户端提交替换文档。
 */
export type WithdrawShotRequest = {
    revision: number;
    edit_token: string;
    basis_version: string;
    canvas_revision: number;
    card_id: string;
    run_ids: Array<string>;
};
