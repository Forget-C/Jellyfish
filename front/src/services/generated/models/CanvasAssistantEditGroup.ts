/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantChange } from './CanvasAssistantChange';
/**
 * One selectable group of changes which share an approval decision.
 */
export type CanvasAssistantEditGroup = {
    id: string;
    title: string;
    suggestion?: (string | null);
    edits: Array<CanvasAssistantChange>;
    state?: 'pending' | 'rejected' | 'applied' | 'superseded';
    reviewed_cards?: Array<string>;
    /**
     * Card identities the user must review before the group can be approved.
     */
    readonly review_cards: Array<string>;
};

