/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasFileSource } from './CanvasFileSource';
import type { CanvasFileUsage } from './CanvasFileUsage';
import type { FileType } from './FileType';
export type CanvasFileRead = {
    file_id: string;
    name: string;
    media_type: FileType;
    created_at: string;
    thumbnail?: (string | null);
    sources: Array<CanvasFileSource>;
    used_by: Array<CanvasFileUsage>;
};

