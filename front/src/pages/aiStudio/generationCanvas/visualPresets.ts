import { userDesignField } from './designFieldMetadata'
import type { DesignField } from '../../../services/generated'

type VisualPresetFields = Record<string, DesignField>
export type VisualPreset = { category?: string; id: string; name: string; explanation: string; look: string; fields: VisualPresetFields; video?: string; steps?: string[]; diagram?: string }
const field = (text: string): DesignField => userDesignField({ text })
export const designPresets: Record<string, VisualPreset[]> = {
  'direction.shot': [
    { id: 'reaction', name: '反应揭示', look: 'performance', diagram: 'shot', steps: ['刺激', '反应', '结果'], explanation: '用人物反应揭示刺激的影响。', fields: { narrative_role: field('通过人物反应揭示刺激的影响'), visible_result: field('让反应后的状态变化清晰可见') } },
    { id: 'result', name: '结果确认', look: 'performance', diagram: 'shot', steps: ['行动', '结果', '确认'], explanation: '让行动结果成为清晰的可见依据。', fields: { narrative_role: field('确认前一行动带来的结果'), visible_result: field('清楚呈现结果状态，保留足够的辨认信息') } },
  ],
  'direction.criterion': [{ look: 'performance', diagram: 'criterion', id: 'observable', name: '动作结果可辨', steps: ['观察', '辨认', '判断'], explanation: '提供可观察标准，不自动作出验收结论。', fields: { standard: field('能够辨认关键动作的发生及结果状态；判断依据应在实际画面中可观察') } }],
}

export function applyPreset<T extends VisualPresetFields>(fields: T, preset: VisualPreset): T {
  return { ...fields, ...Object.fromEntries(Object.entries(preset.fields).map(([key, value]) => [key, { ...fields[key as keyof T], ...value, ...('document' in (fields[key as keyof T] || {}) ? { document: null } : {}) }])) }
}
