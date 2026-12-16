import { Alert } from 'antd'
import { useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { StudioChaptersService, type CanvasFixedSource, type ChapterCanvasBasis } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { chapterLocation } from '../directing/chapterNavigation'
import { useParams } from 'react-router-dom'

// JSON 存储可能重排对象键，数组内的原文顺序仍有意义。
function comparable(value: unknown) {
  return JSON.stringify(value ?? [], (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)
}

function changed(a: unknown, b: unknown) {
  return comparable(a) !== comparable(b)
}

export function BasisEvidence({ identities, reading }: {
  identities: ChapterCanvasBasis['source_identities']; reading?: ChapterCanvasBasis['understanding'] | null
}) {
  const uiText = useUiText()
  const names = new Map(reading?.mentions?.map(item => [item.identity_id, item.name]))
  for (const item of identities) names.set(item.id, item.name)
  return <div style={{ overflowWrap: 'anywhere' }}>
      {identities.map(item => <div key={item.id}>
        <strong>{item.excerpt} · {item.name}</strong>
        {item.mentioned_only && <span> · {uiText("仅被谈及")}</span>}
        {item.aliases?.map(alias => <p key={alias.start}>{alias.excerpt} · {alias.conditions}</p>)}
        {item.references?.map(ref => <p key={ref.start}>
          {ref.excerpt} · {(ref.targets ?? [item.id]).map(id => identities.find(row => row.id === id)?.name).join('、')}
          {' '}{ref.certainty} {ref.reason}
        </p>)}
      </div>)}
    {reading?.mentions?.map(item => <p key={item.start}>{item.excerpt} · {item.name} {item.conditions}</p>)}
    {[...reading?.references ?? [], ...reading?.blanks ?? []].map(ref => <p key={ref.start}>
      {ref.excerpt} · {ref.certainty} {ref.targets?.map((id: string) => names.get(id)).join('、')} {ref.reason}
    </p>)}
    {reading?.events?.map((event, i) => <p key={i}>{event.excerpt} · {event.action} · {event.audience} {event.restriction}</p>)}
    {reading?.decisions?.map((decision, i) => <p key={i}>{decision.reason}</p>)}
  </div>
}

/** 只按用户请求核对正式章节，保留当前画布和编辑状态。 */
export function CanvasBasisComparison({ fixed, text, storyboard }: {
  fixed: CanvasFixedSource; text: string; storyboard: boolean
}) {
  const uiText = useUiText()
  const { projectId } = useParams()
  const [latest, setLatest] = useState<ChapterCanvasBasis>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const compare = async () => {
    setLoading(true)
    setLatest(undefined)
    setError('')
    try {
      const { data } = await StudioChaptersService.chapterCanvasBasis({ chapterId: fixed.chapter_id, storyboard })
      setLatest(data ?? undefined)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  const reading = fixed.delivery?.understanding ?? fixed.direct_understanding
  return <>
    <WorkbenchButton size="small" variant="secondary" loading={loading} onClick={compare}>
      {uiText("比较最新依据")}
    </WorkbenchButton>
    {error && <Alert type="error" message={error} />}
    {latest && <section style={{ overflowWrap: 'anywhere' }}>
      <strong>{uiText("章节最新正式内容")}</strong>
      <p>{text === latest.text ? uiText("正文一致") : uiText("正文已变化")}</p>
      {text !== latest.text && <CanvasTextPreview text={latest.text} label={uiText("最新正文")} />}
      <p>{changed(fixed.source_identities, latest.source_identities) ? uiText("故事身份已变化") : uiText("故事身份一致")}</p>
      <p>{changed(fixed.source_classifications, latest.source_classifications) ? uiText("用途分类已变化") : uiText("用途分类一致")}</p>
      {latest.source_classifications.map(row => <p key={row.id}>{row.excerpt} · {row.category} {row.question}</p>)}
      <p>{changed(fixed.source_explanations, latest.source_explanations) ? uiText("原文注解已变化") : uiText("原文注解一致")}</p>
      {latest.source_explanations.map(note => <p key={note.id}>{note.excerpt} {note.text}</p>)}
      <p>{!reading ? uiText("历史未留存理解，无法比较。")
        : changed(reading, latest.understanding) ? uiText("原文理解已变化") : uiText("原文理解一致")}</p>
      <BasisEvidence identities={latest.source_identities} reading={latest.understanding} />
      <p>{uiText("当前画布保持不变。可另建画布，复制卡片或复用素材。")}</p>
      {projectId && <a href={chapterLocation(projectId, fixed.chapter_id)} target="_blank" rel="noreferrer">{uiText("前往章节另建画布")}</a>}
      <hr />
      <strong>{uiText("固定原文依据")}</strong>
    </section>}
  </>
}
