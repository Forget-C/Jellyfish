/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * One committed event in a task's resumable stream.
 */
export type TaskEventRead = {
    task_id: string;
    cursor: number;
    type: string;
    payload: Record<string, any>;
};

