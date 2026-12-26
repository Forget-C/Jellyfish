/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅返回借用图片与来源标识，不复制原套资料。
 */
export type BorrowedLookRead = {
    source_character_id: string;
    look_id: string;
    image_id: string;
    file_id: string;
    purpose: string;
    character_id: string;
    source_name: string;
    look_name: string;
    borrowed_source_name?: (string | null);
    borrowed_look_name?: (string | null);
    view_angle: 'FRONT' | 'LEFT' | 'RIGHT' | 'TOP' | 'BACK' | 'THREE_QUARTER' | 'DETAIL' | 'UNKNOWN';
};
