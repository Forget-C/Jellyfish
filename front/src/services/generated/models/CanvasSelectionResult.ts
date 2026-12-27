/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasRunAccepted } from './CanvasRunAccepted';
/**
 * 只有已持久化的受理带运行回执。
 */
export type CanvasSelectionResult = {
    card_id: string;
    status: 'accepted' | 'busy' | 'stale' | 'blocked' | 'unknown';
    receipt?: (CanvasRunAccepted | null);
    message?: (string | null);
};

