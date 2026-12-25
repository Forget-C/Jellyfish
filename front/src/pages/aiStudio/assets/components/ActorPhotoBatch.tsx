import { Button, Checkbox, Dropdown, Space } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { StudioEntitiesService, type ActorPhotoRemoval } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { uiText, useUiText } from '../../../../uiText'
import type { ResourcePicture as Picture } from '../resourceImages'
import { buildFileDownloadUrl } from '../utils'
import { matchesPhoto, RemovalImpact } from './ActorPhotoRemovalDialog'
import { ResourceImage } from './ResourceImage'

export function sourceImpact(photo: Picture, images: Picture[], moving: Picture[]) {
  if (!photo.is_view_default) return uiText('原视角默认选择不变')
  return images.some(row => row.view_angle === photo.view_angle && !moving.some(item => item.id === row.id))
    ? uiText('原视角将补选可用默认图') : uiText('原视角将无默认图')
}

export function targetImpact(angle: string, images: Picture[]) {
  const current = images.find(row => row.view_angle === angle && row.is_view_default)
  return current ? uiText('保留默认图 #{{id}}', { id: current.id }) : uiText('新增默认图')
}

type Item = { photo: Picture; skipped?: boolean; scope?: ActorPhotoRemoval; message?: string }

/** 勾选只保留在当前相册，确认时沿用单张操作的原值校验与移除保护。 */
export function ActorPhotoBatch({ entityId, images, views, angleLabel, disabled, busy, setBusy, onCorrectAngle, onRemoved, onExit }: {
  entityId: string; images: Picture[]; views: readonly (readonly [string, string])[]
  angleLabel: (angle: string) => string; disabled: boolean; busy: boolean; setBusy: (value: boolean) => void
  onCorrectAngle: (photo: Picture, angle: string, targetDefault?: number) => Promise<boolean>
  onRemoved?: () => void; onExit: () => void
}) {
  const t = useUiText()
  const [selection, setSelection] = useState<Picture[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [angle, setAngle] = useState<string>()
  const [done, setDone] = useState(false)
  const [index, setIndex] = useState<number>()
  const [expanded, setExpanded] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const stepButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (index !== undefined) title.current?.focus() }, [index])
  const review = async (target?: string) => {
    setAngle(target)
    setBusy(true)
    const checked: Item[] = []
    for (const photo of selection) {
      if (target) {
        checked.push({ photo, message: photo.view_angle === target ? t('视角相同，跳过') : undefined })
        continue
      }
      try {
        const { data } = await StudioEntitiesService.inspectActorPhotoRemoval({ entityId, imageId: photo.id })
        if (matchesPhoto(data, photo)) checked.push({ photo, scope: data })
        else checked.push({ photo, message: t('档案照已变化，请重新打开') })
      } catch (error) {
        checked.push({ photo, message: apiErrorMessage(error) })
      }
    }
    setExpanded(false)
    setItems(checked)
    setBusy(false)
  }
  const allowed = (item: Item) => !item.message && !item.scope?.blockers.length
  const active = items.filter(item => allowed(item) && !item.skipped)
  const moving = active.map(item => item.photo)
  const affectedDefaults = active.filter(({ photo, scope }) => angle ? photo.is_view_default : scope?.view_default).length
  const confirm = async () => {
    setBusy(true)
    // 先校正非默认图，空视角首次成功后用该成员作为后续请求的预期默认图。
    let targetDefault = images.find(photo => photo.view_angle === angle && photo.is_view_default)?.id
    const results: Item[] = []
    for (const item of angle ? [...items].sort((a, b) => Number(!!a.photo.is_view_default) - Number(!!b.photo.is_view_default)) : items) {
      const { photo, scope } = item
      if (item.skipped) continue
      if (!allowed(item)) { results.push(item); continue }
      try {
        if (angle) {
          const saved = await onCorrectAngle(photo, angle, targetDefault)
          if (saved) targetDefault ??= photo.id
          results.push({ photo, message: saved ? t('已校正') : t('视角校正未能确认，请核对原图和视角默认图') })
        } else if (scope) {
          await StudioEntitiesService.deleteEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesImageIdDelete({
            entityType: 'actor', entityId, imageId: photo.id, review: scope.review,
          })
          results.push({ photo, message: t('已移除') })
        }
      } catch (error) {
        results.push({ photo, message: apiErrorMessage(error) })
      }
    }
    setItems(results)
    setDone(true)
    setBusy(false)
    if (!angle) onRemoved?.()
  }
  const detail = ({ photo, scope, message, skipped }: Item) => <div key={photo.id}>
    <p>#{photo.id} · {message ?? angleLabel(photo.view_angle ?? 'FRONT')}{skipped && ' · ' + t('跳过')}</p>
    {angle && !message && !skipped && <p>{sourceImpact(photo, images, moving)} · {targetImpact(angle, images)}
      {!images.some(row => row.view_angle === angle && row.is_view_default) && ' · ' + t('按首张成功校正的图片补缺')}
    </p>}
    {scope && <RemovalImpact scope={scope} />}
  </div>
  if (index !== undefined) {
    const item = items[index]
    return <section>
      <h3 tabIndex={-1} ref={title}>#{item.photo.id} · {index + 1} / {items.length}</h3>
      {angle && <p>{t('校正为{{angle}}', { angle: angleLabel(angle) })}</p>}
      <div className="actor-picture-card">
        <ResourceImage key={item.photo.id} src={buildFileDownloadUrl(item.photo.file_id!)!}
          alt={t('选择档案照 {{id}}', { id: item.photo.id })} />
        {detail(item)}
      </div>
      <Checkbox checked={!item.skipped && allowed(item)} disabled={!allowed(item)}
        onChange={event => setItems(items.map(row => row === item ? { ...row, skipped: !event.target.checked } : row))}>
        {angle ? t('校正视角') : t('移除档案照')}
      </Checkbox>
      <Space wrap>
        <Button disabled={!index} onClick={() => setIndex(index - 1)}>{t('上一张')}</Button>
        <Button disabled={index === items.length - 1} onClick={() => setIndex(index + 1)}>{t('下一张')}</Button>
        <Button onClick={() => { setIndex(undefined); requestAnimationFrame(() => stepButton.current?.focus()) }}>{t('返回总览')}</Button>
      </Space>
    </section>
  }
  if (items.length) return <>
    {!done && <>
      <p>{t('已选 {{count}} 张，可执行 {{ready}} 张，受限 {{blocked}} 张', {
        count: items.filter(item => !item.skipped).length, ready: active.length, blocked: items.filter(item => !allowed(item)).length,
      })}</p>
      <p>{angle ? t('校正为{{angle}}', { angle: angleLabel(angle) }) : t('只移除可移除的档案照，保留原件。')}
        {items.length > 1 && active.length > 0 && <>
          {angle && ' · ' + targetImpact(angle, images)}
          {affectedDefaults > 0 && ' · ' + t('涉及 {{count}} 张默认图', { count: affectedDefaults })}
          {active.some(item => item.scope?.primary) && ' · ' + t('涉及主图')}
          {active.some(item => item.scope?.last) && ' · ' + t('最后一张可用档案照')}
        </>}
      </p>
    </>}
    <Space wrap>
      <Button disabled={busy} onClick={onExit}>{done ? t('完成') : t('取消')}</Button>
      {!done && <>
        <Button disabled={busy} onClick={() => {
          setSelection(items.filter(item => !item.skipped).map(item => item.photo))
          setItems([])
          requestAnimationFrame(() => editButton.current?.focus())
        }}>{t('调整选择')}</Button>
        {items.length > 1 && <>
          <Button disabled={busy} onClick={() => setExpanded(!expanded)}>{expanded ? t('收起明细') : t('查看明细')}</Button>
          <Button ref={stepButton} disabled={busy} onClick={() => setIndex(0)}>{t('逐项核对')}</Button>
        </>}
        <Button type="primary" danger={!angle} loading={busy} disabled={disabled || !active.length}
          onClick={confirm}>{angle ? t('确认校正') : t('确认移除')}</Button>
      </>}
    </Space>
    {(done || expanded || items.length === 1) && items.map(detail)}
  </>
  return <>
    <Space wrap>
      <Button ref={editButton} disabled={busy} onClick={onExit}>{t('退出批量')}</Button>
      <Dropdown disabled={busy || disabled || !selection.length} trigger={['click']} menu={{
        items: views.map(([key, label]) => ({ key, label: t(label) })), onClick: ({ key }) => void review(key),
      }}><Button>{t('批量校正视角')}</Button></Dropdown>
      <Button danger loading={busy} disabled={disabled || !selection.length} onClick={() => void review()}>{t('移除所选')}</Button>
      <span>{t('已选 {{count}} 张', { count: selection.length })}</span>
    </Space>
    <div className="actor-gallery">{images.map(photo => <div key={photo.id} className="actor-picture-card">
      <ResourceImage src={buildFileDownloadUrl(photo.file_id!)!} alt={t('选择档案照 {{id}}', { id: photo.id })} />
      <Checkbox disabled={busy} checked={selection.some(item => item.id === photo.id)}
        aria-label={t('选择档案照 {{id}}', { id: photo.id })}
        onChange={event => setSelection(event.target.checked ? [...selection, photo] : selection.filter(item => item.id !== photo.id))}>
        #{photo.id} · {angleLabel(photo.view_angle ?? 'FRONT')}
        {photo.is_primary && ' · ' + t('主图')}{photo.is_view_default && ' · ' + t('视角默认')}
      </Checkbox>
    </div>)}</div>
  </>
}
