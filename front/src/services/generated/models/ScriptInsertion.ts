/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 补入是新项。场内位置由前一项的稳定标识确定，空值表示场首。
 */
export type ScriptInsertion = {
    target: string;
    scene_id: string;
    position: number;
    after?: (string | null);
    kind: 'action' | 'dialogue' | 'description' | 'sound' | 'screen_text' | 'transition' | 'note';
};
