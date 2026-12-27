/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlayerImage } from './PlayerImage';
/**
 * 参与者在镜内承担的动作。替身为文字说明，未绑定真实选角。
 */
export type ActionSpan = {
    id: string;
    action: string;
    start_seconds: number;
    end_seconds: number;
    performer?: string;
    reference?: (PlayerImage | 'none' | 'review' | null);
};
