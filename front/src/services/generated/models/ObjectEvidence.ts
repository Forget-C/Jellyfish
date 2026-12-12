/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 以候选描述卡作为决定的定位键，避免把同名角色视作同一人。
 */
export type ObjectEvidence = {
    card_id: string;
    scene_id: string;
    name: string;
    description: string;
    excerpt: string;
    shot_numbers: Array<number>;
    file_id: (string | null);
};
