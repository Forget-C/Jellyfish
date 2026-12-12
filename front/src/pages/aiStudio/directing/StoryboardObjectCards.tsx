import { Alert, Button, Card, Checkbox, Empty, Grid, Image, Select, Space, Tag } from 'antd'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CardListPagination } from '../../../components/layout/CardListPagination'
import { StudioEntitiesService, type AssetSummary, type CrossSceneItem, type SceneObjectCandidate } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { ResourceCreateButton } from '../assets/components/ResourceCreateButton'
import { ResourceEditorDrawer } from '../assets/components/ResourceEditorDrawer'
import { buildFileDownloadUrl } from '../assets/utils'
import { ObjectAssociationEditor } from './ObjectAssociationEditor'

type Candidate = SceneObjectCandidate
type Props = {
  projectId: string
  focusId?: string
  browseKey: string
  review?: CrossSceneItem[]
  candidates: Candidate[]
  assets: AssetSummary[]
  earlier: { kind: string; label: string; value: string }[]
  storyIds: Record<string, string>
  choices: Record<string, string | null>
  onChoices: (value: Props['choices'], edit?: boolean) => void
  onStoryIds: (value: Props['storyIds']) => void
  reloadAssets: () => Promise<AssetSummary[]>
}

export const objectKinds = { character: '人物', scene: '场所', prop: '道具' }
const filters = {
  kind: { all: '全部类型', ...objectKinds },
  association: { all: '全部关联', linked: '已关联', unlinked: '未关联' },
  image: { all: '全部图片状态', ready: '有参考图', missing: '无参考图', expired: '参考不可用' },
}
export const defaultObjectFilters = { kind: 'all', association: 'all', image: 'all', page: 1 }
export const pageSize = 6

export function readFilters(key: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    return Object.keys(filters).every(name => saved[name] in filters[name as keyof typeof filters])
      && Number.isInteger(saved.page) && saved.page >= 1 ? saved as typeof defaultObjectFilters : defaultObjectFilters
  } catch { return defaultObjectFilters }
}

export function objectPage<T extends { item: SceneObjectCandidate; image: string; association: string }>(view: typeof defaultObjectFilters, items: T[]) {
  const rows = items.filter(row => (view.kind === 'all' || view.kind === row.item.kind) &&
    (view.association === 'all' || view.association === row.association) && (view.image === 'all' || view.image === row.image))
  const page = Math.min(view.page, Math.max(1, Math.ceil(rows.length / pageSize)))
  const visible = rows.slice((page - 1) * pageSize, page * pageSize)
  return { rows, page, visible }
}

export function ObjectFilters({ view, setView, count, showCount }: {
  view: typeof defaultObjectFilters
  setView: (view: typeof defaultObjectFilters) => void
  count: number
  showCount?: boolean
}) {
  const uiText = useUiText()
  return <>
    <Space wrap>
      {(Object.keys(filters) as (keyof typeof filters)[]).map(key =>
        <Select key={key} aria-label={uiText(filters[key].all)} value={view[key]}
          options={Object.entries(filters[key]).map(([value, label]) => ({ value, label: uiText(label) }))}
          onChange={value => setView({ ...view, [key]: value, page: 1 })} />)}
      {showCount && <span role="status">{uiText("{{count}} 个对象", { count })}</span>}
    </Space>
    {!count && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={uiText("没有匹配的对象")}>
      <Button onClick={() => setView(defaultObjectFilters)}>{uiText("清除筛选")}</Button>
    </Empty>}
  </>
}

/** 资源先独立入库，卡片只暂存选择。本场依据由上层的「确认采用」统一提交。 */
export function StoryboardObjectCards({ focusId, projectId, candidates, review, assets, earlier, storyIds, choices, onChoices,
  onStoryIds, browseKey, reloadAssets }: Props) {
  const uiText = useUiText()
  const compact = !Grid.useBreakpoint().md
  const [view, setView] = useState(() => {
    const index = candidates.findIndex(item => item.id === focusId)
    return index < 0 ? readFilters(browseKey) : { ...defaultObjectFilters, page: Math.floor(index / pageSize) + 1 }
  })
  const [picker, setPicker] = useState<{ item: Candidate; same: boolean }>()
  const [editor, setEditor] = useState<{ item: Candidate; assetId?: string }>()
  const seed = useMemo(() => editor && { name: editor.item.name, description: editor.item.description }, [editor])
  const trigger = useRef<HTMLElement>()
  const [same, setSame] = useState<string[]>([])
  useEffect(() => {
    try { localStorage.setItem(browseKey, JSON.stringify(view)) } catch { /* 禁用存储不影响选择。 */ }
  }, [view, browseKey])
  const pending = review?.filter(row => row.reason && !storyIds[row.candidate.id]) ?? []
  const ready = review?.filter(row => !pending.includes(row)) ?? []
  const defaultAsset = (row?: CrossSceneItem) => row?.reason === '参考图已变化' ? null : row?.asset_id ?? null
  const selectedCount = Object.keys(choices).length
  const [locating, locate] = useState('')
  useEffect(() => {
    if (locating) document.getElementById('review-' + locating)?.focus()
  }, [locating, view])
  const items = candidates.map(item => {
    const id = choices[item.id]
    const asset = assets.find(row => row.kind === item.kind && row.id === id)
    const image = asset?.main_image_file_id ? 'ready' : id && !asset ? 'expired' : 'missing'
    return { item, asset, image, association: id ? 'linked' : 'unlinked' }
  })
  const { rows, page, visible } = objectPage(view, items)
  const lookup = JSON.stringify(visible.map(({ item }) => [item.id, item.kind, item.name]))
  useEffect(() => {
    let active = true
    const names: [string, Candidate['kind'], string][] = JSON.parse(lookup)
    void Promise.all(names.map(async ([id, kind, name]) => {
      const result = await StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
        entityType: kind === 'character' ? 'actor' : kind, exactName: name, pageSize: 1,
      }).catch(() => null)
      return result?.data?.pagination.total ? id : ''
    })).then(found => { if (active) setSame(found) })
    return () => { active = false }
  }, [lookup])
  const close = () => {
    setPicker(undefined)
    setEditor(undefined)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  const choose = (item: Candidate, assetId: string | null) => onChoices({ ...choices, [item.id]: assetId }, true)
  const attach = async (item: Candidate, assetId: string) => {
    const fresh = await reloadAssets()
    if (!fresh.some(asset => asset.id === assetId && asset.kind === item.kind)) return false
    choose(item, assetId)
    return true
  }
  return <section className="storyboard-object-cards" aria-label={uiText("本场对象")}>
    {!!review?.length && <Space wrap>
      <Checkbox checked={!!ready.length && selectedCount === ready.length} disabled={!ready.length}
        indeterminate={!!selectedCount && selectedCount < ready.length}
        onChange={event => onChoices(event.target.checked ? Object.fromEntries(ready.map(row => {
          const id = row.candidate.id
          return [id, id in choices ? choices[id] : defaultAsset(row)]
        })) : {})}>{uiText("全选可采用对象")}</Checkbox>
      <span role="status">{uiText("可采用 {{ready}} · 已选 {{selected}} · 待核对 {{pending}}", {
        ready: ready.length, selected: selectedCount, pending: pending.length,
      })}</span>
      {!!pending.length && <Button onClick={() => {
        const index = pending.findIndex(row => row.candidate.id === locating)
        const id = pending[(index + 1) % pending.length].candidate.id
        setView({ ...defaultObjectFilters, page: Math.floor(candidates.findIndex(item => item.id === id) / pageSize) + 1 })
        locate(id)
      }}>{uiText("定位待核对对象")}</Button>}
    </Space>}
    <ObjectFilters view={view} setView={setView} count={rows.length} showCount />
    {visible.map(({ item, asset, image }) => {
      const selected = item.id in choices
      const conflict = pending.find(row => row.candidate.id === item.id)
      const resolveLabel = uiText(conflict?.reason === '参考图已变化' ? "仅用文字" : conflict?.story_id ? "沿用身份" : "独立身份")
      const related = assets.filter(row => row.kind === item.kind)
      const hasSame = same.includes(item.id) || related.some(row => row.name === item.name)
      const open = (same: boolean) => {
        trigger.current = document.activeElement as HTMLElement
        setPicker({ item, same })
      }
      return <Card size="small" key={item.id}>
        <div className="storyboard-object-summary">
          {asset?.main_image_file_id && <Image width={84} height={84} style={{ objectFit: 'contain' }}
            alt={uiText("{{name}}已选参考图", { name: item.name })} src={buildFileDownloadUrl(asset.main_image_file_id)} />}
          <div>
            <Checkbox disabled={!!conflict} autoFocus={item.id === focusId} checked={selected} onChange={event => {
              const next = { ...choices }
              if (event.target.checked) {
                const row = ready.find(row => row.candidate.id === item.id)
                next[item.id] = defaultAsset(row)
              } else delete next[item.id]
              onChoices(next)
            }}>{item.name}</Checkbox>
            <Tag>{uiText(objectKinds[item.kind])}</Tag>
            <p>{item.description || uiText("未填写描述")}</p>
            <small>{uiText("原文依据")} · {item.excerpt}</small>
          </div>
        </div>
        {conflict && <Alert type="warning" message={uiText(conflict.reason!)} action={
          <Button id={'review-' + item.id} aria-label={item.name + resolveLabel}
            onClick={() => onStoryIds({ ...storyIds, [item.id]: conflict.story_id || item.id })}>{resolveLabel}</Button>
        } />}
        {image === 'expired' && <Alert type="warning" message={uiText("项目参考不可用，请改选或清除关联")} />}
        <Space wrap>
          {earlier.some(option => option.kind === item.kind) &&
            <Select allowClear disabled={!selected && !conflict} aria-label={uiText("{{name}}的故事身份", { name: item.name })}
              placeholder={uiText("沿用已确认的故事身份")} value={storyIds[item.id] === item.id ? undefined : storyIds[item.id] || undefined}
              options={earlier.filter(option => option.kind === item.kind)}
              onChange={value => onStoryIds({ ...storyIds, [item.id]: value ?? item.id })} />}
          <Select allowClear disabled={!selected} aria-label={uiText("{{name}}的项目参考", { name: item.name })}
            value={choices[item.id] || undefined} placeholder={uiText("不关联项目图片")}
            options={related.map(row => ({ label: row.name, value: row.id }))}
            onChange={value => choose(item, value ?? null)} />
          {hasSame && !asset && <Button disabled={!selected} onClick={() => open(true)}>{uiText("选用同名")}</Button>}
          <Button disabled={!selected} onClick={() => open(false)}>{asset ? uiText("重新选用") : uiText("选用资源")}</Button>
          <ResourceCreateButton kind={item.kind} projectId={projectId} projectUpload initialName={item.name}
            onCreate={() => setEditor({ item })} onCreated={id => attach(item, id)}>
            <Button disabled={!selected}>{uiText("新建资源")}</Button>
          </ResourceCreateButton>
          {asset && !asset.main_image_file_id && <Button onClick={() => setEditor({ item, assetId: asset.id })}>
            {uiText("准备图片")}
          </Button>}
        </Space>
      </Card>
    })}
    <CardListPagination label={uiText("本场对象分页")} compact={compact} disabled={false}
      page={page} pageSize={pageSize} total={rows.length} onChange={page => setView({ ...view, page })} />
    {picker && <ObjectAssociationEditor open projectId={projectId} kind={picker.item.kind}
      objectName={picker.item.name} sameName={picker.same} assetId={choices[picker.item.id]} disabled={false}
      onSave={id => attach(picker.item, id)} onClose={close} />}
    {editor && <ResourceEditorDrawer open kind={editor.item.kind} assetId={editor.assetId} projectId={projectId} seed={seed}
      onSaved={async resource => { await attach(editor.item, resource.id) }}
      onClose={() => { close(); void reloadAssets() }} />}
  </section>
}
