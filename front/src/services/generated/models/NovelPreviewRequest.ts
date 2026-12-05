/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type NovelPreviewRequest = {
    /**
     * 识别不到章节标题时，每多少行切一章
     */
    chunk_lines?: number;
    /**
     * 少于该行数的片段并入下一章，避免目录页被当成正文
     */
    min_lines?: number;
    /**
     * 小说全文
     */
    text: string;
};

