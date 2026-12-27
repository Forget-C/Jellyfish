/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 位置、状态、媒介物件与参与方式仅限本次，单独制作适用于同一场内参与者的全部出现。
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
    /**
     * 未指定时沿用剧本参与方式
     */
    modes?: (Array<'present' | 'voice' | 'hidden' | 'media' | 'memory' | 'imagined' | 'reflection'> | null);
    look_id?: (string | null);
    separate_medium?: boolean;
};
