import { originalItems } from './OriginalShots'
import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import type { ApplyDesign, PlanRead, PlanShot, ShotDesign } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { DesignFocus } from './designFocus'

const parts: Record<string, string> = {
  statement: '导演阐述', decisions: '导演决定', camera: '摄影方向', art: '美术方向', editing: '剪辑',
  sound: '声音', blocking: '走位', performance: '表演', spaces: '共享拍摄空间', cues: '共用声画时机', objects: '制作对象',
}
const statuses = {
  here: '本镜落实', elsewhere: '他镜承担', production: '留待制作', exception: '已确认例外', conflict: '存在冲突',
}
export type ShotDesignProps = {
  apply: (input: ApplyDesign) => Promise<boolean>
  locate: (target: DesignFocus) => void
  navigatingDisabled: boolean
}

function describe(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (!value || typeof value !== 'object') return ''
  return Object.values(value).map(describe).filter(Boolean).join(' · ')
}

/** 定位共同设计沿用各专业编辑器。单镜决定的依据取打开时的版本。 */
export function ShotDesigns({ shot, plan, apply, locate, navigatingDisabled, busy, reportRisk }: ShotDesignProps & {
  shot: PlanShot; plan: PlanRead; busy: boolean; reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [draft, setDraft] = useState<ApplyDesign>()
  const [revision, setRevision] = useState(0)
  const rows = plan.shot_designs?.[shot.id] ?? []
  const label = (index: number) => t('第 {{count}} 镜', { count: index + 1 })
  const open = (row: ShotDesign) => {
    setRevision(plan.revision)
    setDraft({ shot_id: shot.id, source: row.source, status: row.status ?? 'here',
      cue_start: row.cue_start, note: row.note ?? '', technique: shot.technique, other_id: row.other_id })
    reportRisk(true)
  }
  const close = () => { setDraft(undefined); reportRisk(false) }
  const submit = async () => {
    if (!draft || revision !== plan.revision) return
    if (await apply({ ...draft, note: draft.note.trim(), technique: draft.technique?.trim() })) close()
  }
  return <>{rows.map(row => {
    const part = ['statement', 'decisions'].includes(row.part) ? 'direction' : row.part
    const { content } = row
    const other = plan.shots?.findIndex(s => s.id === row.other_id) ?? -1
    const available = Object.keys(content).length > 0
    return <div key={row.source} style={{ overflowWrap: 'anywhere' }}>
      <p>{t(parts[row.part])} · {available ? row.part === 'cues'
        ? [t('第 {{count}} 次', { count: content.ordinal }), content.position,
          content.start + '–' + (content.start + content.duration) + t('秒'), content.replay && t('重现')].filter(Boolean).join(' · ')
        : describe(content) : t('共同设计已取消')}</p>
      <p>{row.changed && <strong>{t('待核对')} · </strong>}
        {row.status ? t(statuses[row.status]) : t('待安排')}
        {other >= 0 && ' · ' + label(other + 1)} {row.note}
        {row.cue_start !== null && row.cue_start !== undefined && <> · {t('镜内起点')} {row.cue_start} {t('秒')}</>}</p>
      <Space wrap>
        <Button size="small" disabled={busy || !!draft || !available} onClick={() => open(row)}>{t('调整本镜落实')}</Button>
        <Button size="small" disabled={busy || navigatingDisabled || !available}
          onClick={() => locate({ part, target: row.target })}>{t('核对共同设计')}</Button>
      </Space>
      {draft?.source === row.source && <fieldset disabled={busy} style={{ display: 'grid', gap: 8, minWidth: 0 }}>
        <label>{t('落实方式')} <select value={draft.status} onChange={event => setDraft({
          ...draft, status: event.target.value as ApplyDesign['status'], other_id: null, cue_start: null,
        })}>
          {Object.entries(statuses).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}
        </select></label>
        {draft.status === 'elsewhere' && <label>{t('承担镜头')} <select value={draft.other_id ?? ''}
          onChange={e => setDraft({ ...draft, other_id: e.target.value })}>
          <option value="">{t('请先在另一镜落实')}</option>
          {plan.shots?.map((s, i) => s.id !== shot.id && plan.shot_designs?.[s.id]?.some(r =>
            r.source === row.source && r.status === 'here' && !r.changed) &&
            <option key={s.id} value={s.id}>{label(i + 1)}</option>)}
        </select></label>}
        {row.part === 'cues' && draft.status === 'here' && <label>{t('镜内起点')}
          <Input type="number" min={0} step="any" suffix={t('秒')} value={draft.cue_start ?? ''}
            onChange={e => setDraft({ ...draft, cue_start: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>}
        <label>{t('本镜说明')}<Input.TextArea rows={2} value={draft.note}
          onChange={e => setDraft({ ...draft, note: e.target.value })} /></label>
        <label>{t('本镜实际拍法')}<Input.TextArea readOnly={!!originalItems(plan, shot).length} rows={2} value={draft.technique ?? ''}
          onChange={e => setDraft({ ...draft, technique: e.target.value })} /></label>
        {revision !== plan.revision && t('待核对')}
        <Space wrap>
          <Button disabled={busy || revision !== plan.revision || !draft.note.trim() || !draft.technique?.trim()
            || draft.status === 'elsewhere' && !draft.other_id} onClick={() => void submit()}>{t('保存本镜决定')}</Button>
          <Button disabled={busy} onClick={close}>{t('取消')}</Button>
        </Space>
      </fieldset>}
    </div>
  })}</>
}
