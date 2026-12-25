import type { SemanticControl } from './ScriptSemantic'
import { ScriptOrigins } from './ScriptOrigins'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, Dropdown, Input, Space } from 'antd'
import { useUiText } from '../../../../uiText'
import { ItemParticipation } from './ItemParticipation'
import { ScriptParticipants } from './ScriptParticipants'
import type { ChapterRead, AdoptedScript, ScriptDraft, ScriptItem } from '../../../../services/generated'
import { itemFields, scriptKinds } from './scriptItems'

const kinds = Object.keys(scriptKinds) as Array<ScriptItem['kind']>
const sceneFields = {
  source_number: '原稿场号', title: '标题', location: '地点', interior_exterior: '内外景',
  time_of_day: '时段', story_time: '剧情时间', narrative_form: '叙事形式',
  notes: '本场叙事说明', requirements: '本场明确要求',
} as const

function SceneItems({ scene, update, disabled, reading, objects, focus }: {
  objects: NonNullable<ScriptDraft['objects']>
  focus?: (id: string) => void
  scene: ScriptDraft['scenes'][number]
  update: (scene: ScriptDraft['scenes'][number]) => void
  disabled: boolean
  reading: boolean
}) {
  const t = useUiText()
  const insert = (kind: ScriptItem['kind'], at: number) => {
    const items = [...scene.items]
    items.splice(at, 0, { id: crypto.randomUUID(), kind, text: '' })
    update({ ...scene, items })
  }
  return <>
    {scene.items.map((item, index) => {
      const label = t(scriptKinds[item.kind])
      const fields = Object.entries(itemFields(item.kind))
      const change = (patch: Partial<ScriptItem>) => update({
        ...scene, items: scene.items.map(row => row.id === item.id ? { ...row, ...patch } : row),
      })
      if (reading) return <article key={item.id}>
        <strong>{label}</strong>
        <ItemParticipation {...{ scene, item, index, change, disabled, reading, objects, focus }} />
        {fields.map(([key, name]) => item.attributes?.[key] &&
          <div key={key}>{t(name)} · {item.attributes[key]}</div>)}
        <p>{item.text}</p>
        <Button disabled={disabled} type="link" onClick={() => focus?.(item.id)}>{t('编辑本项')}</Button>
      </article>
      return <div key={item.id}>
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
      </div>
    })}
    {!reading && <Space wrap>{kinds.map(kind =>
      <Button key={kind} disabled={disabled} onClick={() => insert(kind, scene.items.length)}>
        {t('添加{{kind}}', { kind: t(scriptKinds[kind]) })}
      </Button>)}</Space>}
  </>
}

export function ChapterScriptEditor({ chapter, draft, adopted, editing, change, hasSource, disabled, prepare, semantic }: {
  semantic?: SemanticControl
  chapter?: ChapterRead
  draft?: ScriptDraft
  adopted?: AdoptedScript | null
  editing: boolean
  change: (draft: ScriptDraft) => void
  hasSource: boolean
  disabled: boolean
  prepare: () => void
}) {
  const t = useUiText()
  const [reading, setReading] = useState(false)
  const focus = (id: string) => {
    flushSync(() => setReading(false))
    document.getElementById(`script-${id}`)?.focus()
  }
  const [manual, setManual] = useState(false)
  if (!draft) return <div>
    <p>{t('推荐先完善并分析原文，再生成剧本并局部调整。')}</p>
    {manual && <p>{t('手写需要逐场维护参与者、动作、对白和原文关联。缺少依据会限制剧情核对和后续拍摄设计。')}</p>}
    <Space wrap>
      <Button type="primary" onClick={prepare}>{!manual ? t('生成剧本') : hasSource ? t('从原文生成') : t('前往原文')}</Button>
      {manual
        ? <Button disabled={disabled} onClick={() => change({ scenes: [] })}>{t('继续手写')}</Button>
        : <Button disabled={disabled} onClick={() => setManual(true)}>{t('手动编写')}</Button>}
    </Space>
  </div>

  // 正式稿带有服务端记录的来源和依据，只提交可编辑字段。
  const { notes, requirements, scenes, objects = [] } = draft
  const edit = (patch: Partial<ScriptDraft>) => change({ notes, requirements, scenes, objects, conversion: draft.conversion, ...patch })
  const update = (scene: ScriptDraft['scenes'][number]) =>
    edit({ scenes: draft.scenes.map(row => row.id === scene.id ? scene : row) })
  return <div>
    {adopted && <Button onClick={prepare} disabled={disabled}>{t('生成剧本')}</Button>}
    <strong>{editing ? t('仅本机草稿') : t('当前正式剧本')}</strong> · <span>{draft.conversion ? t('原稿转换') : t('人工创作')}</span>
    {editing && draft.conversion && <p>{t('保存即采用本机剧本及所列正式原文、解释与身份依据。')}</p>}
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
      {scenes.map((scene, index) => <section key={scene.id}>
        <h3>{t('第 {{count}} 场', { count: index + 1 })} · {scene.heading || t('待定')}</h3>
        {(Object.keys(sceneFields) as Array<keyof typeof sceneFields>).map(key =>
          scene[key] && <div key={key}>{t(sceneFields[key])} · {scene[key]}</div>)}
        <ScriptParticipants chapter={chapter} objects={objects} scene={scene} disabled reading update={update} />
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
      {draft.scenes.map((scene, index) => <section key={scene.id}>
        <h3>{t('第 {{count}} 场', { count: index + 1 })}</h3>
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
        <ScriptParticipants chapter={chapter} objects={objects} scene={scene} update={update} disabled={disabled} reading={false} />
        <SceneItems scene={scene} objects={objects} update={update} disabled={disabled} reading={false} />
        {!scene.items.some(item => item.text.trim()) &&
          <Button disabled={disabled} onClick={() => edit({ scenes: draft.scenes.filter(row => row.id !== scene.id) })}>{t('移除空场')}</Button>}
      </section>)}
      <Button disabled={disabled} onClick={() => edit({
        scenes: [...draft.scenes, { id: crypto.randomUUID(), heading: '', items: [] }],
      })}>{t('插入空场')}</Button>
    </>}
  </div>
}
