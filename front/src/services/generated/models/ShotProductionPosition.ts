/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 镜头内按稳定身份记录用途和动作范围，顺序只决定展示与衔接。
 */
export type ShotProductionPosition = {
    position_id: string;
    purpose: 'start_frame' | 'end_frame' | 'key_frame' | 'image' | 'video' | 'segment' | 'external' | 'live_action' | 'audio' | 'black' | 'post' | 'note';
    start?: string;
    end?: string;
    handoff?: string;
    intent?: string;
};
