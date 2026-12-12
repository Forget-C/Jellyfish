/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasDesignFieldDefinition } from './CanvasDesignFieldDefinition';
import type { CanvasInputPortDefinition } from './CanvasInputPortDefinition';
import type { CanvasOutputPortDefinition } from './CanvasOutputPortDefinition';
/**
 * 系统卡片类型的展示与端点声明，不包含供应商能力或执行状态。
 */
export type CanvasCardTypeDefinition = {
    type: string;
    type_version?: number;
    title: string;
    group: '基础内容' | '媒体处理' | '模型生成' | '导演工具箱';
    category?: ('设计与验收' | null);
    modality: 'text' | 'image' | 'video' | 'audio';
    inputs: Array<CanvasInputPortDefinition>;
    outputs: Array<CanvasOutputPortDefinition>;
    fields: Array<CanvasDesignFieldDefinition>;
    entries: Array<CanvasDesignFieldDefinition>;
};
