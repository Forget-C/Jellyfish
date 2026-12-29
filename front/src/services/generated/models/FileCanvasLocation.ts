/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 可读画布中的卡片用途或画布封面。
 */
export type FileCanvasLocation = {
    project_id: (string | null);
    chapter_id: (string | null);
    chapter_title: (string | null);
    canvas_id: string;
    canvas_name: string;
    card_id: string;
    card_name: string;
    kind: 'current_output' | 'card_content' | 'selection' | 'reference_image' | 'adopted_input' | 'first_frame' | 'last_frame' | 'key_frame' | 'subject_reference' | 'ordinary_reference' | 'cover';
    alternative_id?: (string | null);
    position_id?: (string | null);
};
