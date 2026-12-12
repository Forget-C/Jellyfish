import { EnvironmentOutlined, InboxOutlined, UserOutlined } from '@ant-design/icons'
import { Alert, Button, Image } from 'antd'
import { useEffect, useState } from 'react'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService, type AdoptedObject, type DraftRead, type ObjectOptions } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { objectKinds } from '../../../directing/StoryboardObjectCards'

const icons = { character: UserOutlined, scene: EnvironmentOutlined, prop: InboxOutlined }

type Props = {
  projectId: string
  chapterId: string
  draft: DraftRead
  sceneId: string
  focusId?: string
  disabled: boolean
  edit: (id: string, objectId: string) => void
}

/** 身份相同的对象可以有各自的描述和已确认参考图。 */
export function StoryboardReferences({ projectId, chapterId, draft, sceneId, focusId, disabled, edit }: Props) {
  const uiText = useUiText()
  const context = draft.contexts?.[sceneId]
  const adopted = context?.objects ?? []
  const task = draft.object_task_ids?.[sceneId]
  const statusOfTask = draft.object_task_statuses?.[sceneId]
  const [options, setOptions] = useState<ObjectOptions>()
  const [error, setError] = useState('')
  const pending = task && task !== context?.reviewed_task
  useEffect(() => {
    setError('')
    if (!pending) return
    const request = StudioChaptersService.storyboardObjectOptions({ projectId, chapterId, draftId: draft.id, sceneId })
    void request.then(({ data }) => setOptions(data ?? undefined))
      .catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, draft.id, sceneId, pending, task, statusOfTask])
  const candidates = pending && options?.task_id === task ? (options.candidates ?? [])
    .filter(item => !adopted.some(saved => saved.id === item.id)).map(item => ({
      ...item, image_file_id: options.assets?.find(asset => asset.id === item.suggested_asset_id && asset.kind === item.kind)?.main_image_file_id,
    })) : []
  const objects: AdoptedObject[] = [...adopted, ...candidates]
  const [expanded, setExpanded] = useState(!!focusId)
  const preview = (item: AdoptedObject, saved = true) => {
    const Icon = icons[item.kind]
    const kind = uiText(objectKinds[item.kind])
    return item.image_file_id ? <Image width={40} height={40} style={{ objectFit: 'cover' }}
      alt={uiText(saved ? "{{name}}已选参考图" : "{{name}}的参考图", { name: item.name })} src={buildFileDownloadUrl(item.image_file_id)} />
      : <Icon role="img" aria-label={kind} />
  }
  if (!objects.length && !error) return uiText(pending && !options ? "待采用对象" : "未指定")
  return <section className="storyboard-references" aria-label={uiText("对象参考")}>
    {error && <Alert type="error" message={error} />}
    {(expanded ? objects : objects.slice(0, 3)).map(item => {
      const saved = adopted.includes(item)
      const status = saved ? uiText("已采用") : uiText("待采用")
      const related = draft.scenes.filter(scene => scene.id !== sceneId).flatMap(scene =>
        (draft.contexts?.[scene.id]?.objects ?? []).filter(other => (other.story_id || other.id) === (item.story_id || item.id))
          .map(other => ({ scene, other })))
      return <article key={item.id} aria-label={item.name + ' · ' + status}>
        {preview(item, saved)}
        <details>
          <summary><strong>{item.name}</strong> <small>{uiText(objectKinds[item.kind])}</small> <small>{status}</small></summary>
          <p>{item.description}</p>
          <p>{uiText("原文依据")} · {item.excerpt}</p>
          {!!related.length && <strong>{uiText("同一身份")}</strong>}
          {related.map(({ scene, other }) => <p key={scene.id + other.id}>
            {preview(other)} {scene.title} · {other.description}
          </p>)}
        </details>
        <Button autoFocus={!saved && item.id === focusId} id={'object-' + item.id} type="link" disabled={disabled || (!saved && (statusOfTask === 'queued' || statusOfTask === 'running'))}
          onClick={() => edit(sceneId, item.id)}>{uiText("编辑")}</Button>
      </article>
    })}
    {objects.length > 3 && <Button type="text" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? uiText("收起") : uiText("查看全部")} · {objects.length}
    </Button>}
  </section>
}
