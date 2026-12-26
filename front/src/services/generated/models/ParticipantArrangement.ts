/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 位置与状态仅限本次，单独制作适用于同一场内参与者的全部出现。
 */
export type ParticipantArrangement = {
    scene_id: string;
    participant_id: string;
    item_id?: (string | null);
    /**
     * 留空沿用剧本位置
     */
    position: string;
    state: string;
    separate: boolean;
};
