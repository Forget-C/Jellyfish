/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按指定层级和资源批准一项额度。
 */
export type SourceIncrement = {
    scope: 'task' | 'operation';
    resource: 'requests' | 'input' | 'output' | 'tools' | 'seconds' | 'corrections';
    amount: number;
};

