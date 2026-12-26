import { compareScriptSource } from './ScriptUpstream'
import { Button } from 'antd'
import { useEffect, useState } from 'react'
import { RewriteReview } from './RewriteReview'
import type { ScriptDraft, ScriptGuidance, ScriptLink, ScriptRewrite, ScriptInsertion, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sourceSlice } from '../../directing/sourceSelection'
import { withPieces } from './scriptCuts'
import { itemFields, scriptKinds } from './scriptItems'

export type RewriteReport = {
  source_version: string
  taskId: string
  start?: { draft: ScriptDraft; basis: string }
  request: ScriptRewrite & { suggestion: string }
  changes: { target: string; text: string; conflict?: string }[]
  expansion?: string
}

type Props = {
  original: string
  version: string
  basis: string
  apply: (draft: ScriptDraft) => void
  locate: (link: SourceSpan) => void
  raw: string
  selection?: SourceSpan
  draft: ScriptDraft
  guidance: ScriptGuidance[]
  once: string
  disabled: boolean
  submit: (request: ScriptRewrite) => void
  report?: RewriteReport
  update: (report?: RewriteReport) => void
}

/** 在本机按稳定标识裁剪，未选项和无关参与者不进入任务。 */
export function ScriptRewritePanel({ original, version, apply, locate, basis, raw, selection, draft, disabled, submit, report, update, guidance, once }: Props) {
  const t = useUiText()
  const [open, show] = useState(false)
  useEffect(() => { if (report?.taskId) show(true) }, [report?.taskId])
  const [fromSource, setFromSource] = useState(false)
  const [replacement, replace] = useState('')
  const [selected, select] = useState<string[]>([])
  const [location, setLocation] = useState('')
  const [kind, setKind] = useState<ScriptInsertion['kind']>('action')
  const [approved, allow] = useState<string>()
  const choose = (ids: string[]) => {
    select(ids)
    allow(undefined)
  }
  if (!open) return <Button aria-expanded={false} onClick={() => show(true)}>{t('局部重做')}</Button>
  // 只认本次选段与现存项的原文映射。重文、同名和手写正文不能推断引用。
  const previous = withPieces(draft).conversion?.links ?? []
  const { relocate } = compareScriptSource(original, raw)
  const items = draft.scenes.flatMap(scene => scene.items)
  const links = items.flatMap(item => {
    if (item.upstream) return item.upstream.source_version === version ? item.upstream.links : []
    const rows = previous.filter(link => link.target === item.id)
    const shifted = rows.map(relocate)
    return shifted.every((row): row is ScriptLink => row !== undefined) ? shifted : []
  })
  const missing = items.filter(item => !links.some(link => link.target === item.id)
    && previous.some(link => link.target === item.id && link.field === item.kind))
  const chosen = fromSource && selection ? missing.find(item => item.id === replacement) : undefined
  if (chosen && selection) links.push({ target: chosen.id, field: chosen.kind, ...selection, excerpt: sourceSlice(raw, selection) })
  const matches = new Set(links.filter(link => selection && link.start < selection.end && selection.start < link.end)
    .map(link => link.target))
  const scenes = draft.scenes.map((scene, i) => ({ position: i + 1, scene }))
  const visible = scenes.map(({ position, scene }) => ({ position, scene, items: scene.items.filter(item => !fromSource || matches.has(item.id)) }))
    .filter(row => row.items.length)
  const related = visible.flatMap(row => row.items.map(item => item.id))
  const inserting = fromSource && selection && !related.length
  const options = inserting ? scenes.flatMap(({ position, scene }) => [null, ...scene.items].map((item, i) => ({
    key: JSON.stringify([scene.id, item?.id, position, i]),
    scene_id: scene.id, position, after: item?.id,
    label: t('第 {{count}} 场', { count: position }) + ' · ' + scene.heading + ' · ' + (item
      ? t('第 {{count}} 项之后', { count: i }) + ' · ' + item.text.slice(0, 28) : t('场首')),
  }))) : []
  const destination = options.find(option => option.key === location)
  const sources = fromSource ? links.filter(link => related.includes(link.target) && selected.includes(link.target)) : []
  const stale = sources.some(link => sourceSlice(raw, link) !== link.excerpt)
  const targets = scenes.flatMap(({ position, scene }) => {
    const items = scene.items.filter(item => selected.includes(item.id) && related.includes(item.id))
    const participants = scene.participants?.filter(p => items.some(item => item.participant_ids?.includes(p.id)))
    return items.length ? [{ position, scene: { ...scene, participants, items } }] : []
  })
  const neighbors = scenes.filter(({ position, scene }) => scene.items.length &&
    !targets.some(row => row.position === position) && targets.some(row => Math.abs(row.position - position) === 1))
  // 场序或内容变化后，之前的勾选不能授权新增的邻场。
  const context = JSON.stringify(neighbors)
  const readNeighbors = approved === context
  const notes = guidance.filter(row => row.scope === 'chapter' || targets.some(({ scene }) =>
    row.scope === 'scene' ? scene.id === row.target : row.scope === 'item' && scene.items.some(i => i.id === row.target)))
  const generate = () => {
    if (destination && selection) {
      const { scene_id, position, after } = destination
      const target = crypto.randomUUID()
      submit({ targets: [], guidance: notes, selection, insertion: { target, position, scene_id, after, kind },
        sources: [{ ...selection, target, field: kind, excerpt: sourceSlice(raw, selection) }] })
    } else if (targets.length) {
      submit({ targets, guidance: notes, neighbors: readNeighbors ? neighbors : [],
        ...(fromSource ? { selection, sources } : {}) })
    }
  }
  return <section className="chapter-source-card chapter-script-rewrite" aria-label={fromSource ? t('从原文重新转换') : t('按现稿调整')}>
    <Button aria-expanded={open} onClick={() => show(!open)}>{t('局部重做')}</Button>
    <Button disabled={!fromSource && !selection} onClick={() => {
      const ids = scenes.flatMap(({ scene }) => scene.items.filter(item => matches.has(item.id)).map(item => item.id))
      choose(fromSource ? selected : ids.length === 1 ? ids : [])
      replace('')
      setLocation('')
      setFromSource(!fromSource)
    }}>{fromSource ? t('按现稿调整') : t('从原文重新转换')}</Button>
    {!selection && <p>{t('如需重转，请先在编辑原文中选取文字。')}</p>}
    {fromSource && selection ? <>
      <p>{t('原文选段')} [{selection.start},{selection.end}) · {sourceSlice(raw, selection)}</p>
      <p>{t('仅发送所选项的全部出处与现稿对照。生成可能产生费用，不会自动覆盖手改。')}</p>
      {!!missing.length && <>
        <p>{t('原处已变化。可指定一项用当前选段更新正文，旧依据和其他字段保留供核对。')}</p>
        <select aria-label={t('指定更新原项')} value={chosen?.id ?? ''} onChange={e => {
          replace(e.target.value)
          choose(e.target.value ? [e.target.value] : [])
          setLocation('')
        }}>
          <option value="">{t('不指定')}</option>
          {missing.map(item => <option key={item.id} value={item.id}>{t(scriptKinds[item.kind])} · {item.text}</option>)}
        </select>
      </>}
      {stale && <p role="alert">{t('出处已变化，请先核对原文。')}</p>}
    </> : <p>{t('只调整勾选项正文，沿用当前手改和参与者。不发送原文或解释。生成可能产生费用，仅供对照。')}</p>}
    {inserting ? <div>
      <p>{t('选段没有对应的场内项，请指定补入位置。不会覆盖相似文字。')}</p>
      <select aria-label={t('补入位置')} value={destination?.key ?? ''} onChange={e => setLocation(e.target.value)} style={{ maxWidth: '100%' }}>
        <option value="">{t('请选择补入位置')}</option>
        {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
      </select>
      <select aria-label={t('补入类型')} value={kind} onChange={e => setKind(e.target.value as ScriptInsertion['kind'])}>
        {Object.entries(scriptKinds).map(([key, name]) => <option key={key} value={key}>{t(name)}</option>)}
      </select>
    </div> : <>
    <Button onClick={() => choose(related)}>{fromSource ? t('选择全部关联项') : t('选择整章')}</Button>
    <Button onClick={() => choose([])}>{t('清空选择')}</Button>
    <div style={{ maxHeight: '30vh', overflow: 'auto' }}>
      {visible.map(({ position, scene, items }) => <div key={scene.id}>
        <strong>{t('第 {{count}} 场', { count: position })} · {scene.heading}</strong>
        <Button type="link" onClick={() => choose(items.map(item => item.id))}>{t('仅选本场')}</Button>
        {items.map(item => <div key={item.id}>
          <label><input type="checkbox" checked={selected.includes(item.id)}
            onChange={e => choose(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />
            {fromSource && (scene.items.indexOf(item) + 1) + " · "}{t(scriptKinds[item.kind])} · {item.text} · {scene.participants?.filter(p => item.participant_ids?.includes(p.id)).map(p => p.name).join('、')}
          </label>
          {sources.filter(link => link.target === item.id).map((link, i) =>
            <p key={i}>{t('原文')} [{link.start},{link.end}) · {link.excerpt}</p>)}
          {selected.includes(item.id) && Object.entries(item.attributes ?? {}).map(([key, value]) =>
            value && <span key={key}> · {t(itemFields(item.kind)[key])} · {value}</span>)}
        </div>)}
      </div>)}
    </div>
    </>}
    {!!neighbors.length && <label>
      <input type="checkbox" checked={readNeighbors} onChange={e => allow(e.target.checked ? context : undefined)} />{t('允许只读前后场')} · {
        neighbors.map(({ position, scene }) => t('第 {{count}} 场', { count: position }) + ' ' + scene.heading).join('、')}
    </label>}
    {notes.map((row, index) => <p key={index}>{t('随任务提供的建议')} · {row.text}</p>)}
    {once && <p>{t('本次剧本建议')} · {once}</p>}
    <Button disabled={disabled || (!targets.length && !destination) || stale || (fromSource && !selection)}
      onClick={generate}>{fromSource ? t('按原文生成候选') : t('按现稿生成候选')}</Button>
    {report && <>
      <strong>{t('重做候选')}</strong>
      {report.request.sources?.map((link, i) => <p key={i}>{t('发起时的出处')} [{link.start},{link.end}) · {link.excerpt}</p>)}
      {report.request.guidance?.map((note, i) => <p key={i}>{t('随任务提供的建议')} · {note.text}</p>)}
      {report.request.suggestion && <p>{t('本次剧本建议')} · {report.request.suggestion}</p>}
      {report.request.neighbors?.map(({ position, scene }) => <p key={scene.id}>{t('只读语境')} · {t('第 {{count}} 场', { count: position })} · {scene.heading}</p>)}
      {report.request.insertion && <p>
        {t('补入位置')} · {t('第 {{count}} 场', { count: report.request.insertion.position })} · {
          report.request.insertion.after ? draft.scenes.find(scene => scene.id === report.request.insertion?.scene_id)
            ?.items.find(item => item.id === report.request.insertion?.after)?.text ?? t('待核对') : t('场首')}
        <br />{t(scriptKinds[report.request.insertion.kind])} · {report.changes[0]?.text ?? t('未提出修改')}
      </p>}
      <RewriteReview changed={original !== raw} key={report.taskId} {...{ report, draft, basis, apply, disabled, locate }} />
      {report.expansion && <div>
        <strong>{t('需要另行授权')}</strong> · {report.expansion}
        <p>{t('未扩大范围。如需继续，请重新勾选目标后再生成。')}</p>
        <Button onClick={() => { allow(undefined); update({ ...report, expansion: undefined }) }}>{t('拒绝扩大范围')}</Button>
      </div>}
      <Button onClick={() => update()}>{t('放弃重做候选')}</Button>
    </>}
  </section>
}
