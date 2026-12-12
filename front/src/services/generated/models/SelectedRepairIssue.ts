/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { EvidenceSpan } from './EvidenceSpan';
/**
 * 用户确认需要修复的原文问题。
 */
export type SelectedRepairIssue = {
    /**
     * 文字表达、语义、文本一致性或补充解释适用性
     */
    issue_type?: 'character_confusion' | 'spatial' | 'action_time' | 'prop_state' | 'fact' | 'language' | 'semantics' | 'explanation_scope';
    target?: 'source' | 'explanation';
    explanation_id?: (string | null);
    classification?: 'contradiction' | 'ambiguity' | 'optional';
    excerpt?: string;
    candidates?: Array<string>;
    /**
     * 涉及的角色候选（名字/称呼/ID 皆可，优先用原文称呼）
     */
    character_candidates?: Array<string>;
    /**
     * 问题表现及文字依据
     */
    description: string;
    /**
     * 处理建议（正文修复或解释核对）
     */
    suggestion: string;
    /**
     * 受影响的行号范围，形如 {start_line: x, end_line: y}
     */
    affected_lines?: (Record<string, number> | null);
    /**
     * 原文依据（可选）
     */
    evidence?: Array<EvidenceSpan>;
    /**
     * 允许修复所选摘录
     */
    resolution: string;
    /**
     * 用户对问题的处理意见
     */
    instruction?: string;
};

