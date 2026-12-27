/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PositionPrompt } from './PositionPrompt';
import type { PromptCorrection } from './PromptCorrection';
import type { PromptDraft } from './PromptDraft';
import type { ShotReview } from './ShotReview';
import type { StructureRequest } from './StructureRequest';
export type DirectionRequest = {
    /**
     * 本人同一方案内同批分镜任务的共用操作编号。重试沿用原编号，省略表示单独授权。
     */
    storyboard_operation_id?: (string | null);
    prompt_correction?: (PromptCorrection | null);
    /**
     * 只读核对单份正文或同镜同拍法按时序连续的片段正文
     */
    prompt_review?: (Array<PositionPrompt> | null);
    /**
     * 单独授权对该位置的现稿和已选引用智能编写
     */
    writing?: (PromptDraft | null);
    shot_review?: (ShotReview | null);
    structure?: (StructureRequest | null);
    /**
     * 单独授权等待指定前场正式分镜齐备后自动生成一次本场草案
     */
    wait_for_scene?: (string | null);
    /**
     * 生成待审文字分镜，指定 shot_review 时核对已保存分镜
     */
    storyboard?: boolean;
    object_question?: ('missing' | 'group' | 'independent' | 'appearance' | null);
    /**
     * 仅为指定剧本条目生成走位候选
     */
    blocking?: boolean;
    /**
     * 单独生成指定剧本参与者的本场表演
     */
    performance?: boolean;
    /**
     * 仅为指定剧本场次生成剪辑候选
     */
    editing?: boolean;
    /**
     * 另授权调度与导演核对本场受阻的摄影任务，只可提出摄影候选
     */
    coordinate_from?: (string | null);
    /**
     * 以本条所属场次补缺美术、摄影及本条声音
     */
    collaboration?: ('combined' | 'split' | null);
    /**
     * 仅为指定剧本条目生成声音候选
     */
    sound?: boolean;
    /**
     * 摄影单项另授权核对本场声音、剪辑和参考用途文字，不发送图片
     */
    reveal_check?: boolean;
    /**
     * 为指定场次单独生成摄影方向
     */
    camera?: boolean;
    /**
     * 单项美术或协作补缺美术可指定项目场所编号，空串表示仅用文字，不可借协作更换已有场所
     */
    art_place?: (string | null);
    /**
     * 只指导本次所选专业和位置的判断
     */
    suggestion?: string;
    edit_token: string;
    redo?: boolean;
    request_id: string;
    revision: number;
    /**
     * 指定场次或条目 ID，表演使用参与者 ID，空字符串表示方案拍摄范围内的完整阐述
     */
    target: string;
};
