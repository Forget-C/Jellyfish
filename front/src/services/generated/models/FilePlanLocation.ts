/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 本场设计参考位置，未交付给模型。
 */
export type FilePlanLocation = {
    file_id: string;
    project_id: string;
    chapter_id: string;
    chapter_title: string;
    plan_id: string;
    plan_name: string;
    borrowed?: boolean;
    character_id?: (string | null);
    look_id?: (string | null);
    look_image_id?: (string | null);
    order?: (number | null);
    actor_id?: (string | null);
    image_id?: (number | null);
    item_id?: (string | null);
    shot_id?: (string | null);
    participant_id?: (string | null);
    span_id?: (string | null);
    position_id?: (string | null);
    scene_id: string;
    object_id: string;
    purpose: string;
};
