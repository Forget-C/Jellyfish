/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ProjectCreate } from './ProjectCreate';
/**
 * 导入目标：可以指定已有项目，也可以在建项目的同时导入。
 *
 * 两种方式都走同一个事务。分两步调用会踩到 ``get_db`` 在响应发出后才提交的窗口，
 * 从而偶发"项目不存在"，因此这里把"新建 + 导入"合成一次调用。
 */
export type NovelImportRequest = {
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
    /**
     * 导入到已有项目
     */
    project_id?: (string | null);
    /**
     * 新建项目并导入，与 project_id 二选一
     */
    project?: (ProjectCreate | null);
};

