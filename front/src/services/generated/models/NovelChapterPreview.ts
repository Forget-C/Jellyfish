/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type NovelChapterPreview = {
    /**
     * 章节序号，从 1 开始
     */
    index: number;
    /**
     * 识别到的章节标题
     */
    title: string;
    /**
     * 该章字数
     */
    characters: number;
    /**
     * 正文开头片段，便于确认切分是否正确
     */
    preview: string;
};

