import { ChapterCanvasList } from './ChapterCanvasList'
import { Alert, Button, Dropdown } from 'antd'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ResourceEditorFrame } from '../../../assets/components/ResourceEditorFrame'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { ApiError, StudioChaptersService } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

type Props = {
  projectId: string
  chapter: { id: string; title: string; rawText?: string }
  resumeDirect: boolean
  onEdit: () => void
  onClose: () => void
}

/** 创建身份先于请求保存，响应未知时只能核实同一次创建。 */
export function ChapterCanvasDrawer({ projectId, chapter, resumeDirect, onEdit, onClose }: Props) {
  const uiText = useUiText()
  const navigate = useNavigate()
  const storageKey = 'chapter-canvas-create:' + JSON.stringify([projectId, chapter.id])
  const [pending, setPending] = useState(() => {
    try { return sessionStorage.getItem(storageKey) } catch { return null }
  })
  const [sourceRejected, setSourceRejected] = useState(false)
  const needsSource = sourceRejected || !chapter.rawText?.trim()
  const [direct, setDirect] = useState(resumeDirect)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const frame = useRef<HTMLDivElement>(null)
  const create = async () => {
    if (saving) return
    setDirect(true)
    if (!pending && needsSource) return
    setSaving(true)
    setError('')
    try {
      const requestId = sessionStorage.getItem(storageKey) || crypto.randomUUID()
      sessionStorage.setItem(storageKey, requestId)
      setPending(requestId)
      const { data } = await StudioChaptersService.chapterCanvasCreate({ projectId, chapterId: chapter.id, requestId })
      if (!data) throw new Error(uiText("创建结果未知"))
      sessionStorage.removeItem(storageKey)
      if (frame.current) navigate(`/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapter.id)}/canvases/${data.id}`)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 422) {
        sessionStorage.removeItem(storageKey)
        setPending(null)
        setSourceRejected(true)
      }
      setError(apiErrorMessage(cause))
    } finally { setSaving(false) }
  }
  return <ResourceEditorFrame id="chapter-canvases" open drawer drawerWidth={720}
    title={uiText("画布 · {{title}}", { title: chapter.title })} backLabel={uiText("返回")} onClose={onClose}
    actions={<Dropdown trigger={['click']} disabled={saving || !!pending} menu={{
      items: [{ key: 'direct', label: uiText("直接创建") }], onClick: () => void create(),
    }}><Button type="primary">{uiText("新建画布")}</Button></Dropdown>}>
    <div ref={frame}>
      {error && <Alert type="error" message={error} />}
      {pending ? <Button loading={saving} onClick={() => void create()}>{uiText("核实创建结果")}</Button>
        : direct && <Alert type="info" showIcon message={!needsSource ? uiText("章节原文已保存") : uiText("请先保存章节原文")}
          action={!needsSource ? <Button onClick={() => void create()}>{uiText("直接创建")}</Button>
            : <Button onClick={onEdit}>{uiText("编辑原文")}</Button>} />}
      <ChapterCanvasList projectId={projectId} chapterId={chapter.id} />
    </div>
  </ResourceEditorFrame>
}
