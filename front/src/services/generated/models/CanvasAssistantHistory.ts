/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantExchange } from './CanvasAssistantExchange';
import type { CanvasAssistantInstruction } from './CanvasAssistantInstruction';
import type { CanvasAssistantPendingRequest } from './CanvasAssistantPendingRequest';
import type { CanvasAssistantProgress } from './CanvasAssistantProgress';
import type { CanvasAssistantQuestion } from './CanvasAssistantQuestion';
import type { CanvasAssistantQueueItem } from './CanvasAssistantQueueItem';
import type { PlanExchange } from './PlanExchange';
/**
 * Persisted exchanges for the selected canvas.
 */
export type CanvasAssistantHistory = {
    session_id: string;
    cursor: number;
    capabilities: Array<'snapshot' | 'send' | 'events' | 'stop' | 'approval' | 'question' | 'queue' | 'steer' | 'compact' | 'reset'>;
    conversation_generation?: (number | null);
    /**
     * 本人可在原方案回看的画布轮次
     */
    plan_canvas_sequences?: Array<number>;
    /**
     * 经首交双向核对的本人方案讨论，仅供查阅
     */
    plan_turns?: (Array<PlanExchange> | null);
    turns: Array<CanvasAssistantExchange>;
    pending_request?: (CanvasAssistantPendingRequest | null);
    pending_question?: (CanvasAssistantQuestion | null);
    pending_progress?: (CanvasAssistantProgress | null);
    pending_instructions?: Array<CanvasAssistantInstruction>;
    queue?: Array<CanvasAssistantQueueItem>;
    model_id?: (string | null);
    approval_mode?: 'manual' | 'automatic';
};
