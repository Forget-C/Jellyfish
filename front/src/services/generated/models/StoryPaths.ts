/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PathStep } from './PathStep';
/**
 * Only whole paths and their endpoint names are returned.
 */
export type StoryPaths = {
    paths: Array<Array<PathStep>>;
    names: Record<string, string>;
    basis: string;
    status: 'complete' | 'no_match' | 'limited';
    reason?: ('nodes' | 'relations' | 'paths' | null);
};
