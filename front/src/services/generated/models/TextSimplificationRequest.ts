/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 提交或重放一次文本精简，章节身份仅用于任务归属。
 */
export type TextSimplificationRequest = {
    /**
     * 待精简的完整原文
     */
    script_text: string;
    /**
     * 业务操作的请求标识
     */
    request_id: string;
    chapter_id?: (string | null);
};

