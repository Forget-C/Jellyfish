import { Alert, Button, Space } from 'antd'
import { useEffect, useState } from 'react'
import { LinkedComparison } from '../../../../components/LinkedComparison'
import { TextComparison } from '../../../../components/TextComparison'
import { StudioEntitiesService } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { useUiText } from '../../../../uiText'
import type { Resource } from './ResourceEditorDrawer'

/** 每轮从正式档案重读两端，编辑器里的未保存输入不参与核对。 */
export function ActorLibraryReview({ sourceId, targetId, busy, setBusy }: {
  sourceId: string; targetId: string; busy: boolean; setBusy: (value: boolean) => void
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
    void Promise.all([StudioEntitiesApi.get('actor', sourceId), StudioEntitiesApi.get('actor', targetId)])
      .then(([{ data: source }, { data: target }]) => {
        if (!active) return
        if (source?.id !== sourceId || source.library_copy_id !== targetId || target?.id !== targetId ||
          target.source_id !== sourceId || target.source_kind !== 'actor' || target.origin !== 'project' ||
          !('facial_features' in source) || !('facial_features' in target)) setFailed(true)
        else setPair([source as Resource, target as Resource])
      }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [sourceId, targetId])
  const title = t('五官特征')
  if (!pair) return <TextComparison title={title} beforeLabel="" afterLabel="" state={failed ? 'error' : 'loading'} />
  const [source, target] = pair
  const before = target.facial_features ?? ''
  const after = source.facial_features ?? ''
  const beforeLabel = t('资产库') + ' · ' + target.name
  const afterLabel = t('项目资源') + ' · ' + source.name
  if (!source.can_publish_actor || !target.details_editable) return <Alert message={t('当前无法更新入库副本')} />
  async function submit() {
    setBusy(true)
    try {
      await StudioEntitiesService.updateActorLibraryCopy({ entityId: sourceId, requestBody: {
        request_id: requestId, target_id: targetId, expected_source: after, expected_target: target.facial_features ?? null,
      } })
      setDone(true)
      const { data } = await StudioEntitiesApi.get('actor', targetId)
      setFeedback(data?.facial_features === after ? t('已更新入库副本') : t('更新已提交，请重新核对当前资料'))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  if (failed) return <Alert type="warning" message={done ? t('更新已提交，重读失败') : t('无法确认更新结果，请返回重新核对资料及权限')} />
  if (done) return <Alert type="success" message={feedback || t('正在重读入库副本')} />
  return <div className="resource-editor-fields">
    <p>{t('仅核对已保存的五官特征，名称及其他资料保持不变。')}</p>
    {before === after || !after.trim() ? <>
      <TextComparison {...{ title, beforeLabel, afterLabel }} state={{ before, after }} />
      {before !== after && <p>{t('来源为空，保留库端')}</p>}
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
        submit: t('预览更新'), change: t('资料对照'), keep: t('保留库端'), accept: t('采用项目值') }}
      feedback={feedback} onSubmit={({ decisions }) => {
        if (decisions[0]?.choice === 'after') { setFeedback(''); setPreview(true) }
        else setFeedback(t('没有选中变化'))
      }} />}
  </div>
}
