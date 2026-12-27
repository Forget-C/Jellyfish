/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 本镜内的并行声画和局部停顿，起点和持续时长均以秒计。
 */
export type ShotBeat = {
    kind: 'picture' | 'offscreen' | 'pause' | 'voiceover' | 'sound' | 'black';
    start: number;
    seconds: number;
};
