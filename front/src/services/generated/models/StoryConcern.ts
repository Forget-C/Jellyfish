/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SplitPreview } from './SplitPreview';
import type { StoryIdentity } from './StoryIdentity';
import type { StoryRelation } from './StoryRelation';
/**
 * One current fact may have several reasons to review it.
 */
export type StoryConcern = {
    id: string;
    reasons: Array<'identity' | 'duplicate' | 'dispute' | 'unsupported' | 'stage' | 'ownership' | 'split' | 'defer'>;
    identity: StoryIdentity;
    peer?: (StoryIdentity | null);
    relation?: (StoryRelation | null);
    fact_id?: (string | null);
    role_id?: (string | null);
    note_index?: (number | null);
    split?: (SplitPreview | null);
    unassigned?: (Array<string> | null);
};

