/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantPoint } from './CanvasAssistantPoint';
/**
 * Read-only snapshot limited to the requested targets and adopted sources.
 */
export type CanvasAssistantReadContext = {
    revision: number;
    scope: 'selection' | 'canvas';
    target_card_ids: Array<string>;
    cards: Array<Record<string, any>>;
    display_titles?: Record<string, string>;
    edges?: Array<Record<string, any>>;
    check_issue?: (Record<string, any> | null);
    appearances?: Record<string, Record<string, any>>;
    production_context?: Record<string, Record<string, any>>;
    observed_card_ids?: (Array<string> | null);
    layout_positions?: (Record<string, CanvasAssistantPoint> | null);
};
