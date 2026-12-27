import { ScriptRecipient } from './ScriptRecipient'
import { ScriptRemoval } from './ScriptRemoval'
import { joinScenes, splitItem, splitScene, splitPending, withPieces } from './scriptCuts'
import type { SemanticControl } from './ScriptSemantic'
import { ScriptOrigins } from './ScriptOrigins'
import { type MutableRefObject, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, Dropdown, Input, Space } from 'antd'
import { useUiText } from '../../../../uiText'
import { ItemParticipation } from './ItemParticipation'
import { ScriptParticipants } from './ScriptParticipants'
import type { ChapterRead, AdoptedScript, ScriptDraft, ScriptItem_Input as ScriptItem } from '../../../../services/generated'
import { itemFields, pendingScriptTargets, scriptKinds } from './scriptItems'

const kinds = Object.keys(scriptKinds) as Array<ScriptItem['kind']>
const sceneFields = {
  source_number: '原稿场号', title: '标题', location: '地点', interior_exterior: '内外景',
  time_of_day: '时段', story_time: '剧情时间', narrative_form: '叙事形式',
  notes: '本场叙事说明', requirements: '本场明确要求',
} as const

type Scene = ScriptDraft['scenes'][number]

/** 项与出处共用原标识。场内参与者独立编号，同名也不自动合并。 */
function moveItem(scenes: Scene[], source: Scene, target: Scene, item: ScriptItem) {
  const participants = [...target.participants ?? []]
  const participation: NonNullable<ScriptItem['participation']> = {}
  const participant_ids: string[] = []
  for (const id of item.participant_ids ?? []) {
    const member = source.participants?.find(row => row.id === id)
    if (!member) return
    const next = crypto.randomUUID()
    participants.push({ ...member, id: next })
    participant_ids.push(next)
    if (item.participation?.[id]) participation[next] = item.participation[id]
  }
  return scenes.map(scene => {
    if (scene.id === source.id) return { ...scene, items: source.items.filter(row => row.id !== item.id) }
    if (scene.id === target.id) return {
      ...scene, participants, items: [...scene.items, { ...item, participant_ids, participation }],
    }
    return scene
  })
}

function SceneItems({ scene, update, disabled, reading, objects, focus, scenes, reorder, proof }: {
  proof?: ScriptDraft['conversion']
  scenes?: Scene[]
  reorder?: (scenes: Scene[]) => void
  objects: NonNullable<ScriptDraft['objects']>
  focus?: (id: string) => void
  scene: ScriptDraft['scenes'][number]
  update: (scene: ScriptDraft['scenes'][number]) => void
  disabled: boolean
  reading: boolean
}) {
  const t = useUiText()
  const [invalidCut, setInvalidCut] = useState<string>()
  const [moving, setMoving] = useState<{ id: string; to: string }>()
  const insert = (kind: ScriptItem['kind'], at: number) => {
    const items = [...scene.items]
    items.splice(at, 0, { id: crypto.randomUUID(), kind, text: '' })
    update({ ...scene, items })
  }
  return <>
    {scene.items.map((item, index) => {
      const label = t(scriptKinds[item.kind])
      const target = moving?.id === item.id ? scenes?.find(row => row.id === moving.to) : undefined
      const fields = Object.entries(itemFields(item.kind))
      const change = (patch: Partial<ScriptItem>) => update({
        ...scene, items: scene.items.map(row => row.id === item.id ? { ...row, ...patch } : row),
      })
      const joined = item.joined?.map(header => <aside key={header.id} id={`script-${header.id}`} tabIndex={-1}>
        <strong>{t('合入的原场头')} · {header.heading || t('待定')}</strong>
        {(Object.keys(sceneFields) as Array<keyof typeof sceneFields>).map(key =>
          header[key] && <div key={key}>{t(sceneFields[key])} · {header[key]}</div>)}
        <p>{t('请核对原场的局部要求及前后场的连续性。')}</p>
      </aside>)
      if (reading) return <article key={item.id}>
        {joined}
        <strong>{label}</strong>
        <ItemParticipation {...{ scene, item, index, change, disabled, reading, objects, focus }} />
        {fields.map(([key, name]) => item.attributes?.[key] &&
          <div key={key}>{t(name)} · {item.attributes[key]}</div>)}
        <p>{item.text}</p>
        <Button disabled={disabled} type="link" onClick={() => focus?.(item.id)}>{t('编辑本项')}</Button>
      </article>
      return <div key={item.id}>
        {joined}
        {item.revision && <small>{t(item.revision.source ? '从原文重新转换' : '按现稿调整')}
          {item.text !== item.revision.generated && t(' · 已手改')}</small>}
        {item.insertion && !proof && <p>{t('原文')} [{item.insertion.link.start},{item.insertion.link.end}) · {item.insertion.link.excerpt}</p>}
        <label className="chapter-editor-field">{label}
          <Input.TextArea id={`script-${item.id}`} autoSize value={item.text} readOnly={disabled} onChange={event => change({ text: event.target.value })} />
        </label>
        <ItemParticipation {...{ scene, item, index, change, disabled, reading, objects, focus }} />
        <details>
          <summary>{t('{{kind}}详情', { kind: label })}</summary>
          <div className="chapter-script-fields">
            {fields.map(([key, name]) => <label key={key} className="chapter-editor-field">{t(name)}
              <Input.TextArea autoSize readOnly={disabled} value={item.attributes?.[key]}
                onChange={event => change({ attributes: { ...item.attributes, [key]: event.target.value } })} />
            </label>)}
          </div>
        </details>
        <Dropdown trigger={['click']} disabled={disabled} menu={{
          items: kinds.map(kind => ({ key: kind, label: t(scriptKinds[kind]), onClick: () => insert(kind, index + 1) })),
        }}>
          <Button type="link" size="small">{t('在第 {{count}} 项后插入', { count: index + 1 })}</Button>
        </Dropdown>
        <Button disabled={disabled} type="link" onClick={() => {
          const input = document.getElementById('script-' + item.id) as HTMLTextAreaElement
          const parts = splitItem(item, input.selectionStart, proof, scene)
          setInvalidCut(parts ? undefined : item.id)
          if (parts) {
            const items = [...scene.items]
            items.splice(index, 1, ...parts)
            update({ ...scene, items })
          }
        }}>{t('按光标拆项')}</Button>
        {invalidCut === item.id && <p>{t('请将光标放在原句中间。已改写或对应多处原文的内容请先核对出处。')}</p>}
        {item.piece && <p>{t('请核对拆分后的连续性和局部要求。原稿镜头与限定留在前段。')}</p>}
        {scenes && index > 0 && <Button disabled={disabled} type="link"
          onClick={() => reorder?.(splitScene(scenes, scene.id, index))}>{t('从本项另起一场')}</Button>}
        {scenes && scenes.length > 1 && <>
          <label className="chapter-editor-field">{t('第 {{count}} 项移至', { count: index + 1 })}
            <select disabled={disabled} value={target?.id ?? ''}
              onChange={event => setMoving({ id: item.id, to: event.target.value })}>
              <option value="">{t('选择本章其他场次')}</option>
              {scenes.map((row, n) => row.id !== scene.id && <option key={row.id} value={row.id}>
                {t('第 {{count}} 场', { count: n + 1 })} · {row.heading || t('待定')}
              </option>)}
            </select>
          </label>
          {target && <>
            <p>{t('请核对新场的参与者、局部时空和原稿要求。引用的参与者会独立添加，同名也不合并。')}</p>
            <p>{target.requirements} · {target.items[target.items.length - 1]?.text} → {item.text}</p>
            <Button disabled={disabled} onClick={() => {
              const next = moveItem(scenes, scene, target, item)
              if (next) {
                reorder?.(next)
                setMoving(undefined)
              }
            }}>{t('确认移至场末')}</Button>
          </>}
        </>}
      </div>
    })}
    {!reading && <Space wrap>{kinds.map(kind =>
      <Button key={kind} disabled={disabled} onClick={() => insert(kind, scene.items.length)}>
        {t('添加{{kind}}', { kind: t(scriptKinds[kind]) })}
      </Button>)}</Space>}
  </>
}

export type ScriptCursor = { id: string; start: number; end: number }

export function ChapterScriptEditor({ readingScene, cursor, chapter, draft, adopted, editing, change, hasSource, disabled, prepare, semantic }: {
  readingScene: MutableRefObject<string | undefined>
  cursor: MutableRefObject<ScriptCursor | undefined>
  semantic?: SemanticControl
  chapter?: Pick<ChapterRead, 'raw_text' | 'source_identities' | 'source_classifications' | 'understanding'>
  draft?: ScriptDraft
  adopted?: AdoptedScript | null
  editing: boolean
  change: (draft: ScriptDraft) => void
  hasSource: boolean
  disabled: boolean
  prepare: () => void
}) {
  const t = useUiText()
  const [reading, showReading] = useState(readingScene.current !== undefined)
  const setReading = (active: boolean) => {
    readingScene.current = active ? '' : undefined
    showReading(active)
  }
  const focus = (id: string) => {
    flushSync(() => setReading(false))
    document.getElementById(`script-${id}`)?.focus()
  }
  const [manual, setManual] = useState(false)
  if (!draft) return <div>
    <p>{t('推荐先完善并分析原文，再生成剧本并局部调整。')}</p>
    {manual && <p>{t('手写需要逐场维护参与者、动作、对白和原文关联。缺少依据会限制剧情核对和后续拍摄设计。')}</p>}
    <Space wrap>
      <Button type="primary" disabled={disabled} onClick={prepare}>{!manual ? t('生成剧本') : hasSource ? t('从原文生成') : t('前往原文')}</Button>
      {manual
        ? <Button disabled={disabled} onClick={() => change({ scenes: [] })}>{t('继续手写')}</Button>
        : <Button disabled={disabled} onClick={() => setManual(true)}>{t('手动编写')}</Button>}
    </Space>
  </div>

  // 正式稿带有服务端记录的来源和依据，只提交可编辑字段。
  const { notes, requirements, scenes, objects = [] } = draft
  const retained = adopted?.conversion && adopted.conversion.task_id === draft.conversion?.task_id
    ? adopted.identity_basis : null
  const projected = withPieces(draft)
  const edit = (patch: Partial<ScriptDraft>) => change({ notes, requirements, scenes, objects, recipient_edits: patch.scenes ? splitPending(draft, patch.scenes) : draft.recipient_edits, removals: draft.removals, conversion: draft.conversion, ...patch })
  const needsReview = (scene: Scene) => scene.items.some(item => item.text.trim()) ||
    draft.conversion?.links.some(link => link.target === scene.id || scene.items.some(item => item.id === link.target))
  const insertScene = (at: number) => {
    const next = [...scenes]
    next.splice(at, 0, { id: crypto.randomUUID(), heading: '', items: [] })
    edit({ scenes: next })
  }
  const moveScene = (from: number, to: number) => {
    const next = [...scenes]
    next.splice(to, 0, ...next.splice(from, 1))
    edit({ scenes: next })
  }
  const update = (scene: ScriptDraft['scenes'][number]) =>
    edit({ scenes: draft.scenes.map(row => row.id === scene.id ? scene : row) })
  const pending = pendingScriptTargets(draft).size
  return <div className="chapter-script-editor" onBlur={event => {
    const field = event.target
    if ((field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.id.startsWith('script-')) {
      cursor.current = { id: field.id, start: field.selectionStart ?? 0, end: field.selectionEnd ?? 0 }
    }
  }}>
    {!!scenes.length && <nav className="chapter-script-nav" aria-label={t('场次导航')}>
      <select aria-label={t('场次导航')} value="" onChange={event => {
        const id = event.target.value
        if (event.target.selectedOptions[0].dataset.tools) return document.getElementById('script-tools')?.focus()
        if (reading) {
          readingScene.current = id
          document.getElementById('reading-' + id)?.focus()
        } else focus(id)
      }}>
        <option value="" disabled>{t('场次导航')} · {scenes.length}</option>
        {scenes.map((scene, index) => <option key={scene.id} value={scene.id}>
          {t('第 {{count}} 场', { count: index + 1 })} · {scene.heading || t('待定')}
        </option>)}
        <option data-tools="true" value="tools">{t('返回剧本工具')}</option>
      </select>
      {draft.conversion && <Button onClick={() => document.getElementById('script-checklist')?.focus()}>
        {t('逐处出处')}{pending > 0 && ' · ' + t('待核对 {{count}}', { count: pending })}
      </Button>}
      <Button onClick={() => {
        const saved = cursor.current
        if (!saved) return focus(scenes[0].id)
        flushSync(() => setReading(false))
        const field = document.getElementById(saved.id)
        if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return focus(scenes[0].id)
        field.setSelectionRange(saved.start, saved.end)
        field.focus()
      }}>{t('返回编辑位置')}</Button>
    </nav>}
    {adopted && <Button onClick={prepare} disabled={disabled}>{t('生成剧本')}</Button>}
    <strong>{editing ? t('仅本机草稿') : t('当前正式剧本')}</strong> · <span>{draft.conversion ? t('原稿转换') : t('人工创作')}</span>
    {editing && draft.conversion && <p>{t('保存即采用本机剧本及所列正式原文、解释与身份依据。')}</p>}
    {draft.conversion?.pending_participants?.map(({ target, reference }) => {
      const item = scenes.flatMap(scene => scene.items).find(row => row.id === target)
      return item && <p key={target + ':' + reference.start}>
        <Button type="link" onClick={() => focus(target)}>{t('参与者未决，仅暂停依赖该身份的操作')} · {item.text}</Button>
        [{reference.start},{reference.end}) {reference.excerpt} · {reference.reason}
      </p>
    })}
    {draft.removals?.map(({ scene, intentional }, n) => <div key={scene.id} className="chapter-source-card">
      <strong>{intentional ? t('主动删减') : t('唯一表达缺口')}</strong> · {scene.heading || scene.items[0]?.text}
      {!intentional && <Button disabled={disabled} onClick={() => edit({
        removals: draft.removals?.map((row, i) => i === n ? { ...row, intentional: true } : row),
      })}>{t('确认主动删减')}</Button>}
    </div>)}
    {projected.conversion?.events?.map((row, i) => row.fact.transfer &&
      <ScriptRecipient key={i} draft={projected} row={row} edit={edit} disabled={disabled} />)}
    <ScriptOrigins semantic={semantic} draft={draft} focus={focus} raw={adopted?.source_text ?? chapter?.raw_text ?? ''}
      classifications={chapter?.source_classifications} />
    {adopted && <details open>
      <summary>{t('正式剧本采用的原文或设定')}</summary>
      <p style={{ whiteSpace: 'pre-wrap', maxHeight: '8em', overflow: 'auto' }}>{adopted.source_text}</p>
    </details>}
    <p>{t('修改只影响剧本和采用它的下游，不会回写原文、故事理解或项目资料。')}</p>
    <Button onClick={() => setReading(!reading)}>{reading ? t('编辑剧本') : t('阅读剧本')}</Button>
    {reading ? <div className="chapter-script-reading">
      {notes && <div>{t('全章叙事说明')} · {notes}</div>}
      {requirements && <div>{t('全章明确要求')} · {requirements}</div>}
      {scenes.map((scene, index) => <section id={`reading-${scene.id}`} tabIndex={-1} key={scene.id}>
        <h3>{t('第 {{count}} 场', { count: index + 1 })} · {scene.heading || t('待定')}</h3>
        {(Object.keys(sceneFields) as Array<keyof typeof sceneFields>).map(key =>
          scene[key] && <div key={key}>{t(sceneFields[key])} · {scene[key]}</div>)}
        <ScriptParticipants chapter={chapter} retained={retained} objects={objects} scene={scene} disabled reading update={update} />
        <SceneItems scene={scene} objects={objects} focus={focus} disabled={disabled} reading update={update} />
      </section>)}
    </div> : <>
      <label className="chapter-editor-field">{t('全章叙事说明')}
        <Input.TextArea autoSize value={notes} readOnly={disabled} onChange={event => edit({ notes: event.target.value })} />
      </label>
      <label className="chapter-editor-field">{t('全章明确要求')}
        <Input.TextArea autoSize value={requirements} readOnly={disabled} onChange={event => edit({ requirements: event.target.value })} />
      </label>
      {objects.map(object => <div key={object.id}>
        <label className="chapter-editor-field">{t('对象名称')}
          <Input value={object.name} readOnly={disabled} onChange={event => edit({
            objects: objects.map(row => row.id === object.id ? { ...row, name: event.target.value } : row),
          })} />
        </label>
        <Button disabled={disabled || scenes.some(scene => scene.participants?.some(row => row.object_id === object.id)
          || scene.items.some(row => Object.values(row.participation ?? {}).some(detail => detail.medium_id === object.id)))}
          onClick={() => edit({ objects: objects.filter(row => row.id !== object.id) })}>{t('移除剧本对象')}</Button>
      </div>)}
      <Button disabled={disabled} onClick={() => edit({
        objects: [...objects, { id: crypto.randomUUID(), name: '', origin: 'manual' }],
      })}>{t('新增剧本对象')}</Button>
      {scenes.length > 1 && <p>{t('只能合并相邻两场。后场的场头和要求留在其首项前，合并后请核对连续性。')}</p>}
      {draft.scenes.map((scene, index) => <section key={scene.id}>
        <h3>{t('第 {{count}} 场', { count: index + 1 })}</h3>
        <Space wrap>
          <Button disabled={disabled} onClick={() => insertScene(index)}>{t('在本场前插入')}</Button>
          <Button disabled={disabled || !index} onClick={() => moveScene(index, index - 1)}>{t('上移本场')}</Button>
          <Button disabled={disabled || index === scenes.length - 1} onClick={() => moveScene(index, index + 1)}>{t('下移本场')}</Button>
          {needsReview(scene) &&
            <ScriptRemoval draft={draft} scene={scene} disabled={disabled} edit={edit} />}
          {index + 1 < scenes.length && <Button disabled={disabled || !scenes[index + 1].items.length}
            onClick={() => edit({ scenes: joinScenes(scenes, index) })}>{t('与下一场合并')}</Button>}
        </Space>
        <label className="chapter-editor-field">{t('场头')}
          <Input id={`script-${scene.id}`} value={scene.heading} readOnly={disabled} onChange={event => update({ ...scene, heading: event.target.value })} />
        </label>
        <details>
          <summary>{t('场头与本场要求')}</summary>
          <div className="chapter-script-fields">
            {(Object.keys(sceneFields) as Array<keyof typeof sceneFields>).map(key =>
              <label key={key} className="chapter-editor-field">{t(sceneFields[key])}
                <Input.TextArea autoSize placeholder={t('待定')} readOnly={disabled} value={scene[key]}
                  onChange={event => update({ ...scene, [key]: event.target.value })} />
              </label>)}
          </div>
        </details>
        <ScriptParticipants chapter={chapter} retained={retained} objects={objects} scene={scene} update={update} disabled={disabled} reading={false} />
        <SceneItems proof={draft.conversion} scenes={scenes} reorder={next => edit({ scenes: next })} scene={scene} objects={objects} update={update} disabled={disabled} reading={false} />
        {!needsReview(scene) &&
          <Button disabled={disabled} onClick={() => edit({ scenes: draft.scenes.filter(row => row.id !== scene.id) })}>{t('移除空场')}</Button>}
      </section>)}
      <Button disabled={disabled} onClick={() => insertScene(scenes.length)}>{t('插入空场')}</Button>
    </>}
  </div>
}
