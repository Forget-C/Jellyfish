import { useDesignFocus } from './designFocus'
import { Button, Checkbox, Input, Space } from 'antd'
import { useState } from 'react'
import type { PlanDirection, PlanRead, ShootingSpace } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { ReferenceImage } from './ShootingObjects'

const fields = {
  layout: '已知布局与站位', passage: '人物通行', visibility: '机位可见与画外',
  audibility: '邻区可听', unverified: '待核实区域',
} as const
const keys = Object.keys(fields) as Array<keyof typeof fields>

/** 多个场次引用同一份人工布局，核对图纸时沿用场所用途的项目权限和引用保护。 */
export function ShootingSpaces({ plan, order, busy, adopt, reportRisk }: {
  plan: PlanRead; order: string[]; busy: boolean
  adopt: (direction: PlanDirection) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [draft, setDraft] = useState<ShootingSpace>()
  const [index, setIndex] = useState(-1)
  const [revision, setRevision] = useState(0)
  const direction = plan.direction
  const rows = direction?.spaces ?? []
  const scenes = plan.structured_script.scenes.flatMap(({ id, location }, i) => direction?.art?.[id]
    ? [{ id, label: [t('第 {{count}} 场', { count: i + 1 }), location].filter(Boolean).join(' · ') }] : [])
  const available = scenes.filter(({ id }) => order.includes(id) && !rows.some(row => row.targets.includes(id)))
  const start = (i: number, target = available[0]?.id) => {
    setIndex(i)
    setRevision(plan.revision)
    setDraft(rows[i] ?? { targets: [target], layout: '', passage: '', visibility: '', audibility: '', unverified: '', conflict: false })
  }
  const change = (patch: Partial<ShootingSpace>) => {
    if (draft) setDraft({ ...draft, ...patch })
    reportRisk(true)
  }
  const close = () => { setDraft(undefined); reportRisk(false) }
  const stale = revision !== plan.revision
  const submit = async () => {
    if (!draft || stale) return
    const row = { ...draft }
    for (const key of keys) row[key] = draft[key]?.trim() ?? ''
    const spaces = [...rows]
    if (index < 0) spaces.push(row)
    else spaces[index] = row
    if (await adopt({ ...direction, spaces })) close()
  }
  const focus = useDesignFocus('spaces', id => {
    const i = rows.findIndex(row => row.targets.includes(id))
    if (!draft && (i >= 0 || available.some(row => row.id === id))) start(i, id)
  }, busy, '')
  return <section ref={focus} tabIndex={-1} aria-label={t('共享拍摄空间')} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
    <Space wrap>
      <strong>{t('共享拍摄空间')}</strong>
      {!draft && !!available.length && <Button disabled={busy} onClick={() => start(-1)}>{t('整理拍摄空间')}</Button>}
    </Space>
    {rows.map((row, i) => <div key={row.targets[0]}>
      <strong>{row.conflict ? t('布局待核对，暂不供摄影使用') : t('已采用')} · {scenes.filter(s => row.targets.includes(s.id))
        .map(s => order.includes(s.id) ? s.label : s.label + t('（范围外）')).join('、')}</strong>
      <dl>{keys.map(key => <div key={key}><dt>{t(fields[key])}</dt><dd>{row[key] || t('未定')}</dd></div>)}</dl>
      {!draft && <Button disabled={busy} onClick={() => start(i)}>{t('核对共享空间')}</Button>}
    </div>)}
    {draft && <Space direction="vertical" style={{ display: 'flex' }}>
      <small>{t('勾选共用布局的场次。可用相对位置说明门、通道、设备、光源、遮挡和远近。')}</small>
      {scenes.filter(s => available.includes(s) || rows[index]?.targets.includes(s.id)).map(({ id, label }) =>
        <div key={id}>
          <Checkbox disabled={busy || !order.includes(id) && !draft.targets.includes(id)} checked={draft.targets.includes(id)}
            onChange={e => change({ targets: e.target.checked ? [...draft.targets, id] : draft.targets.filter(key => key !== id) })}>
            {label} · {direction?.art?.[id].text}
          </Checkbox>
          {draft.targets.includes(id) && plan.object_designs?.map(obj => obj.scene_id === id && obj.purposes.includes('location') &&
            obj.reference_file_id && <ReferenceImage key={obj.object_id} fileId={obj.reference_file_id} />)}
        </div>)}
      <small>{t('可在制作对象的场所用途中补充站位图。系统未识图，图外和未核实区域请单列，关键布局冲突时勾选待核对。')}</small>
      {keys.map(key => <label key={key}>{t(fields[key])}
        <Input.TextArea disabled={busy} autoSize={{ minRows: 2, maxRows: 6 }} value={draft[key]}
          onChange={event => change({ [key]: event.target.value })} />
      </label>)}
      <Checkbox disabled={busy} checked={draft.conflict} onChange={e => change({ conflict: e.target.checked })}>
        {t('关键布局待核对，暂不供摄影使用')}
      </Checkbox>
      {stale && <span role="status">{t('方案已变化，请取消后重新核对')}</span>}
      <Space wrap>
        <Button disabled={busy} onClick={close}>{t('取消整理')}</Button>
        <Button type="primary" disabled={busy || stale || !draft.layout.trim() || !draft.targets.length || draft.targets.some(id => !order.includes(id))}
          onClick={() => void submit()}>{draft.conflict ? t('保存待核对布局') : t('采用共享空间')}</Button>
      </Space>
    </Space>}
  </section>
}
