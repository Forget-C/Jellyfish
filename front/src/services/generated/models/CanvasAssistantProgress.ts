/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantAttachment } from './CanvasAssistantAttachment';
import type { CanvasAssistantExecutionBudget } from './CanvasAssistantExecutionBudget';
import type { CanvasAssistantReadCard } from './CanvasAssistantReadCard';
import type { CanvasAssistantSkillLoad } from './CanvasAssistantSkillLoad';
import type { CanvasAssistantSkillUse } from './CanvasAssistantSkillUse';
import type { CanvasAssistantSubtask } from './CanvasAssistantSubtask';
import type { ChatToolCall } from './ChatToolCall';
/**
 * Evidence available while the leased turn is still running.
 */
export type CanvasAssistantProgress = {
    reply?: (string | null);
    streaming?: (boolean | null);
    error_code?: (string | null);
    execution_budget?: (CanvasAssistantExecutionBudget | null);
    tool_call?: (ChatToolCall | null);
    tool_calls?: Array<ChatToolCall>;
    phase?: ('waiting_model' | 'reasoning' | 'generating_proposal' | 'validating_proposal' | null);
    phase_started_at?: Record<string, string>;
    duplicate_call_id?: (string | null);
    request_id: string;
    scope?: ('selection' | 'canvas' | null);
    revision?: (number | null);
    target_card_ids?: Array<string>;
    observed_card_ids?: Array<string>;
    read_cards?: Array<CanvasAssistantReadCard>;
    model_id: string;
    skills?: Array<CanvasAssistantSkillUse>;
    skill_loads?: Array<CanvasAssistantSkillLoad>;
    attachments?: Array<CanvasAssistantAttachment>;
    active_tasks?: Record<string, string>;
    subtasks?: Array<CanvasAssistantSubtask>;
};
