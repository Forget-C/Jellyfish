/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type DesignUpdateReceipt = {
    canvas_id: string;
    canvas_revision: number;
    applied: Record<string, Array<'camera' | 'intent' | 'picture' | 'sound' | 'duration' | 'continuity'>>;
    kept?: Record<string, Array<'camera' | 'intent' | 'picture' | 'sound' | 'duration' | 'continuity'>>;
};
