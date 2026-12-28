import { lookContinuity } from './lookContinuity'
import { boardReady } from './planBoards'
import { Button, Input, Modal } from 'antd'
import { useState } from 'react'
import type { ContinuityNote, PlanDirection, PlanRead, ScriptConversion } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 只沿采用稿中的明确引用核对。拍摄顺序只筛选受影响位置，来源可以在范围外。 */
export function ShootingContinuity({ script, proof, order, waits, positions, plan, busy, adopt, handoff }: {
  handoff?: boolean
  script: PlanRead['structured_script']
  plan?: PlanRead
  busy: boolean
  adopt: (value: PlanDirection) => Promise<boolean>
  proof: ScriptConversion
  order: string[]
  waits?: Set<string> | null
  positions: Map<string, string>
}) {
  const t = useUiText()
  const direction = plan?.direction
  const items = new Map(script.scenes.flatMap(scene => scene.items.map(item => [item.id, { scene, item }] as const)))
  const included = (id: string) => order.includes(items.get(id)?.scene.id ?? '')
  const edges = proof.continuity?.filter(edge => included(edge.target)
    || (handoff && edge.kind === '未完动作' && included(edge.source))) ?? []
  const notes = direction?.continuity ?? []
  const rows = edges.map(edge => {
    const note = notes.find(n => JSON.stringify(n.edge) === JSON.stringify(edge))
    const save = (next: ContinuityNote) => adopt({
      statement: '', ...direction, continuity: [...notes.filter(n => n !== note), next],
    })
    return { edge, note, save }
  })
  const status = (id: string) => {
    if (script.recipient_edits?.some(edit => edit.pending.includes(id))) return t('交接未决')
    if (waits?.has(id)) return t('待核对')
  }
  const describe = (id: string) => {
    const entry = items.get(id)
    if (!entry) return t('来源已移出')
    const { scene, item } = entry
    return [status(id), positions.get(id), scene.story_time, scene.narrative_form, item.text].filter(Boolean).join(' · ')
  }
  const roles = new Map([['owns', t('物主')], ['keeps', t('受托者')], ['uses', t('使用者')]])
  const names = new Map(script.scenes.flatMap(scene =>
    scene.participants?.map(p => [p.identity_id, p.name] as const) ?? []))
  const relations = proof.relations?.filter(({ fact, targets }) => roles.has(fact.code) && targets.some(included)) ?? []
  // 不同视点可能重复呈现同一事件，只合并引用同一原始区间的记录。
  const events = new Map<string, { excerpt: string; targets: Set<string> }>()
  for (const { field, target, start, end, excerpt } of proof.links) {
    if (field !== 'event' || !items.has(target)) continue
    const key = start + '-' + end
    const event = events.get(key) ?? { excerpt, targets: new Set<string>() }
    event.targets.add(target)
    events.set(key, event)
  }
  const repeats = Array.from(events.values()).filter(({ targets }) => targets.size > 1 && [...targets].some(included))
  const count = edges.length + relations.length + repeats.length
  if (!count) return null
  // 只展示承接两端实际采用的局部决定。同一位置的情绪、天气等说明只读一次。
  const related = new Set(edges.flatMap(edge => [edge.source, edge.target]))
  const decision = (id: string) => direction?.decisions?.[id] || direction?.shared?.find(group => group.targets.includes(id))?.text
  const targets = new Set([...related].flatMap(id => [items.get(id)?.scene.id ?? '', id]))
  const decisions = [...targets].filter(Boolean).map(id => ({ id, text: decision(id) }))
  const location = (id: string) => positions.get(id) ?? t('第 {{count}} 场', { count: script.scenes.findIndex(s => s.id === id) + 1 })
  const compare = plan && lookContinuity(plan)
  const checks = rows.map(({ edge, note, save }) => {
    const { source, target } = edge
    const scene = items.get(source)?.scene.id
    const missing = !scene || status(source) || status(target)
    const looks = plan?.shared_looks?.filter(look => {
      const design = plan.object_designs?.find(d => d.object_id === look.object_id && d.scene_id === scene)
      return design?.choice?.method !== 'exclude' && plan.production_objects?.find(o => o.id === look.object_id)
        ?.uses.some(use => use.scene_id === scene && (!use.item_id || use.item_id === source)
          && (use.look_id ?? design?.look_id) === look.id)
    }) ?? []
    const selected = looks.find(look => look.id === note?.look_id)
    const current: ContinuityNote = note ?? { edge, need: 'script' }
    const continuity = compare?.(edge, selected?.object_id) ?? []
    const basis = JSON.stringify([current.need, selected?.id, selected?.description, !!missing,
      ...[source, target].flatMap(id => [decision(items.get(id)?.scene.id ?? ''), decision(id)]), ...continuity])
    const stale = current.action && basis !== current.basis
    const held = current.action && !['carry', 'exception'].includes(current.action)
    const paused = stale || held || missing || current.need === 'footage' || (current.need === 'look' && !selected)
    return { edge, save, scene, looks, selected, current, basis, continuity, stale, held, missing, paused }
  })
  const content = <section aria-label={handoff ? t('交接限制') : t('剧本承接')}>
      <strong>{t('剧本承接')} · {count}</strong>
      {!handoff && <p>{t('按剧本引用查阅，不需要等待实拍。')}</p>}
      {!!edges.length && <p>{t('只暂停所列承接，独立工作可继续。')}</p>}
      {checks.map(({ edge, save, scene, looks, selected, current, basis, continuity, stale, held, missing }, index) => {
        const { kind, subject, source, target } = edge
        // 这里仅判断续办条件。未接入下游分镜和选片时，不能用实证备注代替选用结果。
        const guidance = () => {
          if (stale) return t('处理依据已变化，请复查此项。')
          if (held) return t('此项暂停，处理后请主动继续。')
          if (missing) return t('缺少剧情状态，请核对剧本。')
          if (current.need === 'footage') return t('缺少指定前镜选用素材，请在选用后继续。')
          if (current.need === 'look' && !selected) return t('缺少造型决定，请先采用并指定来源造型。')
          if (current.need !== 'board') return t('已有依据，可继续。')
          if (!scene || !plan?.shooting_order.includes(scene) || scene === items.get(target)?.scene.id) {
            return t('来源不在可等待的前场范围内。')
          }
          if (boardReady(plan, scene)) return t('前场分镜已齐备，请核对后手动授权继续。')
          // 同一条目的其他必要依据仍缺失时，单独等一个前场也无法续办。
          const related = checks.filter(row => row.edge.target === target)
          if (related.some(row => row.paused)) return t('此项暂停，处理后请主动继续。')
          const boards = new Set(related.filter(row => row.current.need === 'board').map(row => row.scene))
          return boards.size > 1 ? t('多个必要前场未就绪，暂停此项，齐备后请主动继续。')
            : t('缺少前场分镜，有效授权内可自动等待此场。')
        }
        if (handoff) {
          const linked = kind === '未完动作' && scene !== items.get(target)?.scene.id
          const split = linked && (!included(source) || !included(target))
          return <p key={index}>
            {t(kind)} · {subject} · {positions.get(source) ?? t('来源已移出')} → {positions.get(target) ?? t('待核对')}
            {linked && <> · {t('跨场动作不可拆分')}</>}
            {split ? <> · {t('请一同选择，或暂缓这段动作。')}</> : <> · {guidance()}</>}
            {!split && !missing && current.need === 'script' && <> · {items.get(source)?.item.text}</>}
            {selected && <> · {selected.description}</>}
            {current.shot && <> · {current.shot}</>}
            {current.action && !held && !stale && <> · {t('已核对')} · {current.action === 'exception' ? t('仅此处例外') : t('仅此处沿用')}</>}
          </p>
        }
        return <div key={index} style={{ marginBlock: 12 }}>
          <strong>{t(kind)} · {subject}</strong>
          <br />{describe(source)} → {describe(target)}
          {continuity.map(row => <section key={row.object} aria-label={t('造型核对')}>
            <strong>{t('造型核对')}</strong>
            {[source, target].map(id => <div key={id}>
              {positions.get(id)} · {(id === source ? row.source : row.target).map(use =>
                ['#' + (use.index + 1), use.name, plan?.shared_looks?.find(look => look.id === use.look)?.name, use.description,
                  use.variation, use.state, use.unavailable ? t('定妆照待核对') : use.photo && t('已选定妆照')].filter(Boolean).join(' · ')).join(' / ')}
            </div>)}
            <small>{t('请核对动作起止。可在参与安排中分别使用形象，或记录仅此处例外。')}</small>
          </section>)}
          <br />{t('实际表现')} · {current.observation || t('未知')}
          {current.shot && <p>{t('指定前镜')} · {current.shot}</p>}
          {!plan && missing && <p>{guidance()}</p>}
          {plan && <div>
            <select aria-label={subject + t('承接依据')} value={selected?.id ?? current.need} disabled={busy}
              style={{ minHeight: 40, maxWidth: '100%' }}
              onChange={e => {
                const value = e.target.value
                void save({ ...current, shot: undefined,
                  need: looks.some(look => look.id === value) ? 'look' : value as ContinuityNote['need'],
                  look_id: looks.find(look => look.id === value)?.id })
              }}>
              <option value="script">{t('剧本状态')}</option>
              <option value="board">{t('前场分镜')}</option>
              <option value="footage">{t('指定前镜选用素材')}</option>
              <option value="look">{t('待定造型')}</option>
              {looks.map(look => <option key={look.id} value={look.id}>{look.name}</option>)}
            </select>
            {selected && <p>{selected.description}</p>}
            <p>{guidance()}</p>
            <div><RecordNote current={current} basis={basis} busy={busy} save={save}
              position={[subject, describe(source), '→', describe(target)].join(' ')} /></div>
          </div>}
          {kind === '持有' && <><br />{t('仅凭持有，物主未知、受托者未知、使用者未知。')}</>}
        </div>
      })}
      {relations.map(({ fact, targets }, index) => <p key={index}>
        <strong>{roles.get(fact.code)}</strong> · {names.get(fact.source) ?? t('未知')} · {names.get(fact.target) ?? t('未知')}
        <br />{targets.filter(included).map(describe).join(' / ')}
      </p>)}
      {!handoff && repeats.map(({ excerpt, targets }, index) => <p key={index}>
        {t('同一事件 · {{count}} 次呈现', { count: targets.size })} · {excerpt} · {[...targets].map(id => positions.get(id)).join(' / ')}
      </p>)}
      {!handoff && decisions.map(({ id, text }) => text && <p key={id}>
        <strong>{t('导演决定')}</strong> · {location(id)} · {text}
      </p>)}
    </section>
  return handoff ? content : <details>
    <summary style={{ lineHeight: '40px', cursor: 'pointer' }}>{t('场记核对')}</summary>
    {content}
  </details>
}

function RecordNote({ current, basis, position, busy, save }: {
  current: ContinuityNote
  basis: string
  position: string
  busy: boolean
  save: (note: ContinuityNote) => Promise<boolean>
}) {
  const t = useUiText()
  const actions = {
    exception: t('仅此处例外'), repair: t('修补'), carry: t('仅此处沿用'), defer: t('暂缓'), redo: t('重做'),
  }
  const [draft, edit] = useState<ContinuityNote>()
  const action = draft?.action
  const invalid = !!action && (!draft.reason?.trim() || (action !== 'exception' && !draft.observation?.trim()))
  return <>
    {current.action && <p>{actions[current.action]} · {current.reason}</p>}
    <Button disabled={busy} onClick={() => edit(current)}>{t('记录实证或例外')}</Button>
    {draft && <Modal open title={t('记录实证或例外')} okText={t('保存场记')} cancelText={t('取消')}
      styles={{ body: { maxHeight: '55dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      onCancel={() => edit(undefined)} okButtonProps={{ disabled: busy || invalid }}
      onOk={async () => {
        if (await save({
          edge: draft.edge, need: draft.need, look_id: draft.look_id,
          observation: draft.observation?.trim() || undefined,
          action: action || undefined, reason: action ? draft.reason?.trim() : undefined,
          basis: action ? basis : undefined, shot: draft.shot?.trim() || undefined,
        })) edit(undefined)
      }}>
      <p>{position}</p>
      {draft.need === 'footage' && <label>{t('指定前镜')}
        <Input maxLength={128} value={draft.shot ?? ''} onChange={e => edit({ ...draft, shot: e.target.value })} />
      </label>}
      <label>{t('人工确认的实际表现')}
        <Input.TextArea maxLength={1000} value={draft.observation ?? ''} rows={3}
          onChange={e => edit({ ...draft, observation: e.target.value })} />
      </label>
      <p>{t('仅作用于上述承接，不改变剧本或选片。')}</p>
      <label>{t('创作者处理')}
        <select style={{ minHeight: 40 }} value={action ?? ''}
          onChange={e => edit({ ...draft, action: e.target.value as ContinuityNote['action'] })}>
          <option value="">{t('不作决定')}</option>
          {Object.entries(actions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {action && <div><label>{t('处理理由')}
        <Input.TextArea rows={2} maxLength={500} value={draft.reason ?? ''}
          onChange={e => edit({ ...draft, reason: e.target.value })} />
      </label></div>}
    </Modal>}
  </>
}
