/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorPhotoChoice } from './ActorPhotoChoice';
import type { AlternativeChoice } from './AlternativeChoice';
import type { ApplyDesign } from './ApplyDesign';
import type { CorrectionChoice } from './CorrectionChoice';
import type { LocalCast } from './LocalCast';
import type { LookPhotoChoice } from './LookPhotoChoice';
import type { ManualObject } from './ManualObject';
import type { MergeShots } from './MergeShots';
import type { ObjectDecision } from './ObjectDecision';
import type { ObjectDesign } from './ObjectDesign';
import type { ObjectReview } from './ObjectReview';
import type { ParticipantArrangement } from './ParticipantArrangement';
import type { PlanCast } from './PlanCast';
import type { PlanDirection } from './PlanDirection';
import type { PlanRequirements } from './PlanRequirements';
import type { PlanShot } from './PlanShot';
import type { PlanVideoSelection } from './PlanVideoSelection';
import type { PositionPrompt } from './PositionPrompt';
import type { SceneCharacter } from './SceneCharacter';
import type { SharedLook } from './SharedLook';
import type { SplitShot } from './SplitShot';
import type { StillPosition } from './StillPosition';
import type { VideoAlternative } from './VideoAlternative';
import type { VideoPosition } from './VideoPosition';
export type PlanSave = {
    /**
     * 新建方案按参与者提交项目默认选角预览依据
     */
    project_defaults?: (Record<string, string> | null);
    local_cast?: (LocalCast | null);
    look_photo?: (LookPhotoChoice | null);
    actor_photo?: (ActorPhotoChoice | null);
    write_prompt?: (PositionPrompt | null);
    corrections?: (CorrectionChoice | null);
    /**
     * 按位置新增或修改一项图片或外部安排
     */
    plan_still?: (StillPosition | null);
    plan_alternative?: (VideoAlternative | null);
    choose_alternative?: (AlternativeChoice | null);
    /**
     * 同镜主拍法的完整视频安排
     */
    plan_video?: (Array<VideoPosition> | null);
    /**
     * 采用本修订明确授权的结构建议
     */
    adopt_structure?: (string | null);
    /**
     * 采用已审分镜任务中的合格镜头
     */
    adopt_draft?: (string | null);
    /**
     * 省略时新方案使用可规划默认模型，已有方案保持原值
     */
    video_selection?: (PlanVideoSelection | null);
    apply_design?: (ApplyDesign | null);
    add_shot?: (PlanShot | null);
    edit_shot?: (PlanShot | null);
    merge_shots?: (MergeShots | null);
    split_shot?: (SplitShot | null);
    move_shot?: (string | null);
    delete_shot?: (string | null);
    /**
     * 本次已核对原稿保护要求，限所见方案修订
     */
    confirm_original?: boolean;
    /**
     * 插入或移动后的呈现镜号，从 1 起。新增省略则追加
     */
    shot_position?: (number | null);
    edit_token: string;
    /**
     * 创作者明确排除候选中的剧情变化建议
     */
    exclude_story_change?: boolean;
    /**
     * 采用专业候选时传入原任务编号
     */
    direction_task_id?: (string | null);
    /**
     * 主动核对时提交所见项目要求，仅用于写入前检查，不存入方案
     */
    expected_project_requirements?: (PlanRequirements | null);
    /**
     * 整体替换本方案要求，省略或 null 保留原值
     */
    requirements?: (PlanRequirements | null);
    object_decision?: (ObjectDecision | null);
    shared_look?: (SharedLook | null);
    object_design?: (ObjectDesign | null);
    plan_cast?: (PlanCast | null);
    scene_character?: (SceneCharacter | null);
    arrangement?: (ParticipantArrangement | null);
    object_review?: (ObjectReview | null);
    add_object?: (ManualObject | null);
    /**
     * 明确采用时提交完整决定，省略保留原值
     */
    direction?: (PlanDirection | null);
    name: string;
    basis_version: string;
    /**
     * 首次创建传 0，更新传上次读取的修订
     */
    revision: number;
    /**
     * 按计划拍摄顺序排列的场次 ID，省略保留原范围
     */
    shooting_order?: (Array<string> | null);
};
