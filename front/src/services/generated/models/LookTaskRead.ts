/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetViewAngle } from './AssetViewAngle';
import type { LookGenerationRead } from './LookGenerationRead';
/**
 * 套别下可恢复的任务进度。
 */
export type LookTaskRead = {
    task_id: string;
    view_angle: AssetViewAngle;
    status: string;
    delivery_status?: (string | null);
    archive_action?: ('retrieve' | 'check_storage' | 'unavailable' | null);
    archive_source?: (string | null);
    archive_successor?: (string | null);
    submission_unknown?: boolean;
    archived_file_id?: (string | null);
    error?: (string | null);
    generation?: (LookGenerationRead | null);
};
