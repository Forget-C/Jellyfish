/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { NovelChapterPreview } from './NovelChapterPreview';
export type NovelPreviewRead = {
    /**
     * 识别到的章节数
     */
    chapter_count: number;
    /**
     * 全文总字数
     */
    total_characters: number;
    /**
     * 切分方式：heading=识别到章节标题，uniform=未识别到标题，按行数均分
     */
    strategy: 'heading' | 'uniform';
    /**
     * 章节预览，最多返回前 50 章
     */
    chapters: Array<NovelChapterPreview>;
};

