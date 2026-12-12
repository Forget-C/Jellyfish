/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OutputIdentity } from './OutputIdentity';
/**
 * 随处理卡的稳定音轨出口更新，具体文件在读取候选时解析。
 */
export type ProcessingAudioExample = {
    id: string;
    source: OutputIdentity;
    file_id?: null;
    purpose?: 'positive' | 'negative';
    field_id?: (string | null);
    description?: string;
    start_ms?: (number | null);
    end_ms?: (number | null);
};

