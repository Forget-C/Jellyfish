/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按 Unicode 字符定位的人工用途决定。相交片段可分别分类。
 */
export type SourceClassification = {
    id: string;
    start: number;
    end: number;
    excerpt: string;
    needs_review?: boolean;
    category: '剧情正文' | '剧本结构' | '背景设定' | '拍摄要求' | '连续性说明' | '跨集说明' | '待定事项' | '文档信息';
    marker?: ('场号' | '镜号' | '场数统计' | '时长估算' | '明示拍法' | '拍摄约束' | null);
    scope?: (string | null);
    keep?: Array<'故事身份' | '场次划分' | '对象提取' | '分镜设计' | '连续性' | '剧情事实'>;
    exclude?: Array<'故事身份' | '场次划分' | '对象提取' | '分镜设计' | '连续性' | '剧情事实'>;
    question?: (string | null);
};

