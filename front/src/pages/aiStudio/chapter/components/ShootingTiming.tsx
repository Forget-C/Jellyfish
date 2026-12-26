import { Alert, Input, InputNumber, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, PlanTiming } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Timings = Record<string, PlanTiming>
type Scenes = PlanRead['structured_script']['scenes']

// 只把明确数字当作硬条件。定性描述和区间原样供创作者核对。
function seconds(raw = '') {
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(秒钟?|s|分钟?|min)?$/i)
  return match ? Number(match[1]) * (/^(分|min)/i.test(match[2]) ? 60 : 1) : 0
}

export function ShootingTiming({ scenes, order, timings, change }: {
  scenes: Scenes; order: string[]; timings: Timings; change: (next: Timings) => void
}) {
  const t = useUiText()
  const [scope, select] = useState('')
  const value = timings[scope] ?? {}
  const edit = (patch: PlanTiming) => {
    const next = { ...timings, [scope]: { exact: null, target: null, pace: '', ...value, ...patch } }
    const row = next[scope]
    if (!row.exact && !row.target && !row.pace) delete next[scope]
    change(next)
  }
  const options = [{ id: '', label: t('整个方案'), raw: '' }]
  const warnings: string[] = []
  const check = (label: string, needed: number, limit?: number | null) => {
    if (limit && needed > limit) warnings.push(t('{{label}} 至少需要 {{needed}} 秒，超出 {{limit}} 秒。', { label, needed, limit }))
  }
  const plan = timings['']
  check(t('整个方案'), plan?.exact ?? 0, plan?.target)
  for (const [index, scene] of scenes.entries()) {
    const name = t('第 {{count}} 场', { count: index + 1 })
    options.push({ id: scene.id, label: name, raw: '' })
    const timing = timings[scene.id]
    const included = order.includes(scene.id)
    if (included) {
      check(name, timing?.exact ?? 0, timing?.target)
      check(name, timing?.exact ?? 0, plan?.exact ?? plan?.target)
    }
    // 动作、对白和声音可能重叠。未明确先后时只检查单项下界，不强行相加。
    for (const [i, item] of scene.items.entries()) {
      const label = name + ' · ' + (i + 1) + ' · ' + item.text.slice(0, 40)
      const raw = item.attributes?.duration ?? ''
      options.push({ id: item.id, label, raw })
      if (!included) continue
      const local = timings[item.id]
      const original = seconds(raw)
      if (original && local?.exact && original !== local.exact) {
        warnings.push(label + t(' 的原稿时长与硬性秒数不同。'))
      }
      const required = Math.max(original, local?.exact ?? 0)
      check(label, required, local?.target)
      check(label, required, timing?.exact ?? timing?.target)
      check(label, required, plan?.exact ?? plan?.target)
    }
  }
  const raw = options.find(option => option.id === scope)?.raw
  return <>
    <label>{t('时长范围')} <select value={scope} style={{ maxWidth: '100%' }} onChange={e => select(e.target.value)}>
      {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select></label>
    {raw && <div>{t('原稿时长')} · {raw}</div>}
    <Space wrap>
      <label>{t('目标秒数')} <InputNumber min={0.001} value={value.target ?? null} onChange={target => edit({ target })} /></label>
      <label>{t('硬性秒数')} <InputNumber min={0.001} value={value.exact ?? null} onChange={exact => edit({ exact })} /></label>
      <label>{t('节奏倾向')} <Input value={value.pace ?? ''} onChange={e => edit({ pace: e.target.value })} /></label>
    </Space>
    {!!warnings.length && <Alert type="warning" showIcon message={t('时长冲突')}
      description={<>{warnings.map((warning, i) => <div key={i}>{warning}</div>)}
        {t('可延长目标时长，或切换范围调整硬性条件。原稿要求请回剧本核对。')}</>} />}
  </>
}
