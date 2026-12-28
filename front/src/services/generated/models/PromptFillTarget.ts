/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PositionPromptImage } from './PositionPromptImage';
export type PromptFillTarget = {
    shot_card_id: string;
    card_id: string;
    position_id: string;
    text: string;
    references: Array<PositionPromptImage>;
    blocked: (string | null);
};
