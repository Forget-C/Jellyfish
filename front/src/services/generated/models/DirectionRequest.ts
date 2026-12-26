/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type DirectionRequest = {
    /**
     * 以本条所属场次补缺美术、摄影及本条声音
     */
    collaboration?: ('combined' | 'split' | null);
    /**
     * 仅为指定剧本条目生成声音候选
     */
    sound?: boolean;
    /**
     * 为指定场次单独生成摄影方向
     */
    camera?: boolean;
    /**
     * 美术任务传项目场所编号或空串表示仅用文字，与摄影、声音互斥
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
     * 指定场次或条目 ID，空字符串表示方案拍摄范围内的完整阐述
     */
    target: string;
};

