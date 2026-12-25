import { useState } from 'react'
import { Button, Input, Space } from 'antd'
import { useUiText } from '../../../../uiText'
import type { AdoptedScript, ScriptDraft } from '../../../../services/generated'

export function ChapterScriptEditor({ draft, adopted, editing, change, hasSource, disabled, prepare }: {
  draft?: ScriptDraft
  adopted?: AdoptedScript | null
  editing: boolean
  change: (draft: ScriptDraft) => void
  hasSource: boolean
  disabled: boolean
  prepare: () => void
}) {
  const t = useUiText()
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

  const update = (scene: ScriptDraft['scenes'][number]) =>
    change({ scenes: draft.scenes.map(row => row.id === scene.id ? scene : row) })
  return <div>
    <strong>{editing ? t('仅本机草稿') : t('当前正式剧本')}</strong> · <span>{t('人工创作')}</span>
    {adopted && <details open>
      <summary>{t('正式剧本采用的原文或设定')}</summary>
      <p style={{ whiteSpace: 'pre-wrap', maxHeight: '8em', overflow: 'auto' }}>{adopted.source_text}</p>
    </details>}
    <p>{t('修改只影响剧本和采用它的下游，不会回写原文、故事理解或项目资料。')}</p>
    {draft.scenes.map((scene, index) => <section key={scene.id}>
      <h3>{t('第 {{count}} 场', { count: index + 1 })}</h3>
      <label className="chapter-editor-field">{t('场头')}
        <Input value={scene.heading} readOnly={disabled} onChange={event => update({ ...scene, heading: event.target.value })} />
      </label>
      {scene.items.map(item => <label key={item.id} className="chapter-editor-field">{t('动作')}
        <Input.TextArea autoSize value={item.text} readOnly={disabled} onChange={event => update({
          ...scene, items: scene.items.map(row => row.id === item.id ? { ...row, text: event.target.value } : row),
        })} />
      </label>)}
      <Button disabled={disabled} onClick={() => update({ ...scene,
        items: [...scene.items, { id: crypto.randomUUID(), kind: 'action', text: '' }],
      })}>{t('添加动作')}</Button>
      {!scene.items.some(item => item.text.trim()) &&
        <Button disabled={disabled} onClick={() => change({ scenes: draft.scenes.filter(row => row.id !== scene.id) })}>{t('移除空场')}</Button>}
    </section>)}
    <Button disabled={disabled} onClick={() => change({
      scenes: [...draft.scenes, { id: crypto.randomUUID(), heading: '', items: [] }],
    })}>{t('插入空场')}</Button>
  </div>
}
