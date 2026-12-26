import type { DirectionEntry, DirectionInput } from './planDraft'
import { Button, Input, Space } from 'antd'
import { useRef, useState } from 'react'
import { GenerationComparison } from '../../../../components/GenerationComparison'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { FilmService, type PlanDirection, type PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 草稿与方案自动保存隔离，一次只采用一个范围的决定。 */
export function ShootingDirection({ scenes, order, value, busy, editing, edit, restored, remember, recoverable, adopt, start, revision, changed, pending }: {
  start: (target: string, requestId: string, redo: boolean) => Promise<{ taskId: string; revision: number } | null | undefined>
  revision?: number
  changed: boolean
  pending?: Set<string> | null
  scenes: PlanRead['structured_script']['scenes']
  order: string[]
  value?: PlanDirection | null
  busy: boolean
  restored?: DirectionInput
  remember: (input?: DirectionInput) => void
  recoverable: boolean
  editing: boolean
  edit: (active: boolean) => void
  adopt: (direction: PlanDirection, taskId?: string) => Promise<boolean>
}) {
  const t = useUiText()
  const [target, setTarget] = useState(restored?.target ?? '')
  const [draft, setDraft] = useState(restored?.text ?? '')
  const [running, setRunning] = useState(false)
  const [notice, setNotice] = useState('')
  const [candidate, setCandidate] = useState(restored?.candidate)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const statement = value?.statement ?? ''
  const decisions = value?.decisions ?? {}
  const targets = scenes.flatMap((scene, index) => {
    const name = t('第 {{count}} 场', { count: index + 1 })
    const included = order.includes(scene.id)
    return [{ id: scene.id, label: [name, scene.heading || scene.title].filter(Boolean).join(' · '), included },
      ...scene.items.map((item, i) => ({ id: item.id, included,
        label: [name, i + 1, item.text.slice(0, 40)].join(' · ') }))]
  })
  const original = (id: string) => !id ? statement : Object.prototype.hasOwnProperty.call(decisions, id) ? decisions[id] : ''
  const currentText = useRef(draft)
  const [others, setOthers] = useState(restored?.others ?? [])
  const [filter, setFilter] = useState('')
  const dirty = draft !== original(target) || candidate !== undefined
  const entries = dirty ? [...others, { target, text: draft, candidate }] : others
  const matching = entries.filter(entry => (entry.target
    ? targets.find(row => row.id === entry.target)?.label ?? entry.target
    : t('整体导演阐述')).includes(filter.trim()))
  const persist = (active?: DirectionEntry, rest = others) => {
    const first = active ?? rest[0]
    remember(first && { ...first, others: active ? rest : rest.slice(1) })
  }
  // 一个范围的完整决定（含所有备选）一起切换，核对操作不触发方案自动保存。
  const choose = (id: string, available = entries) => {
    const next = available.find(entry => entry.target === id)
    const rest = available.filter(entry => entry.target !== id)
    setOthers(rest)
    persist(next, rest)
    currentText.current = next?.text ?? original(id)
    setTarget(id)
    setDraft(currentText.current)
    setNotice('')
    setCandidate(next?.candidate)
    setRequestId(crypto.randomUUID())
  }
  const blocked = scenes.some(scene => order.includes(scene.id) && scene.items.some(item =>
    (!target || target === scene.id || target === item.id) && pending?.has(item.id)))
  const stale = candidate !== undefined && (candidate.revision !== revision || changed)
  const generate = async () => {
    setRunning(true)
    setNotice('')
    try {
      const job = await start(target, requestId, !!original(target))
      if (!job) throw new Error(t('启动导演任务失败'))
      for (;;) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: job.taskId })
        if (!data) throw new Error(t('读取任务失败'))
        if (data.status === 'queued' || data.status === 'running') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          continue
        }
        if (data.status !== 'succeeded') {
          setNotice(data.error || t('导演任务未完成'))
        } else if (data.result?.status === 'candidate' && data.result.target === target) {
          const options = [data.result.text, ...(data.result.alternatives ?? [])]
          const basis = original(target)
          const result = { ...job, basis, options }
          const text = currentText.current || (!basis && options.length === 1 ? options[0] : '')
          currentText.current = text
          setDraft(text)
          setCandidate(result)
          persist({ target, text, candidate: result })
          setNotice(t('导演候选待核对'))
        } else {
          setNotice([data.result?.status === 'unnecessary' ? t('无需设计') : t('导演设计受阻'), data.result?.text].join(' · '))
        }
        setRequestId(crypto.randomUUID())
        break
      }
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const edits = useRef(0)
  const submit = async () => {
    const submitted = edits.current
    const text = draft.trim()
    if (await adopt(target ? { statement, decisions: { ...decisions, [target]: text } } : { statement: text, decisions },
      candidate?.options.includes(draft) ? candidate.taskId : undefined)) {
      if (edits.current !== submitted) return
      if (others.length && !running) {
        // 只有本次单独保存、且不在候选所用场次内的变化可延续核对。后端仍按原任务投影验证。
        const scene = scenes.find(row => row.id === target || row.items.some(item => item.id === target))
        const remaining = others.map(entry => {
          if (!scene || changed || !entry.target || !entry.candidate || entry.candidate.revision !== revision ||
            scene.id === entry.target || scene.items.some(item => item.id === entry.target)) return entry
          return { ...entry, candidate: { ...entry.candidate, revision: revision + 1 } }
        })
        choose(remaining[0].target, remaining)
      } else {
        persist()
        if (!running) {
          setCandidate(undefined)
          edit(false)
        }
      }
    }
  }
  return <section aria-label={t('导演决定')} style={{ marginBlock: 16 }}>
    <Space wrap>
      <strong>{t('导演决定')}</strong>
      {!editing && <Button disabled={busy} onClick={() => { choose('', []); edit(true) }}>{t('编辑导演决定')}</Button>}
    </Space>
    {statement && <div><strong>{t('已采用 · 导演阐述')}</strong><p>{statement}</p></div>}
    {targets.filter(({ id }) => original(id)).map(({ id, label, included }) =>
      <div key={id}><strong>{included ? t('已采用 · 局部决定') : t('范围外 · 局部决定')}</strong> · {label}
        <p>{original(id)}</p></div>)}
    {editing && <>
      {entries.length > 1 && <>
        <Space wrap>
          <Input type="search" aria-label={t('筛选核对范围')} placeholder={t('筛选核对范围')}
            value={filter} onChange={event => setFilter(event.target.value)} />
          <span role="status">{t('已选 {{chosen}} / {{total}}，匹配 {{matches}} 项', {
            chosen: entries.filter(entry => entry.text.trim() && entry.text.trim() !== original(entry.target)).length,
            total: entries.length, matches: matching.length,
          })}</span>
          <Button disabled={busy || running || !matching.length || matching[0].target === target}
            onClick={() => choose(matching[0].target)}>{t('核对下一项')}</Button>
        </Space>
        <p>{t('仅保存当前范围，其余决定继续暂存。')}</p>
      </>}
      <label style={{ display: 'block', marginBlock: 8 }}>{t('决定范围')}
        <select style={{ width: '100%', minHeight: 36 }} value={target}
          disabled={busy || running} onChange={event => choose(event.target.value)}>
          <option value="">{t('整体导演阐述')}</option>
          {targets.filter(row => row.included || row.id === target).map(({ id, label }) =>
            <option value={id} key={id}>{label}</option>)}
        </select>
      </label>
      <Input.TextArea aria-label={t('决定内容')} value={draft} autoSize={{ minRows: 3, maxRows: 10 }}
        placeholder={t('写下表达目标、必须遵守或避免的处理')} onChange={event => {
          const text = event.target.value
          currentText.current = text
          edits.current++
          setDraft(text)
          persist(!candidate && !busy && text === original(target) ? undefined : { target, text, candidate })
        }} />
      {dirty && <small role="status">{recoverable ? t('导演决定已暂存到本机，尚未采用')
        : t('导演决定无法恢复，请及时保存或复制')}</small>}
      {original(target) && <p>{t('复用已采用的决定，无需再次生成。')}</p>}
      {blocked
        ? <p>{t('本次范围有未决剧情，请先核对或缩小范围。')}</p>
        : !candidate && draft === original(target) && <>
          <p>{original(target) ? t('仅重做所选决定，选择并保存后替换。') : target ? t('只补所选位置的局部决定。') : t('为方案拍摄范围内的全部场次生成完整阐述。')}
            {t('沿用方案要求和相关决定，查阅所选正式剧本。最多两次文本模型请求，费用未知。首次授权会保存方案。')}</p>
          <Button disabled={busy || changed || !order.length} loading={running} onClick={() => void generate()}>
            {original(target) ? t('授权重做所选决定') : t('授权生成导演决定')}
          </Button>
        </>}
      {candidate && <>
        {candidate.options.map((option, index) => {
          const label = t('选择备选 {{count}}', { count: index + 1 })
          return <div key={index} style={{ marginBlock: 8, overflowWrap: 'anywhere' }}>
            <p>{option}</p>
            <GenerationComparison targetId={candidate.taskId + index} subject={label} basis={candidate.basis}
              current={candidate.options.includes(draft) ? original(target) : draft} result={option} />
            <Button disabled={busy || stale} aria-pressed={draft === option} onClick={() => {
              currentText.current = option
              setDraft(option)
              persist({ target, text: option, candidate })
            }}>{label}</Button>
          </div>
        })}
        <Button disabled={busy} onClick={() => choose(target, others)}>{t('保留当前决定')}</Button>
      </>}
      {dirty && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{t('最终预览')} · {draft.trim()}</p>}
      {(notice || candidate !== undefined) && <p role="status">{stale ? t('方案已变化，请重新核对。') : notice || t('导演候选待核对')}</p>}
      <Space wrap style={{ marginTop: 8 }}>
        <Button disabled={busy || running} onClick={() => {
          if (entries.length && !window.confirm(t('放弃未采用的导演决定并清除本机暂存？'))) return
          choose('', [])
          setFilter('')
          edit(false)
        }}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || stale || !draft.trim() || draft.trim() === original(target) ||
          (!!target && !targets.some(row => row.id === target && row.included))}
          onClick={() => void submit()}>{t('保存并采用')}</Button>
      </Space>
    </>}
  </section>
}
