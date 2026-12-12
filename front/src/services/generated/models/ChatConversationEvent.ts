/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ConversationReset } from './ConversationReset';
/**
 * Synchronize the replacement of one conversation across its observers.
 */
export type ChatConversationEvent = {
    session_id: string;
    turn_id: (string | null);
    cursor: number;
    type: string;
    payload: ConversationReset;
    occurred_at?: (string | null);
    target_version?: (string | null);
    group_ids?: (Array<string> | null);
    subject?: (string | null);
    category: 'conversation';
    detail?: null;
};

