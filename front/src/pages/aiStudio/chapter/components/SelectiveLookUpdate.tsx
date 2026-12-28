import { Alert, Button, Checkbox, Image, Input, Modal, Space } from 'antd'
import { useLayoutEffect, useRef, useState } from 'react'
import { lookCast } from './lookCast'
import { ResourceComparison } from '../../../../components/ResourceComparison'
import { StudioChaptersService, StudioCharacterLooksService } from '../../../../services/generated'
import type { CharacterLookRead, LookImageRead, LookPhotoChoice, PhotoUpdatePosition, PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../../assets/utils'
import { visualParticipation } from './visualParticipation'

/** 只更新参考图。共享形象文字、局部人选和各处参考顺序都沿用正式稿。 */
export function SelectiveLookUpdate({ plan: initial, objectId, source: original, image, disabled, close, save }: {
  plan: PlanRead; objectId: string; source: CharacterLookRead; image: LookImageRead
  disabled: boolean; close: () => void; save: (choice: LookPhotoChoice, revision: number) => Promise<boolean>
}) {
  const t = useUiText()
  const [plan, refresh] = useState(initial)
  const [source, setSource] = useState(original)
  const [missing, setMissing] = useState(false)
  const [selected, select] = useState<string[]>([])
  const [purposes, edit] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [expanded, expand] = useState<string[]>([])
  const [reviewKey, review] = useState<string>()
  const trigger = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [failed, setFailed] = useState(false)
  const compare = (plan: PlanRead) => {
    const script = plan.structured_script
    const visual = visualParticipation(script)
    const obj = plan.production_objects?.find(row => row.id === objectId)
    const rows = (obj?.uses ?? []).filter(visual).flatMap(use => {
      const { scene_id, participant_id, item_id, look_photo: photo } = use
      const n = script.scenes.findIndex(s => s.id === scene_id)
      const scene = script.scenes[n]
      const item = scene?.items.find(i => i.id === item_id)
      if (!item || !participant_id || !item_id) return []
      const member = scene.participants?.find(p => p.id === participant_id)
      const design = plan.object_designs?.find(d => d.scene_id === scene_id && d.object_id === objectId)
      const look = plan.shared_looks?.find(row => row.id === (use.look_id ?? design?.look_id))
      const key = JSON.stringify([scene_id, participant_id, item_id])
      const location = [t('第 {{count}} 场', { count: n + 1 }), scene.items.indexOf(item) + 1,
        member && `#${scene.participants!.indexOf(member) + 1} ${member.name}`, item.text].join(' · ')
      const actor = use.character_id ? plan.plan_cast?.[use.character_id] : undefined
      const { local, difference: retain } = lookCast(use, actor, image.actual_actor)
      const unavailable = use.character_id !== source.character_id || use.review_reason || !plan.shooting_order.includes(scene_id) ||
        (local && (local.status !== 'valid' || local.character_id !== source.character_id)) ||
        ['defer', 'exclude'].includes(design?.choice?.method ?? '')
      const purpose = purposes[key] ?? photo?.purpose ?? ''
      const position: PhotoUpdatePosition = { scene_id, participant_id, item_id, purpose: purpose.trim(), order: photo?.order ?? 1, retain }
      const changed = photo?.look_image_id !== image.id || photo.file_id !== image.file_id || photo.purpose !== position.purpose
      const art = plan.direction?.art?.[scene_id]?.text
      const camera = plan.direction?.camera?.[scene_id]
      const cast = [use.action_cast ? t('动作指定') : use.scene_cast ? t('本场指定') : t('方案选角'),
        local?.character_name ?? use.character_name, !local && actor?.unavailable && t('选角失效，请重新选择'),
        (local ? local.actor_name : actor?.name) ?? t('暂未选角'), local ? local.actor_id : actor?.id].filter(Boolean)
      const basis = JSON.stringify([use, location, actor, look, design, art, camera])
      return [{ basis, use, key, location, cast, look, photo, position, purpose, unavailable, changed, art, camera }]
    })
    return { rows, obj }
  }
  const { rows, obj } = compare(plan)
  const [previous, remember] = useState<typeof rows>()
  const index = rows.findIndex(row => row.key === reviewKey)
  const current = rows[index]
  const reviewing = useRef(false)
  useLayoutEffect(() => {
    if (reviewKey) heading.current?.focus()
    else if (reviewing.current) trigger.current?.focus()
    reviewing.current = !!reviewKey
  }, [reviewKey])
  const chosen = rows.filter(r => selected.includes(r.key) && r.changed && !r.unavailable)
  const stale = missing || failed || initial.revision > plan.revision
  // 拒绝后只保留所见依据仍一致的位置。用途独立保存，重新勾选时继续编辑。
  const recheck = async () => {
    const [{ data: latest }, { data: looks }] = await Promise.all([
      StudioChaptersService.getShootingPlan({ chapterId: plan.chapter_id, planId: plan.id }),
      StudioCharacterLooksService.listCharacterLooks({ characterId: source.character_id, includePending: true }),
    ])
    if (!latest || !looks || latest.basis_version !== plan.basis_version || latest.name !== plan.name ||
      JSON.stringify([latest.requirements, latest.shooting_order]) !== JSON.stringify([plan.requirements, plan.shooting_order])) {
      setFailed(true)
      return
    }
    const current = looks.find(row => row.id === source.id)
    const member = current?.images.find(row => row.id === image.id && row.file_id === image.file_id)
    const removed = !current || !member || member.actual_actor?.id !== image.actual_actor?.id
    const next = compare(latest).rows
    review(undefined)
    remember(rows)
    refresh(latest)
    setMissing(removed)
    if (current) setSource(current)
    select(removed || current?.name !== source.name ? [] : selected.filter(key => {
      const row = next.find(r => r.key === key)
      return row && !row.unavailable && row.basis === rows.find(r => r.key === key)?.basis
    }))
  }
  const apply = async () => {
    const [first, ...additional] = chosen.map(row => row.position)
    const { purpose, order, ...target } = first
    setSaving(true)
    try {
      const ok = await save({ ...target, photo: { character_id: source.character_id, look_id: source.id,
        look_image_id: image.id, file_id: image.file_id, purpose, order }, update: { object_id: objectId, source_name: source.name, additional } }, plan.revision)
      if (!ok) await recheck()
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  const preview = (id: string) => <Image width={72} src={buildFileDownloadUrl(id)} alt={id} />
  return <Modal open centered width={760} title={t('跨场统一更新')} onCancel={saving ? undefined : close}
    styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
    footer={<Space wrap>
      <Button disabled={saving} onClick={close}>{t('取消更新')}</Button>
      <Button type="primary" loading={saving} disabled={disabled || stale || !chosen.length || chosen.some(r => !r.position.purpose)}
        onClick={() => void apply()}>{t('应用所选')} · {chosen.length}</Button>
    </Space>}>
    <p>{plan.name} · {obj?.name} · {t('仅替换勾选位置的参考图与用途。保留选角和共享描述，专业设计不变。')}</p>
    {current ? <>
      <h4 ref={heading} tabIndex={-1} className="break-all">{current.location} · <span>{index + 1} / {rows.length}</span></h4>
      <Space wrap>
        <Button disabled={index === 0} onClick={() => review(rows[index - 1].key)}>{t('上一项')}</Button>
        <Button disabled={index === rows.length - 1} onClick={() => review(rows[index + 1].key)}>{t('下一项')}</Button>
        <Button onClick={() => review(undefined)}>{t('返回总览')}</Button>
      </Space>
    </> : rows.length > 1 && <Button ref={trigger} onClick={() => review(rows[0].key)}>{t('逐项核对')}</Button>}
    {previous && <Alert type="warning" message={t('内容已变化，请重新勾选受影响的位置。')} />}
    {missing && <Alert type="error" message={t('来源图片已不可用，请重新选图。')} />}
    {!current && previous?.map(row => {
      if (!missing && source.name === original.name && rows.some(r => row.key === r.key && row.basis === r.basis)) return null
      return <div key={row.key} className="mb-4 break-all">
        <strong>{t('之前所见')} · {row.location}</strong>
        <p>{row.cast.join(' · ')} · {row.look?.name} · {row.look?.description}</p>
        <p>{row.use.look_photo_name} · {row.photo?.purpose} · {row.photo?.look_image_id} · {row.art} · {row.camera?.text}</p>
        <p>{t('拟用图片')} · {original.name} · {image.id} · {row.purpose}</p>
      </div>
    })}
    {(failed || initial.revision > plan.revision) && <Alert type="warning" message={t('保存未确认，请重开方案核对位置和图片。')} />}
    {(current ? [current] : rows).map(({ use, key, location, cast, look, photo, position, purpose, unavailable, changed, art, camera }) => {
      const checked = selected.includes(key)
      const open = expanded.includes(key)
      return <div key={key} className="mb-4 break-all">
        {!current && rows.length > 1 && <>
          <div className="truncate" title={location}>{location}</div>
          <div className="flex items-center gap-1">
            <span className="truncate" title={use.look_photo_name ?? undefined}>{use.look_photo_name || t('未选图')}</span>
            <span>→</span>
            <span className="truncate" title={source.name}>{source.name}</span>
            <span className="shrink-0 whitespace-nowrap">{checked ? t('采用新图') : t('保留原选择')}</span>
          </div>
          <Button aria-expanded={open} onClick={() => expand(open ? expanded.filter(id => id !== key) : [...expanded, key])}>
            {t(open ? '收起明细' : '查看明细')}
          </Button>
        </>}
        {(current || rows.length === 1 || open) && <>
          <ResourceComparison location={location} beforeLabel={t('原选择')} afterLabel={t('拟用图片')}
            before={photo ? { id: photo.look_image_id, name: [use.look_photo_name, photo.purpose, use.look_actor?.name].filter(Boolean).join(' · '),
              preview: preview(photo.file_id) } : use.look_photo_unavailable ? { error: t('原图不可用') } : { removed: t('未选图') }}
            after={missing ? { removed: t('来源图片已不可用，请重新选图。') } : { id: image.id, name: [source.name, image.actual_actor?.name ?? t('实际演员未记录')].join(' · '), preview: preview(image.file_id) }} />
          <p>{cast.join(' · ')}</p>
          {look && <p>{t('保留共享描述')} · {look.name} · {look.description}</p>}
          {art && <p>{t('保留美术设计')} · {art}</p>}
          {camera && <p>{t('保留摄影设计')} · {camera.text}</p>}
          {unavailable ? <p>{t('请在原位置核对角色和制作安排')}</p> : <>
            <Checkbox disabled={saving || disabled || stale} checked={checked} aria-label={t('采用新图') + ' · ' + location}
              onChange={e => select(e.target.checked ? [...selected, key] : selected.filter(k => k !== key))}>
              {position.retain ? t('确认选角差异并采用新图') : t('采用新图')}
            </Checkbox>
            {!checked && <span>{t('保留原选择')}</span>}
            {checked && <label>{t('参考用途')}<Input aria-label={t('参考用途') + ' · ' + location} value={purpose}
              disabled={saving || disabled || stale} maxLength={128} onChange={e => edit({ ...purposes, [key]: e.target.value })} />
              {!changed ? t('与原选择一致，无需更新') : !position.purpose && t('请填写用途')}</label>}
          </>}
        </>}
      </div>
    })}
  </Modal>
}
