import { useDesignFocus } from './designFocus'
import { sceneDesigns } from './ShootingImpact'
import { usePlanSuggestion } from './usePlanSuggestion'
import type { DirectionEntry, DirectionInput, Sharing } from './planDraft'
import { Button, Checkbox, Input, Space } from 'antd'
import { type ComponentRef, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { contextFields } from './scriptItems'
import { GenerationComparison } from '../../../../components/GenerationComparison'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { FilmService, type PlanDirection, type PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 草稿与方案自动保存隔离，一次只采用一个范围的决定。 */
export function ShootingDirection({ draftKey, scenes, requirements, order, value, busy, editing, edit, restored, remember, recoverable, adopt, start, revision, changed, pending }: {
  draftKey: string | null
  start: (target: string, requestId: string, redo: boolean, options?: { suggestion?: string }) => Promise<{ taskId: string; revision: number } | null | undefined>
  revision?: number
  changed: boolean
  pending?: Set<string> | null
  requirements?: string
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
  const [reviewed, setReviewed] = useState('')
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
  const shared = value?.shared ?? []
  const groupFor = (id: string) => shared.find(row => row.targets.includes(id))
  const group = groupFor(target)
  const local = (id: string) => Object.prototype.hasOwnProperty.call(decisions, id) ? decisions[id] : ''
  const original = (id: string) => !id ? statement : local(id) || groupFor(id)?.text || ''
  const [sharing, setSharing] = useState<Sharing>(restored?.sharing ?? {})
  const { common, extra = [], reason = value?.reasons?.[target] ?? '' } = sharing
  const baseline = common ? group?.text : original(target)
  const options = scenes.flatMap((scene, index) =>
    scene.id !== target && order.includes(scene.id) && !original(scene.id) ? [{ id: scene.id, index }] : [])
  const invalid = extra.some(id => !options.some(option => option.id === id)) || (common && !group)
  const modified = draft.trim() !== baseline || extra.length > 0 || reason.trim() !== (value?.reasons?.[target] ?? '')
  const editor = useRef<ComponentRef<typeof Input.TextArea>>(null)
  const currentText = useRef(draft)
  const [others, setOthers] = useState(restored?.others ?? [])
  const [filter, setFilter] = useState('')
  const dirty = draft !== original(target) || candidate !== undefined || modified || common
  const entries = dirty ? [...others, { target, text: draft, candidate, sharing }] : others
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
    setSharing(next?.sharing ?? {})
    setReviewed('')
    setTarget(id)
    setDraft(currentText.current)
    setNotice('')
    setCandidate(next?.candidate)
    setRequestId(crypto.randomUUID())
  }
  const blocked = scenes.some(scene => order.includes(scene.id) && scene.items.some(item =>
    (!target || target === scene.id || target === item.id) && pending?.has(item.id)))
  const affected = scenes.filter(scene => order.includes(scene.id) &&
    (!target || target === scene.id || scene.items.some(item => item.id === target)))
    .flatMap(scene => [scene.id, ...scene.items.filter(item => !target || target === scene.id || item.id === target).map(item => item.id)])
  const relevant = [statement, ...affected.map(original)].filter(Boolean)
  const advice = usePlanSuggestion(draftKey, target, relevant, busy || running, () => setRequestId(crypto.randomUUID()))
  const stale = candidate !== undefined && (candidate.revision !== revision || changed)
  const generate = async () => {
    setRunning(true)
    setNotice('')
    try {
      const job = await start(target, requestId, !!original(target), { suggestion: advice.text })
      if (!job) throw new Error(t('启动导演任务失败'))
      advice.remember()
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
  const changeSharing = (next: Sharing, text = draft) => {
    edits.current++
    setSharing(next)
    currentText.current = text
    setDraft(text)
    persist({ target, text, sharing: next, candidate })
  }
  const changeText = (text: string) => {
    currentText.current = text
    edits.current++
    setDraft(text)
    persist(!candidate && !busy && !common && !extra.length && sharing.reason === undefined && text === original(target)
      ? undefined : { target, text, candidate, sharing })
  }
  const submit = async (undo = false) => {
    const submitted = edits.current
    const text = draft.trim()
    const next: PlanDirection = { ...value, statement, decisions: { ...decisions } }
    if (!target) next.statement = text
    else if (common) next.shared = shared.map(row => row === group ? { ...row, text } : row)
    else if (extra.length) {
      next.shared = [...shared, { targets: [target, ...extra], text }]
      delete next.decisions![target]
    } else {
      if (undo) delete next.decisions![target]
      else next.decisions![target] = text
      if (group) {
        next.reasons = { ...value?.reasons }
        if (undo || !reason.trim()) delete next.reasons[target]
        else next.reasons[target] = reason.trim()
      }
    }
    if (await adopt(next, candidate?.options.includes(draft) ? candidate.taskId : undefined)) {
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
          advice.reset()
          edit(false)
        }
      }
    }
  }
  const prompts = (labels: string[]) => <Space wrap>
    {labels.map(label =>
      <Button key={label} disabled={busy || running} onClick={() => {
        flushSync(() => changeText(draft + (draft && !draft.endsWith('\n') ? '\n' : '') + t('{{label}}：', { label: t(label) })))
        editor.current?.focus({ cursor: 'end' })
      }}>{t(label)}</Button>)}
  </Space>
  // 整体或共同决定也要核对所覆盖的动作、对白，按剧本顺序列出。
  const limits = !editing ? [] : scenes.flatMap((scene, index) => scene.items.flatMap((item, i) => {
    const attrs = item.attributes
    if (!attrs?.restriction || !(affected.includes(item.id) || extra.includes(scene.id) ||
      (common && group?.targets.includes(scene.id)))) return []
    return [[t('第 {{count}} 场', { count: index + 1 }), i + 1, item.text,
      attrs.knowledge && t(contextFields.knowledge) + ' · ' + attrs.knowledge,
      t(contextFields.restriction) + ' · ' + attrs.restriction].filter(Boolean).join(' · ')]
  }))
  const review = limits.length ? JSON.stringify([revision, target, common, extra, draft, limits]) : ''
  const needsReview = !!review && reviewed !== review
  const focus = useDesignFocus('direction', id => { choose(id); edit(true) }, busy || running, target)
  return <section ref={focus} tabIndex={-1} aria-label={t('导演决定')} style={{ marginBlock: 16 }}>
    <Space wrap>
      <strong>{t('导演决定')}</strong>
      {!editing && <Button disabled={busy} onClick={() => { choose('', []); edit(true) }}>{t('编辑导演决定')}</Button>}
    </Space>
    {statement && <div><strong>{t('已采用 · 导演阐述')}</strong><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{statement}</p></div>}
    {targets.filter(({ id }) => original(id)).map(({ id, label, included }) =>
      <div key={id} style={{ overflowWrap: 'anywhere' }}>
        <strong>{included ? t('已采用 · 局部决定') : t('范围外 · 局部决定')}</strong> · {label}
        {groupFor(id) && <> · {local(id) ? t('本场例外') : t('共同设计')}</>}
        <p style={{ whiteSpace: 'pre-wrap' }}>{original(id)}</p>
        {value?.reasons?.[id] && <p>{t('例外原因')} · {value.reasons[id]}</p>}
      </div>)}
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
      {!group && !candidate && scenes.some(scene => scene.id === target) && options.length > 0 &&
        <Space wrap style={{ marginBottom: 8 }}>
          {options.map(({ id, index }) => <Checkbox key={id} checked={extra.includes(id)} disabled={busy || running}
            onChange={event => changeSharing({ extra: event.target.checked ? [...extra, id] : extra.filter(key => key !== id) })}>
            {t('共用至第 {{count}} 场', { count: index + 1 })}
          </Checkbox>)}
        </Space>}
      {group && <>
        <p>{t('共同设计')} · {group.text}</p>
        {common ? <section aria-label={t('共同设计影响')}>
          <strong>{t('共同设计影响')}</strong>
          {targets.filter(row => group.targets.includes(row.id)).map(row => {
            const scene = scenes.find(s => s.id === row.id || s.items.some(item => item.id === row.id))!
            const designs = sceneDesigns(scene, value).filter(d => scene.id === row.id ||
              !['sound', 'blocking'].includes(d.part) || d.id === row.id)
            return <p key={row.id}>{[row.label, !row.included && t('范围外'),
              local(row.id) ? t('保留例外') + ' · ' + local(row.id) : t('共同设计'),
              ...designs.map(d => d.label + ' · ' + d.text)].filter(Boolean).join(' · ')}</p>
          })}
        </section>
          : <>
            <Space wrap style={{ marginBottom: 8 }}>
              <span>{t('默认只改此处')}</span>
              <Button disabled={!!dirty || busy || running} onClick={() => changeSharing({ common: true }, group.text)}>
                {t('修改共同设计')}
              </Button>
              {local(target) && <Button disabled={!!dirty || busy || running || needsReview} onClick={() => void submit(true)}>
                {t('撤销例外')}
              </Button>}
            </Space>
            {!candidate && <Input aria-label={t('例外原因')} placeholder={t('例外原因')} value={reason}
              disabled={busy || running} onChange={event => changeSharing({ reason: event.target.value })} />}
          </>}
      </>}
      {requirements && <p>{t('全章明确要求')} · <span>{requirements}</span></p>}
      {target && scenes.map((scene, index) => {
        if (!affected.includes(scene.id) && !extra.includes(scene.id) && !(common && group?.targets.includes(scene.id))) return null
        const attrs = scene.items.find(item => item.id === target)?.attributes
        const fields = ['layer', 'viewpoint', 'knowledge', 'requirement'] as const
        const context = [scene.narrative_form, scene.requirements, ...fields.map(key =>
          !(key === 'knowledge' && attrs?.restriction) && attrs?.[key] && t(contextFields[key]) + ' · ' + attrs[key])].filter(Boolean)
        return context.length > 0 && <p key={scene.id}>
          {t('正式剧本')} · {t('第 {{count}} 场', { count: index + 1 })} · <span>{context.join(' · ')}</span>
        </p>
      })}
      <details style={{ marginBlock: 8 }}>
        <summary style={{ cursor: 'pointer' }}>{t('目标、视点与节拍')}</summary>
        <p>{t('点选可在末尾另起一行，可重复添加。简单过场可沿用已有方向，单镜意图留到分镜时安排。')}</p>
        {prompts(['观众目标', '人物行动目标', '叙事跟随', '摄影机位置与方向', '人物主观所见', '获知先后', '戏剧节拍', '人物情绪', '观众情绪'])}
      </details>
      <details style={{ marginBlock: 8 }}>
        <summary style={{ cursor: 'pointer' }}>{t('剧情揭示安排')}</summary>
        <p>{t('按剧本呈现顺序写明信息和局部边界，注明观众先于、同时或晚于谁获知。倒叙仍以此处为准。')}</p>
        {prompts(['暂不透露', '允许暗示', '明确揭示', '主动保持开放', '未决定', '人物认知'])}
      </details>
      <Input.TextArea ref={editor} aria-label={t('决定内容')} value={draft} autoSize={{ minRows: 3, maxRows: 10 }}
        placeholder={t('写下表达目标、必须遵守或避免的处理')} onChange={event => changeText(event.target.value)} />
      {dirty && <small role="status">{recoverable ? t('导演决定已暂存到本机，尚未采用')
        : t('导演决定无法恢复，请及时保存或复制')}</small>}
      {original(target) && <p>{t('复用已采用的决定，无需再次生成。')}</p>}
      {blocked
        ? <p>{t('本次范围有未决剧情，请先核对或缩小范围。')}</p>
        : !candidate && !common && !extra.length && sharing.reason === undefined && draft === original(target) && <>
          <p>{original(target) ? t('仅重做所选决定，选择并保存后替换。') : target ? t('只补所选位置的局部决定。') : t('为方案拍摄范围内的全部场次生成完整阐述。')}
            {t('沿用方案要求和相关决定，查阅所选正式剧本。最多两次文本模型请求，费用未知。首次授权会保存方案。')}</p>
          {advice.field}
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
      {review && <div style={{ overflowWrap: 'anywhere' }}>
        <strong>{t('正式剧本')} · {t('揭示限制')}</strong>
        {limits.map(limit => <p key={limit}>{limit}</p>)}
        <p>{t('提前泄露会改变观众与人物的信息差，影响画面、声音与剪辑。请调整冲突内容，改变限制须回到剧本。')}</p>
        <Checkbox checked={reviewed === review} disabled={busy || running}
          onChange={event => setReviewed(event.target.checked ? review : '')}>
          {t('已核对，符合剧本揭示限制')}
        </Checkbox>
      </div>}
      {(notice || candidate !== undefined) && <p role="status">{stale ? t('方案已变化，请重新核对。') : notice || t('导演候选待核对')}</p>}
      <Space wrap style={{ marginTop: 8 }}>
        <Button disabled={busy || running} onClick={() => {
          if (entries.length && !window.confirm(t('放弃未采用的导演决定并清除本机暂存？'))) return
          choose('', [])
          setFilter('')
          advice.reset()
          edit(false)
        }}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || stale || needsReview || !draft.trim() || !modified || !!invalid ||
          (!!target && !targets.some(row => row.id === target && row.included))}
          onClick={() => void submit()}>{t('保存并采用')}</Button>
      </Space>
    </>}
  </section>
}
