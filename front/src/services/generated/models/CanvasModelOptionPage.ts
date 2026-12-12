/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasModelOption } from './CanvasModelOption';
/**
 * A filtered page with a continuation only when another match exists.
 */
export type CanvasModelOptionPage = {
    items: Array<CanvasModelOption>;
    next_cursor?: (string | null);
};

