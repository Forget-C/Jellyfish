import { candidateChoices, useCandidateEdits } from '../../../directing/useCandidateEdits'
import { Alert, Button, Checkbox, Empty, Image, Modal, Select, Space, Spin, Tag } from 'antd'
import { ObjectUpdateComparison } from '../../../directing/StoryboardObjectCards'
import { useEffect, useState } from 'react'
import { WorkspaceScrollPanel } from '../../../../../components/layout/PageLayout'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService, type CrossSceneAdoption, type CrossSceneItem, type CrossSceneOverview, type DraftRead } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'

type Props = {
  blocked: boolean
  projectId: string; chapterId: string; draft: DraftRead
  back: () => void; onUpdate: (draft: DraftRead) => void
}

/** 在原文次序中比较同名或同图对象。关联和图片改动只在最终核对后提交。 */
export function CrossSceneObjects({ blocked, projectId, chapterId, draft, back, onUpdate }: Props) {
  const uiText = useUiText()
  const confirmImpact = useStoryboardImpact(draft)
  const [review, setReview] = useState<CrossSceneOverview>()
  const [selected, select] = useState<string[]>([])
  const [stories, setStories] = useState<Record<string, string>>({})
  const [assets, setAssets] = useState<Record<string, string | null>>({})
  const [shared, setShared] = useState<string>()
  const [confirmation, confirm] = useState<CrossSceneAdoption>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const candidates = useCandidateEdits(projectId, chapterId, draft, setError)
  const [refresh, retry] = useState(0)
  const draftId = draft.id
  const tasks = JSON.stringify(draft.object_task_statuses)
  const previous = (row: CrossSceneItem) => row.adopted ? undefined :
    draft.contexts?.[row.scene_id]?.objects?.find(obj => obj.id === row.candidate.id)
  useEffect(() => {
    const request = StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
    setError('')
    void request.then(({ data }) => {
      if (data) {
        setReview(data)
        select(data.items.filter(row => !row.read_only && !row.adopted &&
          (row.selected ?? (!row.reason_code && row.story_id))).map(row => row.candidate.id))
      }
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, draftId, draft.revision, tasks, refresh])
  const title = (item: CrossSceneItem) => draft.scenes.find(scene => scene.id === item.scene_id)?.title || ''
  const items = review?.items ?? []
  const name = (item: CrossSceneItem) => title(item) + ' · ' + item.candidate.name
  const id = (item: CrossSceneItem) => item.candidate.id
  const story = (item: CrossSceneItem) => stories[id(item)] ?? item.story_id ?? id(item)
  const asset = (item: CrossSceneItem) => id(item) in assets ? assets[id(item)] : item.asset_id
  const resource = (value?: string | null) => review?.assets.find(row => row.id === value)
  const chosen = items.filter(item => !item.read_only && !previous(item) && selected.includes(id(item)))
  const unresolved = (item: CrossSceneItem) => item.reason_code && (item.reason_code === 'image_changed'
    ? !(id(item) in assets) : !(id(item) in stories))
  const ready = items.filter(item => !item.adopted && !item.read_only && !item.reason_code && item.story_id && !previous(item))
  const allSafe = ready.length === chosen.length && ready.every(item => chosen.includes(item) && item.selected !== false &&
    !stories[id(item)] && !(id(item) in assets))
  const adopted = items.filter(item => item.adopted).length
  const common = chosen.length > 1 && chosen.every(item => item.candidate.kind === chosen[0].candidate.kind)
  const sameScene = new Set(chosen.map(row => row.scene_id)).size < chosen.length
  const duplicate = chosen.find(item => items.some(other => other !== item && other.scene_id === item.scene_id &&
    other.candidate.kind === item.candidate.kind && (other.adopted || chosen.includes(other)) && story(other) === story(item)))
  const options = (item: CrossSceneItem) => review?.assets.filter(row => row.kind === item.candidate.kind && row.main_image_file_id)
    .map(row => ({ value: row.id, label: row.name }))
  const changes = candidateChoices(items, stories, assets, review?.assets ?? [])
  const canStage = !!changes.length && !items.some(row => row.adopted && (id(row) in stories || id(row) in assets))
  const stage = async () => {
    setSaving(true)
    setError('')
    try {
      const { data } = await candidates.save(changes)
      if (data) {
        setStories({})
        setAssets({})
        onUpdate(data)
      }
      return !!data
    } catch (cause) { setError(apiErrorMessage(cause)); return false }
    finally { setSaving(false) }
  }
  useWorkspaceDraft({
    name: uiText("跨场对象"), busy: saving, dirty: !!(Object.keys(stories).length || Object.keys(assets).length),
    discard: () => { setStories({}); setAssets({}) },
    save: canStage && !blocked && !duplicate ? stage : undefined,
  })
  const prepare = (rows: CrossSceneItem[], safe: boolean) => {
    if (!review) return
    confirm({ revision: review.revision, safe_only: safe, decisions: Object.fromEntries(rows.map(item => {
      const reference = safe ? item.asset_id : asset(item)
      return [id(item), { task_id: item.task_id, story_id: safe ? item.story_id! : story(item),
        asset_id: reference, image_file_id: resource(reference)?.main_image_file_id }]
    })) })
  }
  const save = async () => {
    if (!confirmation || saving) return
    setSaving(true)
    try {
      const changed = items.filter(item => {
        const choice = confirmation.decisions[id(item)]
        return choice && (!item.adopted || choice.story_id !== item.story_id ||
          choice.asset_id !== item.asset_id || (choice.image_file_id ?? null) !== item.image_file_id)
      })
      if (!await confirmImpact(changed.map(item => item.scene_id))) return
      const { data } = await StudioChaptersService.adoptCrossSceneObjects({
        projectId, chapterId, draftId, xStoryboardWindow, requestBody: confirmation,
      })
      if (data) {
        setStories({})
        setAssets({})
        select([])
        setShared(undefined)
        onUpdate(data)
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false); confirm(undefined) }
  }
  return <>
    <header className="storyboard-cross-heading">
      <Button autoFocus disabled={saving} onClick={back}>{uiText("本场对象")}</Button>
      <strong>{uiText("跨场对象")}</strong>
      {canStage &&
        <Button disabled={saving || blocked || !!duplicate} onClick={() => void stage()}>{uiText("暂存修改")}</Button>}
      <Button type="primary" disabled={blocked || saving || !!duplicate || chosen.some(unresolved) || !chosen.length}
        onClick={() => prepare(chosen, allSafe)}>
        {uiText("确认采用（{{count}}）", { count: chosen.length })}
      </Button>
    </header>
    <WorkspaceScrollPanel className="storyboard-cross-scene">
    <Space wrap>
      <span role="status">{uiText("已采用 {{used}} · 待核对 {{count}}", { used: adopted, count: items.length - adopted })}</span>
    </Space>
    {error && <Alert type="error" message={error} action={<Button onClick={() => retry(value => value + 1)}>{uiText("刷新")}</Button>} />}
    {!review && !error && <Spin />}
    {review && !items.length && <Empty description={uiText("当前草稿暂无对象，请先提取或添加对象")} />}
    {duplicate && <Alert type="warning" message={uiText("本场的{{name}}已采用该身份", { name: name(duplicate) })}
      action={<Button onClick={() => document.getElementById('identity-' + id(duplicate))?.focus()}>
        {uiText("定位{{name}}", { name: name(duplicate) })}
      </Button>} />}
    {common && <Space wrap>
      <Button disabled={sameScene} onClick={() => setStories({ ...stories, ...Object.fromEntries(chosen.map(item => [id(item), story(chosen[0])])) })}>
        {uiText("关联为同一身份")}
      </Button>
      <Button onClick={() => setStories({ ...stories, ...Object.fromEntries(chosen.map(item => [id(item), id(item)])) })}>
        {uiText("各自新建身份")}
      </Button>
      <Select aria-label={uiText("共享项目参考")} placeholder={uiText("共享项目参考")} value={shared}
        options={options(chosen[0])} onChange={setShared} />
      <Button disabled={!shared} onClick={() => setAssets({ ...assets, ...Object.fromEntries(chosen.map(item => [id(item), shared!])) })}>
        {uiText("应用共享参考")}
      </Button>
    </Space>}
    {[...items].sort((a, b) => Number(!!b.reason_code) - Number(!!a.reason_code) || Number(a.adopted) - Number(b.adopted)).map(item => {
      const value = id(item)
      const old = previous(item)
      const reference = resource(asset(item))
      const related = items.filter(other => story(other) === story(item))
      return <article key={value} aria-label={name(item)}>
        <Checkbox id={'identity-' + value} disabled={item.read_only || !!old} aria-label={uiText("选择{{name}}", { name: name(item) })} checked={chosen.includes(item)}
          onChange={event => {
            const checked = event.target.checked
            if (!item.adopted) candidates.select([item], () => checked)
            select(checked ? [...selected, value] : selected.filter(key => key !== value))
            setShared(undefined)
          }} />
        {reference?.main_image_file_id && !unresolved(item) ? <Image width={54} height={54} alt={reference.name}
          src={buildFileDownloadUrl(reference.main_image_file_id)} /> : <span>{uiText("纯文字")}</span>}
        <div>
        <strong>{name(item)}</strong>
        <Tag color={item.adopted ? 'success' : undefined}>{uiText(item.adopted ? "已采用" : "待采用")}</Tag>
        {unresolved(item) && <Tag color="warning">{uiText(item.reason!)}</Tag>}
        <details>
          <summary>{item.candidate.description || uiText("暂无描述")}</summary>
          {item.candidate.excerpt || uiText("未关联原文")}
        </details>
        {old && <ObjectUpdateComparison previous={old} item={item.candidate} />}
        {related.length > 1 && <p>{uiText("同一身份")} · {related.map(title).join('、')}</p>}
        </div>
        {chosen.includes(item) ? <Space wrap>
          <Select aria-label={uiText("{{name}}的故事身份", { name: name(item) })} placeholder={uiText("请选择故事身份")}
            value={unresolved(item) && item.reason_code !== 'image_changed' ? undefined : story(item)}
            options={[{ label: uiText("独立身份"), value }, ...items.filter(row => (row.adopted || chosen.includes(row)) && row.scene_id !== item.scene_id &&
              row.candidate.kind === item.candidate.kind && story(row) === id(row)).map(row => ({ label: name(row), value: id(row) }))]}
            onChange={next => setStories({ ...stories, [value]: next })} />
          {unresolved(item) && item.reason_code === 'image_changed' && <Button
            onClick={() => setAssets({ ...assets, [value]: null })}>{uiText("仅用文字")}</Button>}
          <Select allowClear aria-label={uiText("{{name}}的本场参考", { name: name(item) })} placeholder={uiText("纯文字")}
            value={asset(item) ?? undefined} options={options(item)}
            onChange={next => setAssets({ ...assets, [value]: next ?? null })} />
        </Space> : <span>
          {items.find(row => id(row) === story(item))?.candidate.name ?? uiText("独立身份")} · {reference?.name ?? uiText("纯文字")}
        </span>}
      </article>
    })}
    <Modal open={!!confirmation} title={uiText("核对受影响的场次")} okText={uiText("确认采用")} cancelText={uiText("取消")}
      confirmLoading={saving} onCancel={() => confirm(undefined)} onOk={() => void save()}>
      <p>{uiText("仅更新下列对象，依据变化的场次及依赖其承接的后场需重新生成。")}</p>
      <div style={{ maxHeight: '48vh', overflowY: 'auto' }}>{items.map(item => {
        const choice = confirmation?.decisions[id(item)]
        if (!choice) return null
        const identity = items.find(row => id(row) === choice.story_id)
        return <p key={id(item)}>{name(item)} · {identity ? name(identity) : uiText("已确认身份")} · {resource(choice.asset_id)?.name ?? uiText("纯文字")}</p>
      })}</div>
    </Modal>
    </WorkspaceScrollPanel>
  </>
}
