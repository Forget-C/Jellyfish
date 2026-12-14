import { MoreOutlined } from '@ant-design/icons'
import { StoryboardMenu } from '../../../directing/StoryboardSecondary'
import { Button, Image, Popover } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { type AssetSummary, type CrossSceneItem } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { buildFileDownloadUrl } from '../../../assets/utils'

type Photo = (item: CrossSceneItem) => AssetSummary | undefined
type Heading = (item: CrossSceneItem) => string

export function useReferencePreview(photo: Photo, heading: Heading) {
  const [preview, setPreview] = useState<{ slides: { src: string; alt: string; caption: string }[]; current: number; trigger: HTMLElement }>()
  const openPreview = (members: CrossSceneItem[], item: CrossSceneItem, trigger: HTMLElement) => {
    const slides = members.flatMap(row => {
      const asset = photo(row)
      const src = buildFileDownloadUrl(asset?.main_image_file_id)
      return asset && src ? [{ row, src, alt: asset.name, caption: heading(row) + ' · ' + row.candidate.name + ' · ' + asset.name }] : []
    })
    const current = slides.findIndex(slide => slide.row === item)
    if (current >= 0) setPreview({ slides, current, trigger })
  }
  const gallery = preview && <Image.PreviewGroup
    items={preview.slides.map(slide => ({ src: slide.src, alt: slide.alt, fetchPriority: "auto" }))}
    preview={{
      open: true, current: preview.current,
      onChange: current => setPreview({ ...preview, current }),
      onOpenChange: open => {
        if (!open) {
          setPreview(undefined)
          requestAnimationFrame(() => preview.trigger.focus({ preventScroll: true }))
        }
      },
      actionsRender: actions => <>
        <span className="storyboard-gallery-caption">{preview.slides[preview.current].caption}</span>
        {actions}
      </>,
    }} />
  return { openPreview, gallery }
}

export function StoryboardReferenceSummary({ members, photo, heading, locate, preview, onApply }: {
  onApply?: (asset: AssetSummary) => void
  members: CrossSceneItem[]; photo: Photo; heading: Heading; locate: (item: CrossSceneItem) => void
  preview: ReturnType<typeof useReferencePreview>['openPreview']
}) {
  const uiText = useUiText()
  const bar = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [locations, setLocations] = useState<string>()
  const references = new Map<string, { asset: AssetSummary; rows: CrossSceneItem[] }>()
  for (const item of members) {
    const asset = photo(item)
    if (!asset) continue
    const group = references.get(asset.id)
    if (group) group.rows.push(item)
    else references.set(asset.id, { asset, rows: [item] })
  }
  const count = references.size
  useEffect(() => {
    if (!bar.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(bar.current)
    return () => observer.disconnect()
  }, [count])
  if (!count) return null
  const visible = width >= count * 176 ? count : Math.max(0, Math.floor((width - 56) / 176))
  const entries = [...references.values()].map(({ asset, rows }) => {
    const scenes = new Set(rows.map(row => row.scene_id))
    return <div className="storyboard-summary-item" key={asset.id}>
      <button type="button" title={asset.name} onClick={event => preview(members, rows[0], event.currentTarget)}>
        <img width={32} height={32} src={buildFileDownloadUrl(asset.main_image_file_id!)} alt="" />
        <span>{asset.name}</span>
      </button>
      <Popover trigger="click" open={locations === asset.id}
        onOpenChange={open => setLocations(open ? asset.id : undefined)}
        content={<div className="storyboard-summary-list">
          {rows.map(row => <Button type="text" key={row.candidate.id} onClick={() => {
            setExpanded(false)
            setLocations(undefined)
            locate(row)
          }}>{heading(row)}</Button>)}
        </div>}>
        <Button type="link" size="small">{uiText("{{count}} 场", { count: scenes.size })}</Button>
      </Popover>
      {onApply && <StoryboardMenu menu={{ items: [
        { key: 'apply', label: uiText("应用到其他场次"), onClick: () => {
          setExpanded(false)
          onApply(asset)
        } },
      ] }}>
        <Button type="text" size="small" icon={<MoreOutlined />} aria-label={uiText("{{name}}的更多操作", { name: asset.name })} />
      </StoryboardMenu>}
    </div>
  })
  return <div role="region" ref={bar} aria-label={uiText("本组参考")} className="storyboard-summary">
    {entries.slice(0, visible)}
    {visible < count && <Popover trigger="click" open={expanded} onOpenChange={setExpanded}
      content={<div className="storyboard-summary-list">{entries.slice(visible)}</div>}>
      <Button size="small">+{count - visible}</Button>
    </Popover>}
  </div>
}
