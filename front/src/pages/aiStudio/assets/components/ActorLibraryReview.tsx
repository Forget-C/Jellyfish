import { Alert, Button, Space } from 'antd'
import { useEffect, useState } from 'react'
import { LinkedComparison } from '../../../../components/LinkedComparison'
import { TextComparison } from '../../../../components/TextComparison'
import { StudioEntitiesService } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { useUiText } from '../../../../uiText'
import type { Resource } from './ResourceEditorDrawer'

/** 每轮从正式档案重读两端，编辑器里的未保存输入不参与核对。 */
export function ActorLibraryReview({ projectActorId, libraryId, reverse, onProjectUpdated, busy, setBusy }: {
  projectActorId: string; libraryId: string; reverse: boolean; onProjectUpdated: (latest: Resource) => void
  busy: boolean; setBusy: (value: boolean) => void
}) {
  const t = useUiText()
  const [pair, setPair] = useState<[Resource, Resource]>()
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [done, setDone] = useState(false)
  const [requestId] = useState(() => crypto.randomUUID())
  useEffect(() => {
    let active = true
    void Promise.all([StudioEntitiesApi.get('actor', projectActorId), StudioEntitiesApi.get('actor', libraryId)])
      .then(([{ data: project }, { data: library }]) => {
        if (!active) return
        const published = project?.library_copy_id === libraryId && library?.source_id === projectActorId &&
          library.source_kind === 'actor' && library.origin === 'project'
        const imported = project?.source_id === libraryId && project.source_kind === 'actor' && project.origin === 'library'
        if (project?.id !== projectActorId || !project.project_id || library?.id !== libraryId || library.project_id ||
          !(published || imported) || !('facial_features' in project) || !('facial_features' in library)) setFailed(true)
        else setPair([project as Resource, library as Resource])
      }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [projectActorId, libraryId])
  const title = t('五官特征')
  if (!pair) return <TextComparison title={title} beforeLabel="" afterLabel="" state={failed ? 'error' : 'loading'} />
  const [project, library] = pair
  const [source, target] = reverse ? [library, project] : pair
  const sourceId = source.id
  const targetId = target.id
  const before = target.facial_features ?? ''
  const after = source.facial_features ?? ''
  const beforeLabel = (reverse ? t('项目资源') : t('资产库')) + ' · ' + target.name
  const afterLabel = (reverse ? t('资产库') : t('项目资源')) + ' · ' + source.name
  const success = reverse ? t('已更新项目演员') : project.library_copy_id === libraryId ? t('已更新入库副本') : t('已更新导入来源')
  if (!(reverse ? project.can_update_actor : project.can_publish_actor) ||
    pair.some(actor => actor.origin !== 'created' && !actor.details_editable)) return <Alert message={t('当前无法更新演员资料')} />
  async function submit() {
    setBusy(true)
    try {
      await StudioEntitiesService.updateActorLibraryCopy({ entityId: sourceId, requestBody: {
        request_id: requestId, target_id: targetId, expected_source: after, expected_target: target.facial_features ?? null,
      } })
      setDone(true)
      const { data } = await StudioEntitiesApi.get('actor', targetId)
      if (reverse && data?.id === projectActorId) onProjectUpdated(data as Resource)
      setFeedback(data?.facial_features === after ? success : t('更新已提交，请重新核对当前资料'))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  if (failed) return <Alert type="warning" message={done ? t('更新已提交，重读失败') : t('无法确认更新结果，请返回重新核对资料及权限')} />
  if (done) return <Alert type="success" message={feedback || t('正在重读目标演员')} />
  return <div className="resource-editor-fields">
    <p>{afterLabel} → {beforeLabel}</p>
    <p>{project.library_copy_id === libraryId
      ? t('此库演员由项目演员入库。本次只更新箭头指向的演员。')
      : t('项目演员由此库演员导入。本次只更新箭头指向的演员。')}</p>
    <p>{t('仅核对已保存的五官特征，名称及其他资料保持不变。')}</p>
    {before === after || !after.trim() ? <>
      <TextComparison {...{ title, beforeLabel, afterLabel }} state={{ before, after }} />
      {before !== after && <p>{t('来源为空，保留目标值')}</p>}
    </> : preview ? <>
      <TextComparison title={t('确认五官特征')} beforeLabel={beforeLabel} afterLabel={t('更新后') + ' · ' + target.name}
        state={{ before, after }} />
      <Space wrap>
        <Button disabled={busy} onClick={() => setPreview(false)}>{t('取消预览')}</Button>
        <Button type="primary" loading={busy} onClick={() => void submit()}>{t('确认更新')}</Button>
      </Space>
    </> : <LinkedComparison
      groups={[{ id: 'facial_features', items: [{ id: 'facial_features', subject: title, before, after }],
        allowed: ['before', 'after'], initial: 'before' }]}
      labels={{ before: beforeLabel, after: afterLabel, custom: t('手改'), filter: t('筛选字段'), pending: t('待核对'),
        submit: t('预览更新'), change: t('资料对照'), keep: reverse ? t('保留项目值') : t('保留库端'), accept: reverse ? t('采用库端值') : t('采用项目值') }}
      feedback={feedback} onSubmit={({ decisions }) => {
        if (decisions[0]?.choice === 'after') { setFeedback(''); setPreview(true) }
        else setFeedback(t('没有选中变化'))
      }} />}
  </div>
}
