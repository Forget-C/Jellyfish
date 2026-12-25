import { Button } from 'antd'
import { useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import type { ScriptDraft, ScriptGuidance, ScriptRewrite } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { itemFields, scriptKinds } from './scriptItems'

export type RewriteReport = {
  request: ScriptRewrite & { suggestion: string }
  changes: { target: string; text: string }[]
  expansion?: string
}

type Props = {
  draft: ScriptDraft
  guidance: ScriptGuidance[]
  once: string
  disabled: boolean
  submit: (request: ScriptRewrite) => void
  report?: RewriteReport
  update: (report?: RewriteReport) => void
}

/** 在本机按稳定标识裁剪，未选项和无关参与者不进入任务。 */
export function ScriptRewritePanel({ draft, disabled, submit, report, update, guidance, once }: Props) {
  const t = useUiText()
  const [open, show] = useState(false)
  const [selected, select] = useState<string[]>([])
  const [approved, allow] = useState<string>()
  const choose = (ids: string[]) => {
    select(ids)
    allow(undefined)
  }
  if (!open) return <Button aria-expanded={false} onClick={() => show(true)}>{t('局部重做')}</Button>
  const scenes = draft.scenes.map((scene, i) => ({ position: i + 1, scene }))
  const targets = scenes.flatMap(({ position, scene }) => {
    const items = scene.items.filter(item => selected.includes(item.id))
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
  return <section className="chapter-source-card" aria-label={t('按现稿调整')}>
    <Button aria-expanded={open} onClick={() => show(!open)}>{t('局部重做')}</Button>
    <p>{t('只调整勾选项正文，沿用当前手改和参与者。不发送原文或解释。生成可能产生费用，仅供对照。')}</p>
    <Button onClick={() => choose(scenes.flatMap(({ scene }) => scene.items.map(item => item.id)))}>{t('选择整章')}</Button>
    <Button onClick={() => choose([])}>{t('清空选择')}</Button>
    <div style={{ maxHeight: '30vh', overflow: 'auto' }}>
      {scenes.map(({ position, scene }) => <div key={scene.id}>
        <strong>{t('第 {{count}} 场', { count: position })} · {scene.heading}</strong>
        <Button type="link" onClick={() => choose(scene.items.map(item => item.id))}>{t('仅选本场')}</Button>
        {scene.items.map(item => <div key={item.id}>
          <label><input type="checkbox" checked={selected.includes(item.id)}
            onChange={e => choose(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />
            {t(scriptKinds[item.kind])} · {item.text} · {scene.participants?.filter(p => item.participant_ids?.includes(p.id)).map(p => p.name).join('、')}
          </label>
          {selected.includes(item.id) && Object.entries(item.attributes ?? {}).map(([key, value]) =>
            value && <span key={key}> · {t(itemFields(item.kind)[key])} · {value}</span>)}
        </div>)}
      </div>)}
    </div>
    {!!neighbors.length && <label>
      <input type="checkbox" checked={readNeighbors} onChange={e => allow(e.target.checked ? context : undefined)} />{t('允许只读前后场')} · {
        neighbors.map(({ position, scene }) => t('第 {{count}} 场', { count: position }) + ' ' + scene.heading).join('、')}
    </label>}
    {notes.map((row, index) => <p key={index}>{t('随任务提供的建议')} · {row.text}</p>)}
    {once && <p>{t('本次剧本建议')} · {once}</p>}
    <Button disabled={disabled || !targets.length} onClick={() => submit({ targets, guidance: notes, neighbors: readNeighbors ? neighbors : [] })}>{t('按现稿生成候选')}</Button>
    {report && <>
      <strong>{t('重做候选，仅供对照')}</strong>
      {report.request.guidance?.map((note, i) => <p key={i}>{t('随任务提供的建议')} · {note.text}</p>)}
      {report.request.suggestion && <p>{t('本次剧本建议')} · {report.request.suggestion}</p>}
      {report.request.neighbors?.map(({ position, scene }) => <p key={scene.id}>{t('只读语境')} · {t('第 {{count}} 场', { count: position })} · {scene.heading}</p>)}
      {report.request.targets.map(({ position, scene }) => <article key={scene.id}>
        <p>{t('第 {{count}} 场', { count: position })} · {scene.heading}</p>
        {scene.items.map(item => {
          const change = report.changes.find(row => row.target === item.id)
          return change ? <TextComparison key={item.id} compact title={t('正文')} beforeLabel={t('发起时的剧本')}
            afterLabel={t('候选')} state={{ before: item.text, after: change.text }} /> : <p key={item.id}>{t('未提出修改')} · {item.text}</p>
        })}
      </article>)}
      {report.expansion && <div>
        <strong>{t('需要另行授权')}</strong> · {report.expansion}
        <p>{t('未扩大范围。如需继续，请重新勾选目标后再生成。')}</p>
        <Button onClick={() => { allow(undefined); update({ ...report, expansion: undefined }) }}>{t('拒绝扩大范围')}</Button>
      </div>}
      <Button onClick={() => update()}>{t('放弃重做候选')}</Button>
    </>}
  </section>
}
