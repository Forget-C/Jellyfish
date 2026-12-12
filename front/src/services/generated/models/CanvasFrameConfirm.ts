/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 以播放器打开时的来源和已有选择为基准，确认所见画面。
 */
export type CanvasFrameConfirm = {
    request_id: string;
    source_version: string;
    expected_selection_id: (string | null);
    at_ms: number;
};

