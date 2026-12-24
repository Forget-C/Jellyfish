/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 一张可读画布上一张卡的一个实际用途。
 */
export type FileCanvasLocation = {
    project_id: (string | null);
    chapter_id: (string | null);
    chapter_title: (string | null);
    canvas_id: string;
    canvas_name: string;
    card_id: string;
    card_name: string;
    kind: 'current_output' | 'card_content' | 'reference_image' | 'adopted_input' | 'first_frame' | 'last_frame' | 'key_frame' | 'subject_reference' | 'ordinary_reference';
};
