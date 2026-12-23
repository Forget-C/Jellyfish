/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按新建稿和请求标识核对同一次提交。
 */
export type IdeaRequest = {
    idea: string;
    draft: string;
    suggestion?: string;
    /**
     * 显式按原输入重试失败任务
     */
    retry_of_task_id?: (string | null);
    project_id: string;
    draft_id: string;
    request_id: string;
};
