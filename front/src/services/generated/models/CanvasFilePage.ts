/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasFileRead } from './CanvasFileRead';
import type { CanvasFileSource } from './CanvasFileSource';
import type { Pagination } from './Pagination';
export type CanvasFilePage = {
    /**
     * 当前页数据
     */
    items: Array<CanvasFileRead>;
    /**
     * 分页信息
     */
    pagination: Pagination;
    sources: Array<CanvasFileSource>;
};

