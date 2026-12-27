/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 衍生时的来源，仅供追溯，不作为当前读写凭据。
 */
export type LookOrigin = {
    character_id: string;
    character_name: string;
    look_id: string;
    look_name: string;
    remake_actor_id?: (string | null);
    source_images: Record<string, string>;
};
