/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 同一身份可在一场内多次独立出现，场内引用只按参与者编号匹配。
 */
export type ScriptParticipant = {
    id: string;
    name: string;
    position?: string;
    identity_id?: (string | null);
    object_id?: (string | null);
    role_id?: (string | null);
};
