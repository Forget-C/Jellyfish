/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 选片固定完整文件，生成成果还必须指定原运行和零基结果位置。
 */
export type ShotSelection = {
    card_id: string;
    file_id: string;
    modality: 'image' | 'video';
    run_id?: (string | null);
    position?: (number | null);
};
