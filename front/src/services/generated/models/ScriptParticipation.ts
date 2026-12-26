/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 一次出现的职责与表现独立于场内身份，空列表表示未明确。
 */
export type ScriptParticipation = {
    medium_id?: (string | null);
    roles?: Array<'speaker' | 'addressee' | 'listener' | 'source'>;
    modes?: Array<'present' | 'voice' | 'hidden' | 'media' | 'memory' | 'imagined' | 'mentioned' | 'reflection'>;
};
