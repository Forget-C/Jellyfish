import { useAppearanceRequest } from './useAppearanceRequest'
import { useRef, useState } from 'react'
import './assetGeneration.css'
import { Alert, Button, Input, Modal, Space } from 'antd'
import {
  FilmService, StudioFilesService, StudioGenerationTasksService, StudioProjectsService,
  type CandidateReference, type ProjectAppearanceCandidateRequest,
} from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { readResourceImages } from '../resourceImages'
import { suggestedPortrait } from './CandidateActor'
import { candidatePrompt, type Direction } from './CandidateDirection'
import { CandidateReferences, referencePrompt } from './CandidateReferences'
import { useCandidateViews, viewNames } from './CandidateViews'

type Mode = 'original' | 'latest' | 'legacy'

class MissingReference extends Error {
  number: number
  constructor(number: number) {
    super()
    this.number = number
  }
}
type Request = ProjectAppearanceCandidateRequest & Direction & { references: CandidateReference[] }

function previewPrompt(body: Request) {
  if (body.edit_source) return body.appearance
  const angle = body.views?.[0] ?? 'UNKNOWN'
  return [candidatePrompt(body.appearance, { ...body, actor_features: body.actor_features.trim(), performance: body.performance.trim() }), ...referencePrompt(body.references),
    ...(angle === 'UNKNOWN' ? [] : ['视角：' + viewNames[angle]])].join('\n')
}

async function readBasis(taskId: string, mode: Mode) {
  const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
  if (mode === 'legacy') {
    const old = data?.metadata?.legacy_portrait
    if (!old?.execution_prompt || data?.status !== 'succeeded') throw new Error()
    // 仅取原文字与有序文件，旧槽位及请求身份不进入新候选。
    return {
      project_id: old.project_id, appearance: old.execution_prompt,
      direction: { actor_features: '', performance: '', style: '', portrait_template: '', suggestion: '' },
      references: old.references.map(({ file_id, ordinal }: { file_id: string | null; ordinal: number }) => {
        if (!file_id) throw new MissingReference(ordinal + 1)
        return { file_id, purpose: 'other' }
      }),
    }
  }
  const basis = data?.metadata?.appearance_candidate
  if (!basis?.direction || !basis.model_id || basis.portrait_changes?.unavailable || data?.status !== 'succeeded') throw new Error()
  return basis
}

/** 先验证原件和原成员。即使要求最新资料，失效原件也不能直接换成新主图。 */
async function prepare(taskId: string, mode: Mode) {
  const basis = await readBasis(taskId, mode)
  const projectId: string | undefined = basis.project_id ?? undefined
  const actorId: string | undefined = basis.actor?.id
  const portraitId: string | undefined = basis.portrait_actor_id
  const edit = basis.edit_source
  const references: CandidateReference[] = basis.references.map((ref: CandidateReference, index: number) => ({
    ...ref, source_image_id: basis.actor?.image_ids[index] ?? undefined,
  }))
  const body: Request = {
    ...basis.direction,
    appearance: basis.appearance, source_actor_id: actorId, source_character_id: basis.source_character_name ? basis.source_character_id : undefined,
    creation_id: portraitId ? undefined : basis.creation_id, edit_source: edit,
    references: edit ? [] : references, views: [edit ? 'UNKNOWN' : basis.view?.angle ?? 'UNKNOWN'],
  }
  if (mode !== 'legacy' && previewPrompt(body) !== basis.execution_prompt) throw new Error()
  const files = new Set(references.map(ref => ref.file_id))
  const latest = mode === 'latest' && !edit
  let name = basis.actor?.name
  if (actorId) {
    const { data } = await StudioEntitiesApi.get('actor', actorId)
    if (!data || (data.project_id ?? null) !== basis.project_id) throw new Error()
    name = data.name
    const photos = await readResourceImages('actor', actorId)
    for (const ref of references) {
      if (!ref.source_image_id) continue
      const member = photos.find(row => row.id === ref.source_image_id && row.file_id === ref.file_id)
      if (!member || edit && edit.view_angle !== member.view_angle) throw new Error()
      if (latest) {
        const [current] = suggestedPortrait(photos.filter((photo): photo is typeof photo & { file_id: string } => !!photo.file_id))
        if (current) {
          files.add(current.file_id)
          ref.file_id = current.file_id
          ref.source_image_id = current.source_image_id
        }
      }
    }
    if (latest && body.actor_features) body.actor_features = data.description ?? ''
  }
  for (const fileId of files) {
    try {
      await StudioFilesService.downloadFileApiApiV1StudioFilesFileIdDownloadGet({ fileId, range: 'bytes=0-0' })
    } catch (cause) {
      const index = references.findIndex(ref => ref.file_id === fileId)
      if (index < 0) throw cause
      throw new MissingReference(index + 1)
    }
  }
  const descriptions: string[] = []
  if (latest) {
    body.suggestion = ''
    if (projectId) {
      const { data } = await StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
      if (!data) throw new Error()
      body.style = [data.visual_style, data.style].filter(Boolean).join(' · ')
    }
    if (body.source_character_id) {
      const { data } = await StudioEntitiesApi.get('character', body.source_character_id)
      if (!data || data.project_id !== projectId) throw new Error()
      if (data.description) descriptions.push(data.description)
      if (data.style) body.style = [data.visual_style, data.style].filter(Boolean).join(' · ')
    }
    // 补图未绑定单个角色，变化内容只供选取，避免把另一角色整段发出。
    for (const role of basis.portrait_changes?.roles ?? []) {
      if (role.description) descriptions.push(role.description)
    }
  }
  return { taskId, mode, body, projectId, portraitId, name, basis, descriptions, references }
}

type Preview = Awaited<ReturnType<typeof prepare>>

/** 历史只提供逐张主动新建。预览、取消和重新取材都不提交任务。 */
export function CandidateRegeneration({ taskId, legacy }: { taskId: string; legacy?: boolean }) {
  const t = useUiText()
  const [preview, setPreview] = useState<Preview>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState('')
  const open = async (mode: Mode) => {
    setError('')
    setLoading(true)
    try { setPreview(await prepare(taskId, mode)) }
    catch (cause) {
      setError(cause instanceof MissingReference
        ? t('参考图 {{number}} 不可用，请回到创建入口重新选择。', { number: cause.number })
        : t('请核对任务权限、原演员和参考图。失效图片请回到创建或补图入口重新选择。'))
    }
    finally { setLoading(false) }
  }
  return <div className="my-3 space-y-2">
    {legacy ? <Button disabled={loading} onClick={() => open('legacy')}>{t('取用原提示词和参考图')}</Button> : <Space wrap>
      <Button disabled={loading} onClick={() => open('original')}>{t('按原参数再生')}</Button>
      <Button disabled={loading} onClick={() => open('latest')}>{t('按最新资料再生')}</Button>
    </Space>}
    {error && <Alert type="warning" message={error} />}
    {preview && <RegenerationPreview preview={preview} onClose={() => setPreview(undefined)}
      onCreated={id => { setCreated(id); setPreview(undefined) }} />}
    {created && <p>{t('已提交新任务')} · {created}</p>}
  </div>
}

function RegenerationPreview({ preview, onClose, onCreated }: {
  preview: Preview
  onClose: () => void
  onCreated: (taskId: string) => void
}) {
  const t = useUiText()
  const { taskId, projectId, portraitId, name, mode, basis, descriptions } = preview
  const [body, setBody] = useState(preview.body)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const { model, valid, warning } = useCandidateViews(body.edit_source ? preview.references.length : body.references.length)
  const changed = mode === 'original' && model && (model.model_id !== basis.model_id || model.model_name !== basis.model_name)
  const editable = mode !== 'original' && !body.edit_source
  const request = useAppearanceRequest()
  const submit = async () => {
    if (lock.current || !model || !valid || changed) return
    lock.current = true
    setBusy(true)
    let submitted = false
    setError('')
    try {
      await prepare(taskId, mode === 'legacy' ? 'legacy' : 'original')
      const requestBody = {
        ...body, appearance: body.appearance.trim(), actor_features: body.actor_features.trim(), performance: body.performance.trim(),
        expected_model_id: model.model_id, expected_model_name: model.model_name,
      }
      const { idempotencyKey, accepted } = request.begin(projectId, portraitId, requestBody)
      submitted = true
      const { data } = portraitId
        ? await StudioGenerationTasksService.submitActorPortrait({ actorId: portraitId, projectId, requestBody, idempotencyKey })
        : projectId ? await StudioGenerationTasksService.submitAppearanceCandidate({ projectId, requestBody, idempotencyKey })
        : await StudioGenerationTasksService.submitLibraryAppearanceCandidate({ requestBody, idempotencyKey })
      if (!data?.task_id) throw new Error(request.missing)
      accepted()
      onCreated(data.task_id)
    } catch (cause) {
      setError(submitted && request.uncertain(cause) ? request.missing : apiErrorMessage(cause) + ' · ' + t('请核对参考用途和数量，失效图片请重新选择。'))
    } finally { lock.current = false; setBusy(false) }
  }
  return <Modal open centered title={t('新任务预览')} zIndex={1500} width={660} className="asset-generation-dialog"
    onCancel={() => { if (!busy) onClose() }} maskClosable={false} closable={!busy} keyboard={!busy}
    footer={<>
      <p>{portraitId ? t('成功图片直接加入指定演员档案，已有主图和视角默认保持不变。') : t('仅生成候选，选图确认后才创建演员。')}</p>
      {(changed || warning || error) && <Alert type="warning" message={changed ? t('图片模型已更改，请重新核对模型和参数') : warning || error} />}
      <Space wrap>
        <Button disabled={busy} onClick={onClose}>{t('取消')}</Button>
        <Button type="primary" loading={busy} disabled={!!changed || !valid || !body.appearance.trim()}
          onClick={submit}>{t('确认生成新任务')}</Button>
      </Space>
    </>}>
    <div className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
      <strong>{mode === 'legacy' ? t('取用原提示词和参考图') : mode === 'original' ? t('按原参数再生') : t('按最新资料再生')} · {t('任务编号')} {taskId}</strong>
      <p>{projectId || t('资产库')} · {portraitId ? t('补入演员档案') + ' · ' + name + ' · ' + portraitId : t('外貌候选')}</p>
      {!portraitId && name && <p>{t('参考演员')} · {name} · {body.source_actor_id}</p>}
      {editable && <>
        <label>{t('外貌要求')}
          <Input.TextArea value={body.appearance} maxLength={8000} disabled={busy}
            onChange={event => setBody({ ...body, appearance: event.target.value })} />
        </label>
        {body.source_actor_id && <label>{t('演员基础特征')}
          <Input.TextArea value={body.actor_features} maxLength={8000} disabled={busy}
            onChange={event => setBody({ ...body, actor_features: event.target.value })} />
        </label>}
        <label>{t('角色表现要求')}
          <Input.TextArea value={body.performance} maxLength={8000} disabled={busy}
            onChange={event => setBody({ ...body, performance: event.target.value })} />
        </label>
        {!!descriptions.length && <Space wrap>
          {t('选取角色设定片段')}
          {descriptions.flatMap(text => text.split(/[。；;！？!?\n]/)).filter(Boolean).map((part, index) =>
            <Button key={index} className="!h-auto whitespace-normal break-all" disabled={busy || part.length > 8000}
              onClick={() => setBody({ ...body, performance: part.trim() })}>{part}</Button>)}
        </Space>}
      </>}
      <CandidateReferences value={body.edit_source ? preview.references : body.references} projectId={projectId} disabled={busy}
        onChange={mode === 'legacy' ? references => setBody({ ...body, references }) : undefined} />
      <p>{model?.model_name} · {t('目标比例')} 1:1 · {t('{{count}} 张', { count: 1 })}</p>
      <p className="whitespace-pre-wrap">{previewPrompt(body)}</p>
    </div>
  </Modal>
}
