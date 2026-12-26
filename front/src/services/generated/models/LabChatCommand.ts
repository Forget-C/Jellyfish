/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { LabOperationLink } from './LabOperationLink';
export type LabChatCommand = {
    request_id: string;
    text: string;
    file_ids?: Array<string>;
    operation_link?: (LabOperationLink | null);
};
