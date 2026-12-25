import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import type { ScriptDraft, ScriptItem_Input as ScriptItem } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { withPieces } from './scriptCuts'
import type { RewriteReport } from './ScriptRewritePanel'
import { itemFields, scriptKinds } from './scriptItems'

type Scene = ScriptDraft['scenes'][number]
type Choice = { text: string; editing: boolean }

// 仅在交付范围里连接共享同一事实或承接状态的项。共享演员不代表必须改写其他场。
function linkedChanges(draft: ScriptDraft, changes: RewriteReport['changes'], id: string) {
  const proof = withPieces(draft).conversion
  const sets = [
    ...proof?.events?.map(event => event.targets) ?? [],
    ...proof?.continuity?.map(link => [link.source, link.target]) ?? [],
  ]
  const linked = new Set([id])
  for (const target of linked) {
    for (const group of sets) if (group.includes(target)) group.forEach(key => linked.add(key))
  }
  return changes.filter(change => linked.has(change.target))
}

export function RewriteReview({ changed, report, draft, basis, apply, disabled, locate }: {
  changed: boolean
  report: RewriteReport
  draft: ScriptDraft
  basis: string
  apply: (draft: ScriptDraft) => void
  disabled: boolean
  locate: (link: { start: number; end: number }) => void
}) {
  const t = useUiText()
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [confirmed, confirm] = useState<string[]>([])
  const [preview, show] = useState(false)
  const { changes, request, start } = report
  const stale = !start || start.basis !== basis || JSON.stringify(start.draft) !== JSON.stringify(draft)
  const initial = start?.draft ?? draft
  const links = withPieces(initial).conversion?.links ?? []
  const addition = request.insertion
  // 只按该次说话人字段的正式指代恢复引用。重复出现或缺少参与者时禁止猜测。
  const revise = (scene: Scene, item: ScriptItem, text: string): ScriptItem | undefined => {
    if (changed || item.upstream) return { ...item, text }
    const speaker = request.sources?.find(link => link.target === item.id && link.field === 'speaker')
    if (!speaker || item.kind !== 'dialogue') return { ...item, text }
    const refs = initial.conversion?.references.filter(ref => ref.start >= speaker.start && ref.end <= speaker.end) ?? []
    const people = refs.flatMap(ref => {
      const matches = scene.participants?.filter(p => p.identity_id && ref.targets?.length === 1 && ref.targets[0] === p.identity_id &&
        (p.role_id ?? null) === (ref.role_id ?? null) && p.name === ref.excerpt) ?? []
      return matches.length === 1 ? matches : []
    })
    if (!people.length || people.length !== refs.length) return
    const participation = { ...item.participation }
    const ids = new Set(item.participant_ids)
    for (const id of ids) {
      const detail = participation[id]
      if (!detail?.roles?.includes('speaker') || people.some(p => p.id === id)) continue
      const roles = detail.roles.filter(role => role !== 'speaker')
      if (roles.length) participation[id] = { ...detail, roles }
      else { ids.delete(id); delete participation[id] }
    }
    for (const p of people) {
      ids.add(p.id)
      const detail = participation[p.id]
      if (!detail?.roles?.includes('speaker')) participation[p.id] = { ...detail, roles: [...detail?.roles ?? [], 'speaker'] }
    }
    return { ...item, text, participation, participant_ids: [...ids], attributes: { ...item.attributes, speaker: speaker.excerpt } }
  }
  const unavailable = new Set(initial.scenes.flatMap(scene => scene.items.filter(item =>
    changes.some(change => change.target === item.id) && !revise(scene, item, item.text)).map(item => item.id)))
  // 删减记录只在本机对照。相同文字可能是独立表达，需作者结合原处决定。
  const removed = initial.removals?.filter(row => row.intentional).flatMap(({ scene }) =>
    scene.items.map(item => ({ heading: scene.heading, item }))) ?? []
  const initialItems = new Map(initial.scenes.flatMap(scene => scene.items.map(item => [item.id, item] as const)))
  const conflicts = new Map(changes.map(({ target, text }) => {
    const current = initialItems.get(target)
    const affected = removed.filter(({ item }) => {
      const excerpt = item.text.trim()
      if (excerpt && text.includes(excerpt) && !current?.text.includes(excerpt)) return true
      return addition && links.some(link => link.target === item.id &&
        request.sources?.some(source => source.start < link.end && source.end > link.start))
    })
    return [target, affected]
  }))
  const needsConfirmation = (id: string) => !!conflicts.get(id)?.length && !confirmed.includes(id)
  const describe = (scene: Scene, item: ScriptItem) => [
    t(scriptKinds[item.kind]), item.attributes?.speaker,
    ...scene.participants?.filter(p => item.participant_ids?.includes(p.id))
      .map(p => [item.participation?.[p.id]?.roles?.includes('speaker') && t('说话人'), p.name,
        p.identity_id ?? p.object_id, p.role_id].filter(Boolean).join(' · ')) ?? [],
  ].filter(Boolean).join(' · ')
  const choose = (id: string, action: 'keep' | 'take' | 'edit') => {
    const next = { ...choices }
    for (const { target, text } of linkedChanges(initial, changes, id)) {
      if (action === 'keep') delete next[target]
      else next[target] = { text, editing: action === 'edit' }
    }
    setChoices(next)
    show(false)
  }
  const submit = () => {
    if (stale || disabled || !preview || Object.keys(choices).some(needsConfirmation) || [...unavailable].some(id => choices[id])) return
    const { notes, requirements, objects, conversion, recipient_edits, removals } = draft
    const scenes = draft.scenes.map(scene => {
      const items = [...scene.items]
      if (addition?.scene_id === scene.id && choices[addition.target]) {
        const at = addition.after ? items.findIndex(item => item.id === addition.after) + 1 : 0
        items.splice(at, 0, { id: addition.target, kind: addition.kind, text: '',
          insertion: { task_id: report.taskId, link: request.sources![0] } })
      }
      return { ...scene, items: items.map(item => {
        const choice = choices[item.id]
        if (!choice) return item
        const generated = changes.find(row => row.target === item.id)!.text
        return { ...revise(scene, item, choice.text)!,
          upstream: request.selection && (changed || item.upstream) ? {
            task_id: report.taskId, source_version: report.source_version,
            links: request.sources!.filter(link => link.target === item.id),
          } : item.upstream,
          revision: { task_id: report.taskId, generated, source: !!request.selection } }
      }) }
    })
    apply({ notes, requirements, objects, conversion, recipient_edits, removals, scenes })
  }
  return <section aria-label={t('核对重做差异')}>
    <p>{t('保持现有场序、场头、场界与原稿要求。请核对人工增删和连续性，未选项保持原样。')}</p>
    {stale && <>
      <p role="alert">{t('输入已变化，旧候选仅供对照。')}</p>
      {request.targets.flatMap(({ scene }) => scene.items.map(item => <p key={item.id}>
        {t('发起时的剧本')} · {scene.heading} · {item.text}
      </p>))}
    </>}
    {changes.map(({ target, text }) => {
      const index = initial.scenes.findIndex(scene => addition ? scene.id === addition.scene_id : scene.items.some(item => item.id === target))
      const scene = initial.scenes[index]
      const item: ScriptItem | undefined = addition ? { id: target, kind: addition.kind, text: '' } : scene?.items.find(row => row.id === target)
      if (!item || !scene) return <p key={target}>{t('剧本任务目标已失效，请返回章节列表')} · {t('候选')} · {text}</p>
      const position = addition ? scene.items.findIndex(row => row.id === addition.after) + 2 : scene.items.indexOf(item) + 1
      const before = item.upstream?.links ?? links.filter(link => link.target === target)
      const after = request.sources?.filter(link => link.target === target) ?? before
      const origin = item.revision ? t(item.revision.source ? '从原文重新转换' : '按现稿调整')
        : !before.length ? t('人工创作') : before.some(link => link.field === item.kind && link.excerpt === item.text) ? t('原稿转换') : t('人工调整')
      const choice = choices[target]
      const next = revise(scene, item, text)
      const linked = linkedChanges(initial, changes, target)
      const blocked = linked.some(change => unavailable.has(change.target))
      const conflict = linked.find(change => change.conflict)?.conflict
      const protectedChange = !!conflict || linked.some(change => needsConfirmation(change.target))
      return <article key={target} style={{ overflowWrap: 'anywhere' }}>
        <strong>{t('第 {{count}} 场', { count: index + 1 })} · {scene.heading} · {t('第 {{count}} 项', { count: position })}</strong>
        {conflict && <p role="alert">{t(request.selection ? '建议与原文冲突，保留原有表达。' : '建议与现稿冲突，保留原有表达。')} · {conflict}</p>}
        {item.joined?.map(header => <p key={header.id}>{t('合并前场头')} · {header.heading}</p>)}
        {Object.entries(item.attributes ?? {}).map(([key, value]) => key !== 'speaker' && value &&
          <p key={key}>{t(itemFields(item.kind)[key])} · {value}</p>)}
        {conflicts.get(target)?.map(({ heading, item: deleted }) =>
          <p key={deleted.id} role="alert">{t('可能恢复主动删减')} · {heading} · {deleted.text}</p>)}
        {!!conflicts.get(target)?.length && <label>
          <input type="checkbox" disabled={stale || disabled} checked={confirmed.includes(target)}
            onChange={event => {
              if (event.target.checked) confirm([...confirmed, target])
              else { confirm(confirmed.filter(key => key !== target)); choose(target, 'keep') }
            }} />{t('已核对删减，允许选择此候选')}
        </label>}
        <TextComparison compact title={t('正文')} beforeLabel={t(stale ? '当前剧本' : '发起时的剧本')}
          afterLabel={t('候选')} state={{ before: item.text, after: text }} />
        <TextComparison compact title={t('参与者')} beforeLabel={t(stale ? '当前剧本' : '发起时的剧本')} afterLabel={t('候选')}
          state={{ before: describe(scene, item), after: next ? describe(scene, next) : t('待核对') }} />
        <TextComparison compact title={t('来源性质')} beforeLabel={t(stale ? '当前剧本' : '发起时的剧本')} afterLabel={t('候选')}
          state={{ before: addition ? '' : origin, after: t(request.selection ? '从原文重新转换' : '按现稿调整') }} />
        {[before, after].map((rows, side) => <div key={side}>
          {t(side ? '候选出处' : '发起时的出处')} · {!rows.length && t('无原文映射')}
          {rows.map((link, i) => <Button type="link" key={i} disabled={stale}
            onClick={() => locate(link)}>[{link.start},{link.end}) · {link.excerpt}</Button>)}
        </div>)}
        {linked.length > 1 && <p>{t('共享同一事实或承接状态的改动将一起取舍。')} {t('联动范围')} · {linked.map(c => c.text).join(' / ')}</p>}
        {blocked && <p role="alert">{t('无法唯一确认原说话人，请先核对场内参与者。')}</p>}
        <Space wrap>
          <Button disabled={stale || disabled || blocked} aria-pressed={!choice} onClick={() => choose(target, 'keep')}>{t('保留此项')}</Button>
          <Button disabled={stale || disabled || blocked || protectedChange} aria-pressed={!!choice && !choice.editing} onClick={() => choose(target, 'take')}>{t('采用此项')}</Button>
          <Button disabled={stale || disabled || blocked || protectedChange} aria-pressed={!!choice?.editing} onClick={() => choose(target, 'edit')}>{t('编辑候选')}</Button>
        </Space>
        {choice?.editing && <Input.TextArea aria-label={t('编辑候选')} value={choice.text} disabled={stale || disabled}
          onChange={event => { show(false); setChoices({ ...choices, [target]: { text: event.target.value, editing: true } }) }} />}
        {preview && <p>{t('当前选择的结果')} · {choice && next ? describe(scene, next) : describe(scene, item)} · {choice?.text ?? item.text}</p>}
      </article>
    })}
    <Button disabled={stale || disabled || !Object.keys(choices).length || Object.values(choices).some(c => !c.text.trim())}
      onClick={() => show(true)}>{t('预览所选修改')}</Button>
    {preview && <Button disabled={stale || disabled} type="primary" onClick={submit}>{t('应用所选到本机稿')}</Button>}
  </section>
}
