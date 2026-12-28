import { CopyCastPreview } from './CopyCastPreview'
import { ProductionImpact } from '../../../chapter/components/ProductionImpact'
import { Alert, Button, Checkbox, Input, Modal, Radio, Space } from 'antd'
import { useEffect, useState, type ReactNode } from 'react'
import { StudioChaptersService, type ChapterRead, type PlanDiscardPreview, type PlanRead, type PlanSummary } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import { PlanLossDetails, planBusy } from '../../../chapter/components/PlanLossDetails'
import { ChapterCanvasRow } from './ChapterCanvasRow'

export function ShootingPlanList({ chapterId, refresh, open, onDeleted, q, draftCount, children }: {
  onDeleted: () => void
  q: string; draftCount: number; children: ReactNode
  chapterId: string; refresh: number; open: (id: string) => void
}) {
  const t = useUiText()
  const [plans, setPlans] = useState<PlanSummary[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioChaptersService.listShootingPlans({ chapterId })
    void request.then(({ data }) => {
      if (!request.isCancelled) { setPlans(data ?? []); setError('') }
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [chapterId, refresh])
  const matches = plans.filter(plan => plan.name.toLowerCase().includes(q.toLowerCase()))
  if (!error && !matches.length && !draftCount) return null
  return <section className="chapter-canvas-drafts" aria-label={t('尚未交付')}>
    <div className="chapter-canvas-heading"><strong>{t('尚未交付')}</strong>{!error && <span>{matches.length + draftCount}</span>}</div>
    <div className="chapter-canvas-draft-items">
      {error && <Alert type="error" message={error} />}
      {matches.map(plan => <ChapterCanvasRow key={plan.id} id={'plan-' + plan.id} name={plan.name}
        label={plan.name} onClick={() => open(plan.id)}
        actions={<Space direction="vertical" size={0}>
          <CopyPlan key={plan.revision} chapterId={chapterId} plan={plan} open={open} />
          <DiscardPlan chapterId={chapterId} plan={plan} onDeleted={onDeleted} />
        </Space>}
        detail={<><time dateTime={plan.updated_at}>{new Date(plan.updated_at).toLocaleString()}</time>
          <span className="chapter-canvas-progress">
          {t('共 {{count}} 场 · 已完成分镜 {{done}} 场', { count: plan.scene_count, done: plan.storyboard_scene_count ?? '—' })} · {plan.current_script ? t('当前剧本') : t('较早剧本')} · {t('已交付 0 场')} · {plan.id.slice(0, 8)}
        </span></>} />)}
      {children}
    </div>
  </section>
}

const categories = {
  requirements: '创作要求',
  statement: '导演阐述',
  designs: '专业设计',
  objects: '制作对象及适用形象',
} as const

function CopyPlan({ chapterId, plan, open }: {
  chapterId: string; plan: PlanSummary; open: (id: string) => void
}) {
  const t = useUiText()
  const [source, setSource] = useState<PlanRead>()
  const [target, setTarget] = useState('')
  const [name, setName] = useState('')
  const [chapter, setChapter] = useState<ChapterRead>()
  const [script, setScript] = useState<'original' | 'current'>()
  const current = script === 'current' ? chapter : undefined
  const scenes = current?.structured_script?.scenes ?? source?.structured_script.scenes ?? []
  const order = source?.shooting_order.filter(id => scenes.some(scene => scene.id === id)) ?? []
  const [selected, setSelected] = useState<string[]>([])
  const [objectIds, setObjectIds] = useState<string[]>([])
  const [checked, setChecked] = useState<{ signature: string; plan: PlanRead }>()
  const objects = source?.production_objects?.filter(obj => obj.uses.some(use => source.shooting_order.includes(use.scene_id))) ?? []
  const includeObjects = selected.includes('objects')
  const shots = (source?.shots ?? []).filter(row => selected.includes(row.id))
  const choice = shots.length ? {
    shot_ids: shots.map(row => row.id),
    still_shot_ids: shots.filter(row => selected.includes('still-' + row.id)).map(row => row.id),
    approach_ids: shots.filter(row => selected.includes('video-' + row.id)).flatMap(row => [
      row.id, ...(source?.alternatives ?? []).map(alt => alt.positions[0])
        .filter(pos => pos.shot_id === row.id && selected.includes(pos.approach_id)).map(pos => pos.approach_id),
    ]),
  } : {}
  const signature = JSON.stringify([target, script, selected, objectIds, name])
  const verified = checked?.signature === signature ? checked.plan : undefined
  const preview = (shots.length > 0 || includeObjects) && !verified
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const scope = { chapterId, planId: plan.id }
  const start = async () => {
    setError('')
    setBusy(true)
    setTarget(crypto.randomUUID())
    setSelected([])
    setObjectIds([])
    setChecked(undefined)
    setScript(undefined)
    setChapter(undefined)
    setSource(undefined)
    try {
      const { data } = await StudioChaptersService.getShootingPlan(scope)
      if (!data || data.revision !== plan.revision) throw new Error(t('来源方案已更新，请刷新列表'))
      if (!plan.current_script) {
        const result = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
        setChapter(result.data ?? undefined)
      }
      setSource(data)
      setName(t('{{name}} 副本', { name: data.name.slice(0, 122) }))
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (!source || busy) return
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.copyShootingPlan({ ...scope, preview: preview || undefined, requestBody: {
        ...choice,
        chapter_version: current?.basis_version,
        target_id: target, revision: source.revision, basis_version: source.basis_version, name: name.trim(),
        requirements: selected.includes('requirements'), statement: selected.includes('statement'),
        designs: selected.includes('designs'), objects: includeObjects, object_ids: includeObjects ? objectIds : undefined,
      } })
      if (preview) { if (data) setChecked({ signature, plan: data }); return }
      setTarget('')
      open(target)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const cancel = () => { if (!busy) { setTarget(''); setSource(undefined) } }
  return <span onKeyDown={event => {
    if (target && event.key === 'Escape') { event.stopPropagation(); cancel() }
  }}>
    <Button type="text" aria-label={t('复制方案') + ' ' + plan.name} onClick={start}>{t('复制方案')}</Button>
    <Modal open={!!target} centered styles={{ body: { maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto' } }}
      title={t('复制拍摄方案')} okText={preview ? (shots.length ? t('核对镜头和素材') : t('核对造型与引用')) : t('创建副本')} cancelText={t('取消')}
      confirmLoading={busy} onOk={submit} onCancel={cancel}
      okButtonProps={{ disabled: !source || !script || !name.trim() || (includeObjects && !objectIds.length) }}>
      {error && <Alert type="error" message={error} />}
      {source && <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <strong>{plan.name} · {plan.current_script ? t('当前剧本') : t('较早剧本')}</strong>
        <Radio.Group value={script} onChange={event => setScript(event.target.value)}>
          <Space direction="vertical">
            <Radio value="original">{t('沿用原方案剧本和拍摄范围')}</Radio>
            {chapter && <Radio value="current" disabled={chapter.structured_script?.identity_basis?.status !== 'confirmed'}>
              {t('改用当前正式剧本另建')}
            </Radio>}
          </Space>
        </Radio.Group>
        {chapter && chapter.structured_script?.identity_basis?.status !== 'confirmed' && <span>{t('请先采用正式剧本并确认身份')}</span>}
        {current && <span>{t('仅保留能对应的场次与成果，新增场次需另选。原方案仍用旧稿。')}</span>}
        <details>
          <summary>{t('拍摄范围')} · {t('共 {{count}} 场', { count: order.length })} · {(current ?? source).basis_version.slice(0, 8)}</summary>
          <ol style={{ maxHeight: 128, overflowY: 'auto' }}>
            {order.map(id => {
              const index = scenes.findIndex(scene => scene.id === id)
              const scene = scenes[index]
              return <li key={id}>{t('第 {{number}} 场', { number: index + 1 })} {scene.heading || scene.title}</li>
            })}
          </ol>
        </details>
        <label>{t('副本名称')}<Input maxLength={128} value={name} onChange={event => setName(event.target.value)} /></label>
        <Checkbox.Group value={selected} onChange={setSelected}>
          <Space direction="vertical">{Object.entries(categories).map(([key, label]) =>
            <Checkbox key={key} value={key}>{t(label)}</Checkbox>)}</Space>
          {!!source.shots?.length && <Space direction="vertical" style={{ maxHeight: 240, overflowY: 'auto' }}>
            <strong>{t('正式分镜与制作规划')}</strong>
            {source.shots.map((shot, index) => {
              const id = shot.id
              const included = selected.includes(id)
              const videos = source.video_positions?.filter(row => row.shot_id === id) ?? []
              const stills = source.still_positions?.filter(row => row.shot_id === id) ?? []
              const items = scenes.flatMap(scene => scene.items.filter(item => shot.item_ids.includes(item.id)))
              return <Space key={id} direction="vertical" size={2}>
                <Checkbox value={id} aria-label={t('复用第 {{number}} 镜', { number: index + 1 })}>
                  {index + 1} · {shot.intent} · {shot.technique}
                </Checkbox>
                {included && <>
                  <span>{items.map(item => item.text).join(' / ') || t('请核对目标剧本条目')}</span>
                  {!!stills.length && <Checkbox value={'still-' + id}>{t('图片及外部位置')} · {stills.length}</Checkbox>}
                  {!!videos.length && <Checkbox value={'video-' + id}>{t('主拍法视频')} · {videos.length}</Checkbox>}
                  {selected.includes('video-' + id) && source.alternatives?.map(({ positions }) =>
                    positions[0].shot_id === id && <Checkbox key={positions[0].approach_id} value={positions[0].approach_id}>
                      {t('备选拍法')} · {positions.map(row => row.position.intent).join(' / ')}
                    </Checkbox>)}
                </>}
              </Space>
            })}
          </Space>}
        </Checkbox.Group>
        {includeObjects && <>
          <Checkbox checked={objectIds.length === objects.length} indeterminate={!!objectIds.length && objectIds.length < objects.length}
            onChange={event => setObjectIds(event.target.checked ? objects.map(obj => obj.id) : [])}>{t('全部制作对象')}</Checkbox>
          <Checkbox.Group value={objectIds} onChange={setObjectIds} style={{ maxHeight: 144, overflowY: 'auto', overflowWrap: 'anywhere' }}>
            {objects.map(obj => <Checkbox key={obj.id} value={obj.id} aria-label={obj.name}>{obj.name} · {obj.id.split(':').pop()?.slice(0, 8)}</Checkbox>)}
          </Checkbox.Group>
          {verified && <CopyCastPreview plan={verified} ids={objectIds} />}
        </>}
        {!!shots.length && <span>{t('不带入提示词正文、候选和授权。')}</span>}
        {!!shots.length && !preview && <Alert type="success" message={t('剧本条目和已选素材核对通过')} />}
        <span>{t('只复制范围内已采用的内容。副本可独立修改，不带入任务和画布记录，不发起生成。')}</span>
      </Space>}
    </Modal>
  </span>
}

function DiscardPlan({ chapterId, plan, onDeleted }: {
  chapterId: string; plan: PlanSummary; onDeleted: () => void
}) {
  const t = useUiText()
  const [preview, setPreview] = useState<(PlanDiscardPreview & { detail: PlanRead })>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const scope = { chapterId, planId: plan.id }
  const start = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const [{ data }, { data: detail }] = await Promise.all([
        StudioChaptersService.previewPlanDiscard(scope), StudioChaptersService.getShootingPlan(scope),
      ])
      if (!data || !detail || detail.revision !== data.plan.revision) throw new Error(t('方案或引用已变化，请重新预览'))
      setPreview({ ...data, detail })
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (!preview || busy || error || planBusy(preview.plan)) return
    setBusy(true)
    try {
      await StudioChaptersService.discardShootingPlan({ ...scope, token: preview.token })
      setPreview(undefined)
      onDeleted()
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const cancel = () => { if (!busy) { setPreview(undefined); setError('') } }
  // 入场动画期间焦点可能仍在触发按钮上，Escape 只关闭预览。
  return <span onKeyDown={event => {
    if ((preview || error) && event.key === 'Escape') { event.stopPropagation(); cancel() }
  }}>
    <Button danger type="text" loading={busy && !preview} aria-label={t('放弃方案') + ' ' + plan.name}
      onClick={start}>{t('放弃方案')}</Button>
    <Modal styles={{ body: { maxHeight: '55dvh', overflowY: 'auto' } }} title={t('放弃拍摄方案')} open={!!preview || !!error} cancelText={t('取消')}
      okText={t('确认放弃方案')} confirmLoading={busy} onOk={submit}
      okButtonProps={{ danger: true, disabled: !!error || !preview || planBusy(preview.plan) }}
      onCancel={cancel}>
      {preview && <>
        {preview.detail.shots?.length ? <ProductionImpact plan={preview.detail} stages={preview.detail.shots}
          exit={t('仅放弃这套方案，无法撤销。副本和独立画布不受影响。')} />
          : <p>{t('仅放弃这套方案，无法撤销。副本和独立画布不受影响。')}</p>}
        <PlanLossDetails plan={preview.plan} />
      </>}
      {error && <Alert type="error" message={error} />}
    </Modal>
  </span>
}
