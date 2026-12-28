/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 本层决定存在且演员为空表示明确暂不选角，失效或待核对时不得沿用上级。
 */
export type LocalCastRead = {
    character_id: string;
    character_name: string;
    actor_id: (string | null);
    actor_name: (string | null);
    status: 'valid' | 'unavailable' | 'review';
};
