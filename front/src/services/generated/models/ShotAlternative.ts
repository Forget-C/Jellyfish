/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasProductionPosition } from './CanvasProductionPosition';
/**
 * 整镜必须显式指定，避免失效片段意外扩大替代范围。
 */
export type ShotAlternative = {
    alternative_id: string;
    is_official?: boolean;
    replaces: (string | Array<string>);
    production_positions?: Array<CanvasProductionPosition>;
};
