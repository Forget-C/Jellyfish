/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantSkillUse } from './CanvasAssistantSkillUse';
import type { PlanDiscussion } from './PlanDiscussion';
export type PlanExchange = {
    after_canvas_sequence?: number;
    command: PlanDiscussion;
    label: string;
    model_id: string;
    reply: (string | null);
    skills: (Array<CanvasAssistantSkillUse> | null);
};
