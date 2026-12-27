/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FilePlanLocation } from './FilePlanLocation';
import type { PlanTaskLoss } from './PlanTaskLoss';
/**
 * 未交付内容与本次解除、仍然共享的位置。
 */
export type PlanLoss = {
    id: string;
    chapter_id: string;
    name: string;
    revision: number;
    scenes: number;
    designs: Array<string>;
    objects: number;
    looks: number;
    editor: (string | null);
    tasks: Array<PlanTaskLoss>;
    references: Array<FilePlanLocation>;
    hidden_references: boolean;
};
