/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 身份仅在当前章节及版本内有意义。
 */
export type FactParticipant = {
    start: number;
    excerpt: string;
    identity_id: string;
    name: string;
    role: string;
    role_id?: (string | null);
    additional_roles?: Array<string>;
};
