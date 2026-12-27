import { useDesignFocus } from './designFocus'
import { confirmPlanDiscard } from './confirmPlanDiscard'
import { Alert, Button, Checkbox, Input, InputNumber, Space } from 'antd'
import { useState } from 'react'
import type { CuePlacement, PlanDirection, PlanRead, SharedCue } from '../../../../services/generated'
import { uiText, useUiText } from '../../../../uiText'

type Scene = PlanRead['structured_script']['scenes'][number]
const fresh = (ordinal: number): CuePlacement => ({ ordinal, position: '', start: ordinal - 1, duration: 1, replay: false })
const end = (row: CuePlacement) => Number((row.start + row.duration).toFixed(9))

type Cues = Record<string, SharedCue>

// 核对本场所有受影响位置。改动触发动作也要检查已采用的反应。
function cueIssues(scene: Scene, cues: Cues) {
  const problems: string[] = []
  const finalEnd = (cue: SharedCue) => Math.max(0, ...cue.placements.filter(row => !row.replay && row.ordinal === cue.count).map(end))
  for (const item of scene.items) {
    const cue = cues[item.id]
    if (!cue) continue
    const seen = new Map<number, number>()
    const trigger = cues[cue.after]
    for (const row of [...cue.placements].sort((a, b) => a.start - b.start)) {
      const prefix = item.text + ' · ' + row.position + ' · '
      const count = row.ordinal
      if (trigger && row.start < finalEnd(trigger))
        problems.push(prefix + uiText('反应提前，最早 {{seconds}} 秒开始', { seconds: finalEnd(trigger) }))
      if (row.replay) {
        if ((seen.get(count) ?? Infinity) > row.start) problems.push(prefix + uiText('须等对应事件结束后再重现'))
      } else if (seen.has(count)) problems.push(prefix + uiText('第 {{count}} 次重复，会多发生一次', { count }))
      else {
        if (count !== seen.size + 1) problems.push(prefix + uiText('发生次序与开始时间不符'))
        seen.set(count, end(row))
      }
    }
    for (let count = 1; count <= cue.count; count++) {
      if (!seen.has(count)) problems.push(item.text + ' · ' + uiText('缺少第 {{count}} 次，触发依据不完整', { count }))
    }
    if (seen.size > cue.count) problems.push(item.text + ' · ' + uiText('超出剧情次数'))
  }
  return problems
}

// 场内共享时间原点，最晚结束位置自然含停顿和延迟。场间按顺序累计。
function CueEstimate({ plan }: { plan: PlanRead }) {
  const t = useUiText()
  const cues = plan.direction?.cues
  if (!cues) return null
  let total = 0
  const lines: string[] = []
  const check = (id: string, label: string, seconds: number) => {
    const limit = plan.requirements?.timings?.[id]
    for (const value of new Set([limit?.exact, limit?.target])) {
      if (value && seconds > value) lines.push(label + ' · ' + t('已安排 {{seconds}} 秒，超出 {{value}} 秒的要求', { seconds, value }))
    }
  }
  plan.structured_script.scenes.forEach((scene, i) => {
    if (!plan.shooting_order.includes(scene.id)) return
    let duration = 0
    for (const item of scene.items) {
      const rows = cues[item.id]?.placements
      if (!rows) continue
      const finish = Math.max(...rows.map(end))
      duration = Math.max(duration, finish)
      check(item.id, item.text, Number((finish - Math.min(...rows.map(row => row.start))).toFixed(9)))
    }
    check(scene.id, t('第 {{count}} 场', { count: i + 1 }), duration)
    total += duration
  })
  total = Number(total.toFixed(9))
  check('', t('整个方案'), total)
  return <>
    <p>{t('已安排 {{seconds}} 秒，含停顿和重现，重叠只计一次。', { seconds: total })}</p>
    {!!lines.length && <Alert type="warning" showIcon message={lines.join(' / ')}
      description={t('保留动作和对白，可延长时长，或调整停顿与声画重叠。')} />}
  </>
}

export function CueSummary({ plan, open }: { open?: boolean; plan?: PlanRead | null }) {
  const t = useUiText()
  const cues = plan?.direction?.cues
  if (!cues || !plan) return null
  return <details open={open} style={{ overflowWrap: 'anywhere' }}>
    <summary>{t('已采用的共用声画时机')}</summary>
    {plan.structured_script.scenes.map((scene, index) => plan.shooting_order.includes(scene.id) && scene.items.map(item => {
      const cue = cues[item.id]
      if (!cue) return null
      const trigger = scene.items.find(row => row.id === cue.after)
      return <p key={item.id}>{t('第 {{count}} 场', { count: index + 1 })} · {item.text} · {t('剧情次数')} {cue.count}
        {trigger && <> · {t('等到结束再反应')} · {trigger.text}</>}
        {cue.placements.map((row, i) => <span key={i}> / {row.position} · {row.replay && t('重现') + ' '}#{row.ordinal} · {row.start}–{end(row)} s</span>)}
      </p>
    }))}
  </details>
}

export function ShootingCues({ scenes, order, plan, busy, adopt, reportRisk }: {
  scenes: Scene[]; order: string[]; plan?: PlanRead | null; busy: boolean
  adopt: (value: PlanDirection) => Promise<boolean>; reportRisk: (dirty: boolean) => void
}) {
  const t = useUiText()
  const [key, setKey] = useState('')
  const [draft, setDraft] = useState<SharedCue>({ count: 1, after: '', placements: [fresh(1)] })
  const saved = plan?.direction?.cues ?? {}
  const items = scenes.flatMap((scene, i) => order.includes(scene.id) ? scene.items.map(item =>
    ({ ...item, scene, label: t('第 {{count}} 场', { count: i + 1 }) + ' · ' + item.text })) : [])
  const item = items.find(row => row.id === key)
  const problems = item ? cueIssues(item.scene, { ...saved, [key]: draft }) : []
  const [dirty, setDirty] = useState(false)
  const choose = (id: string) => {
    setDirty(false)
    setKey(id)
    setDraft(saved[id] ?? { count: 1, after: '', placements: [fresh(1)] })
    reportRisk(false)
  }
  const edit = (patch: Partial<SharedCue>) => {
    setDraft({ ...draft, ...patch })
    setDirty(true)
    reportRisk(true)
  }
  const patchRow = (i: number, change: Partial<CuePlacement>) =>
    edit({ placements: draft.placements.map((row, n) => n === i ? { ...row, ...change } : row) })
  const submit = async () => {
    const cues = { ...saved, [key]: { ...draft, placements: draft.placements.map(row => ({ ...row, position: row.position.trim() })).sort((a, b) => a.start - b.start) } }
    if (await adopt({ statement: '', decisions: {}, ...plan?.direction, cues })) choose('')
  }
  const focus = useDesignFocus('cues', id => { if (!dirty) choose(id) }, busy, '')
  return <section ref={focus} tabIndex={-1} aria-label={t('共用声画时机')} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
    <Space wrap><strong>{t('共用声画时机')}</strong>
      {!key && <Button disabled={busy || !items.length} onClick={() => choose(items[0].id)}>{t('编辑声画时机')}</Button>}
    </Space>
    <CueSummary plan={plan} open />
    {plan && <CueEstimate plan={plan} />}
    {key && <>
      <p>{t('从场首起算。跨段对白用同一条，在位置注明各段。重现仅增加播放时间。')}</p>
      <label>{t('剧情条目')} <select aria-label={t('剧情条目')} style={{ maxWidth: '100%' }} value={key} onChange={async e => {
          const next = e.target.value
          if (!dirty || await confirmPlanDiscard(t('放弃未采用的声画时机？'))) choose(next)
        }}>
        {items.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
      </select></label>
      <Space wrap>
        <label>{t('剧情次数')} <InputNumber aria-label={t('剧情次数')} min={1} max={100} precision={0} disabled={item?.kind === 'dialogue'} value={draft.count}
          onChange={count => {
            if (count && Number.isInteger(count) && count <= 100 && count > 0)
              edit({ count, placements: [...draft.placements, ...Array.from({ length: count - draft.placements.length }, (_, i) => fresh(draft.placements.length + i + 1))] })
          }} /></label>
        <label>{t('等到结束再反应')} <select aria-label={t('等到结束再反应')} style={{ maxWidth: '100%' }} value={draft.after} onChange={e => edit({ after: e.target.value })}>
          <option value="">{t('无触发条件')}</option>
          {item?.scene.items.filter(row => row.id !== key && saved[row.id]).map(row => <option key={row.id} value={row.id}>{row.text}</option>)}
        </select></label>
      </Space>
      {draft.placements.map((row, i) => <div key={i} style={{ marginBlock: 8 }}><Space wrap>
        <label>{t('位置')} {i + 1}<Input aria-label={t('位置') + ' ' + (i + 1)} maxLength={200} value={row.position} onChange={e => patchRow(i, { position: e.target.value })} /></label>
        {(['ordinal', 'start', 'duration'] as const).map(field => <label key={field}>
          {t({ ordinal: '第几次', start: '开始秒', duration: '持续秒' }[field])} {i + 1}
          <InputNumber aria-label={t({ ordinal: '第几次', start: '开始秒', duration: '持续秒' }[field]) + ' ' + (i + 1)} min={field === 'ordinal' ? 1 : field === 'duration' ? 0.001 : 0} max={field === 'ordinal' ? 100 : 86400}
            precision={field === 'ordinal' ? 0 : 3} value={row[field]} onChange={value => value !== null && patchRow(i, { [field]: value })} />
        </label>)}
        <Checkbox checked={row.replay} onChange={e => patchRow(i, { replay: e.target.checked })}>{t('重现')} {i + 1}</Checkbox>
        <Button disabled={draft.placements.length === 1} onClick={() => edit({ placements: draft.placements.filter((_, n) => n !== i) })}>{t('移除位置')} {i + 1}</Button>
      </Space></div>)}
      {!!problems.length && <Alert type="error" showIcon message={problems.join(' / ')} />}
      <Space wrap>
        <Button disabled={draft.placements.length >= 200} onClick={() => edit({ placements: [...draft.placements, fresh(draft.count)] })}>{t('增加位置')}</Button>
        <Button onClick={() => choose('')}>{t('取消')}</Button>
        <Button type="primary" disabled={busy || !item || !!problems.length || draft.placements.some(row => !row.position.trim())} onClick={() => void submit()}>{t('采用声画时机')}</Button>
      </Space>
    </>}
  </section>
}
