/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CastingCharacter } from './CastingCharacter';
/**
 * 只有适用的明确默认才提供可提交的依据。
 */
export type PlanCastingSuggestion = {
    scene_id: string;
    name: string;
    stage?: string;
    candidates?: Array<CastingCharacter>;
    default_id?: (string | null);
    basis?: (string | null);
    reason?: ('stage' | 'review' | 'unlinked' | 'invalid' | 'candidate' | 'empty' | null);
};
