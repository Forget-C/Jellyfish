/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { TaskDisplayField } from './TaskDisplayField';
/**
 * A renderer choice over one field or the task's ordered file outputs.
 */
export type TaskDisplaySection = {
    field: string;
    label: string;
    description?: (string | null);
    value_labels?: Record<string, string>;
    kind: 'text' | 'list' | 'media';
    fields?: Array<TaskDisplayField>;
};

