/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ArtifactQuestion } from './ArtifactQuestion';
import type { ChatToolCall } from './ChatToolCall';
import type { ExperimentMessageRead } from './ExperimentMessageRead';
import type { LabModels } from './LabModels';
export type LabChatSnapshot = {
    session_id: string;
    cursor: number;
    capabilities: Array<string>;
    conversation_generation?: (number | null);
    active_turn: (string | null);
    models: LabModels;
    messages: Array<ExperimentMessageRead>;
    tool_calls?: Record<string, Array<ChatToolCall>>;
    partial_reply?: string;
    question?: (ArtifactQuestion | null);
};

