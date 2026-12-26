/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type DirectionRequest = {
    /**
     * 只指导本次所选范围的导演判断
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
