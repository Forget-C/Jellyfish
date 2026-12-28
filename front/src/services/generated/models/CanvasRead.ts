/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasDocument } from './CanvasDocument';
import type { CanvasSceneAssociation } from './CanvasSceneAssociation';
/**
 * 当前保存的内容和 CAS 修订。
 */
export type CanvasRead = {
    delivery_undo_revision?: (number | null);
    id: string;
    project_id?: (string | null);
    revision: number;
    document: CanvasDocument;
    source_changed?: (boolean | null);
    scene?: (CanvasSceneAssociation | null);
};
