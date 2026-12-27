/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShotExternalSource } from './ShotExternalSource';
import type { ShotSelection } from './ShotSelection';
import type { ShotVideoPlan } from './ShotVideoPlan';
/**
 * 镜头内按稳定身份记录用途和动作范围，顺序只决定展示与衔接。
 */
export type ShotProductionPosition = {
    position_id: string;
    purpose: 'start_frame' | 'end_frame' | 'key_frame' | 'video' | 'segment' | 'external' | 'live_action' | 'audio' | 'black' | 'post' | 'note';
    start?: string;
    end?: string;
    handoff?: string;
    intent?: string;
    /**
     * 预计使用秒数，不含生成余量，不作为成片实长或裁剪指令。
     */
    use_seconds?: (number | null);
    selection?: (ShotSelection | null);
    external_sources?: Array<ShotExternalSource>;
    /**
     * 主动解除最后来源后，仅在用户明确选择重建时补卡。
     */
    manual_rebuild?: boolean;
    video_plan?: (ShotVideoPlan | null);
};
