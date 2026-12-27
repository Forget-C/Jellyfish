/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 本镜按原件确认的手记和处理意向，不授权助手观察或触发实际重做。
 */
export type ShotContinuityNote = {
    observation: string;
    decision: '暂缓' | '接受差异' | '本镜例外' | '核对共同要求' | '另行重做';
};
