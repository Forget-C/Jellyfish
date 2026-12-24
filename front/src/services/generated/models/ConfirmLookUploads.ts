/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { LookUploadChoice } from './LookUploadChoice';
/**
 * 新建套别需要名称与幂等标识。
 */
export type ConfirmLookUploads = {
    images: Array<LookUploadChoice>;
    name: string;
    request_id: string;
};
