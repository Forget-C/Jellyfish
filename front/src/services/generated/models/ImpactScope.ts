/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅返回选章所需的正式内容摘要和当前额度，执行时仍需重新核实。
 */
export type ImpactScope = {
    instance: (string | null);
    executable: boolean;
    characters: number;
    identities: number;
    decisions: number;
    links: number;
    limits: Record<string, Record<string, number>>;
};
