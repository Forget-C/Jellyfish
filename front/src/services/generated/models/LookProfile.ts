/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 以一张已核对的造型图建立项目演员或补入已有演员档案。
 */
export type LookProfile = {
    image_id: string;
    file_id: string;
    actor_id?: (string | null);
    request_id: string;
    name?: (string | null);
    target_actor_id?: (string | null);
    view_angle: 'FRONT' | 'LEFT' | 'RIGHT' | 'TOP' | 'BACK' | 'THREE_QUARTER' | 'DETAIL' | 'UNKNOWN';
};
