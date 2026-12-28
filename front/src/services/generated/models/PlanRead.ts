/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdoptedScript } from './AdoptedScript';
import type { FirstDeliveryReceipt } from './FirstDeliveryReceipt';
import type { KeptDesign } from './KeptDesign';
import type { ObjectDesignRead } from './ObjectDesignRead';
import type { PlanActor } from './PlanActor';
import type { PlanDirection } from './PlanDirection';
import type { PlanRequirements } from './PlanRequirements';
import type { PlanShot } from './PlanShot';
import type { PositionPromptRead } from './PositionPromptRead';
import type { ProductionHistory } from './ProductionHistory';
import type { ProductionObject } from './ProductionObject';
import type { ReviewedProposal } from './ReviewedProposal';
import type { SharedLookRead } from './SharedLookRead';
import type { ShotDesign } from './ShotDesign';
import type { ShotIssue } from './ShotIssue';
import type { ShotMergeRecord } from './ShotMergeRecord';
import type { ShotSplitRecord } from './ShotSplitRecord';
import type { ShotTiming } from './ShotTiming';
import type { ShotWithdrawal } from './ShotWithdrawal';
import type { StillPosition } from './StillPosition';
import type { VideoAlternativeRead } from './VideoAlternativeRead';
import type { VideoPosition } from './VideoPosition';
export type PlanRead = {
    id: string;
    name: string;
    revision: number;
    /**
     * 按制作角色编号保存的本方案实际选角
     */
    plan_cast?: Record<string, PlanActor>;
    withdrawals?: Array<ShotWithdrawal>;
    kept_designs?: Record<string, Record<string, KeptDesign>>;
    /**
     * 按镜卡、字段保留最近实际应用的值，缺项沿用加入时依据
     */
    applied_designs?: Record<string, Record<string, string>>;
    /**
     * 首交后双方仅改名时可复用的画布修订，仍需核对实际画布
     */
    renamed_canvas_revision?: (number | null);
    /**
     * 按实际加入顺序保留各批补镜对应
     */
    additions?: Array<FirstDeliveryReceipt>;
    first_delivery?: (FirstDeliveryReceipt | null);
    production_history?: (ProductionHistory | null);
    position_prompts?: Array<PositionPromptRead>;
    shot_issues?: Array<ShotIssue>;
    shot_timing?: Record<string, ShotTiming>;
    shot_designs?: Record<string, Array<ShotDesign>>;
    shot_merges?: Array<ShotMergeRecord>;
    shot_splits?: Array<ShotSplitRecord>;
    shots?: Array<PlanShot>;
    /**
     * 按任务内候选顺序记录正式镜头编号，未采用为 null
     */
    adopted_drafts?: Record<string, Array<(string | null)>>;
    still_positions?: Array<StillPosition>;
    alternatives?: Array<VideoAlternativeRead>;
    video_positions?: Array<VideoPosition>;
    /**
     * 按正式场次保存的目标模型编号，null 仅做设计
     */
    video_models?: Record<string, (string | null)>;
    requirements: (PlanRequirements | null);
    chapter_id: string;
    basis_version: string;
    structured_script: AdoptedScript;
    shared_looks?: (Array<SharedLookRead> | null);
    object_designs?: (Array<ObjectDesignRead> | null);
    object_reviews?: Array<ReviewedProposal>;
    production_objects?: Array<ProductionObject>;
    shooting_order: Array<string>;
    direction: (PlanDirection | null);
    /**
     * 按专业和采用位置列出已变化的直接依据
     */
    design_reviews?: Record<string, Record<string, Array<string>>>;
    /**
     * 同步后留存的原决定，仅供核对，不作为正式依据
     */
    sync_reviews?: Array<string>;
};
