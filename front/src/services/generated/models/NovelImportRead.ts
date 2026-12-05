/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type NovelImportRead = {
    /**
     * 目标项目 ID
     */
    project_id: string;
    /**
     * 实际写入的章节数
     */
    imported: number;
    /**
     * 写入的章节 ID，按章节顺序
     */
    chapter_ids: Array<string>;
};

