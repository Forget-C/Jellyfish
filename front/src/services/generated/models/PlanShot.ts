/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DialogueBeat } from './DialogueBeat';
import type { ShotBeat } from './ShotBeat';
import type { ShotSourceRange } from './ShotSourceRange';
import type { ShotStaging } from './ShotStaging';
/**
 * 方案内稳定镜头编号与正式剧本条目，列表位置仅表示呈现顺序。
 */
export type PlanShot = {
    intent: string;
    picture?: string;
    sound?: string;
    technique: string;
    staging?: (ShotStaging | null);
    duration: number;
    id: string;
    item_ids: Array<string>;
    beats?: Array<(ShotBeat | DialogueBeat)>;
    source_ranges?: Record<string, ShotSourceRange>;
    /**
     * 本镜已确认局部重做
     */
    redesigned?: boolean;
    /**
     * 原稿指定镜号，创建后保留
     */
    original_number?: (string | null);
    /**
     * 人工时长上限，独立于预计时长
     */
    limit_seconds?: (number | null);
};
