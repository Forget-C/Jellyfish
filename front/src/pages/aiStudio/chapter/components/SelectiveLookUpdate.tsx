import { Alert, Button, Checkbox, Image, Input, Modal, Space } from 'antd'
import { useState } from 'react'
import { ResourceComparison } from '../../../../components/ResourceComparison'
import type { CharacterLookRead, LookImageRead, LookPhotoChoice, PhotoUpdatePosition, PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../../assets/utils'
import { visualParticipation } from './visualParticipation'

/** 只更新参考图。共享形象文字、局部人选和各处参考顺序都沿用正式稿。 */
export function SelectiveLookUpdate({ plan, objectId, source, image, disabled, close, save }: {
  plan: PlanRead; objectId: string; source: CharacterLookRead; image: LookImageRead
  disabled: boolean; close: () => void; save: (choice: LookPhotoChoice) => Promise<boolean>
}) {
  const t = useUiText()
  const [revision] = useState(plan.revision)
  const [selected, select] = useState<string[]>([])
  const [purposes, edit] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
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
    const local = use.action_cast ?? use.scene_cast
    const actor = use.character_id ? plan.plan_cast?.[use.character_id] : undefined
    const current = local ? local.actor_id : actor?.id
    const actual = image.actual_actor
    const retain = actual && current && current !== actual.id ? { actual_actor_id: actual.id, cast_actor_id: current } : undefined
    const unavailable = use.character_id !== source.character_id || use.review_reason || !plan.shooting_order.includes(scene_id) ||
      (local && (local.status !== 'valid' || local.character_id !== source.character_id)) ||
      ['defer', 'exclude'].includes(design?.choice?.method ?? '')
    const purpose = purposes[key] ?? photo?.purpose ?? ''
    const position: PhotoUpdatePosition = { scene_id, participant_id, item_id, purpose: purpose.trim(), order: photo?.order ?? 1, retain }
    const changed = photo?.look_image_id !== image.id || photo.file_id !== image.file_id || photo.purpose !== position.purpose
    const art = plan.direction?.art?.[scene_id]?.text
    const camera = plan.direction?.camera?.[scene_id]
    const cast = [use.action_cast ? t('动作指定') : use.scene_cast ? t('本场指定') : t('方案选角'),
      local?.character_name ?? use.character_name, (local ? local.actor_name : actor?.name) ?? t('暂未选角'), current].filter(Boolean)
    return [{ use, key, location, cast, look, photo, position, purpose, unavailable, changed, art, camera }]
  })
  const chosen = rows.filter(r => selected.includes(r.key) && r.changed && !r.unavailable)
  const stale = plan.revision !== revision
  const apply = async () => {
    const [first, ...additional] = chosen.map(row => row.position)
    const { purpose, order, ...target } = first
    setSaving(true)
    const ok = await save({ ...target, photo: { character_id: source.character_id, look_id: source.id,
      look_image_id: image.id, file_id: image.file_id, purpose, order }, update: { object_id: objectId, source_name: source.name, additional } })
    setSaving(false)
    setFailed(!ok)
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
    {(failed || stale) && <Alert type="warning" message={t('保存未确认，请重开方案核对位置和图片。')} />}
    {rows.map(({ use, key, location, cast, look, photo, position, purpose, unavailable, changed, art, camera }) => {
      const checked = selected.includes(key)
      return <div key={key} className="mb-4 break-all">
        <ResourceComparison location={location} beforeLabel={t('原选择')} afterLabel={t('拟用图片')}
          before={photo ? { id: photo.look_image_id, name: [use.look_photo_name, photo.purpose, use.look_actor?.name].filter(Boolean).join(' · '),
            preview: preview(photo.file_id) } : use.look_photo_unavailable ? { error: t('原图不可用') } : { removed: t('未选图') }}
          after={{ id: image.id, name: [source.name, image.actual_actor?.name ?? t('实际演员未记录')].join(' · '), preview: preview(image.file_id) }} />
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
      </div>
    })}
  </Modal>
}
