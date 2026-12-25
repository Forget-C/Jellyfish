import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox } from 'antd'
import { StudioEntitiesService, type ActorCopyFields } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { ASSET_FIELDS, type AssetFacts } from './AssetFactsFields'

type Profile = AssetFacts & { name: string; tags?: string[] | null; visual_style?: string | null; style?: string | null }
const defaults = ['tags', 'style']

function fields(actor?: Profile) {
  return [...ASSET_FIELDS.actor, { key: 'supplementary_info' as const, label: '补充信息' }]
    .flatMap(({ key, label }) => {
      const value = actor?.[key]
      return value?.trim() ? [{ key, label, value }] : []
    })
}

/** 两个方向都默认只复制已保存的外貌，标签和演员自身风格须主动选取。 */
export function useActorCopyReview(actor?: Profile, photoCount = 0) {
  const [omitted, setOmitted] = useState(defaults)
  const appearance = fields(actor)
  const chosen = appearance.filter(({ key }) => !omitted.includes(key))
  const selected: ActorCopyFields = Object.fromEntries(chosen.map(({ key, value }) => [key, value]))
  if (!omitted.includes('tags') && actor?.tags?.length) selected.tags = actor.tags
  const style = [actor?.visual_style, actor?.style].filter(Boolean).join(' · ')
  if (!omitted.includes('style') && style) {
    Object.assign(selected, { visual_style: actor?.visual_style || undefined, style: actor?.style || undefined })
  }
  const items = [
    ...appearance,
    ...(actor?.tags?.length ? [{ key: 'tags', label: '标签', value: actor.tags.join(' · ') }] : []),
    ...(style ? [{ key: 'style', label: '演员自身风格', value: style }] : []),
  ]
  return { selected, valid: !!chosen.length || photoCount > 0, items, omitted, setOmitted, reset: () => setOmitted(defaults) }
}

export function ActorCopyReview({ review, name, projectId, disabled }: {
  review: ReturnType<typeof useActorCopyReview>; name: string; projectId?: string; disabled: boolean
}) {
  const t = useUiText()
  const [existing, setExisting] = useState<Profile>()
  const [show, setShow] = useState(false)
  const exactName = name.trim()
  useEffect(() => {
    let active = true
    setExisting(undefined)
    setShow(false)
    if (!exactName) return
    const timer = setTimeout(() => {
      void StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
        entityType: 'actor', projectId, exactName, pageSize: 1,
      }).then(response => {
        if (active) setExisting(response.data?.items[0] as Profile | undefined)
      }).catch(() => { /* 提交时服务端仍会检查重名，查询失败不展示任何已有资料。 */ })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [exactName, projectId])
  return <>
    {review.items.map(({ key, label, value }) => <div key={key}>
      <Checkbox aria-label={t(label)} disabled={disabled} checked={!review.omitted.includes(key)}
        onChange={event => review.setOmitted(previous => event.target.checked ? previous.filter(item => item !== key) : [...previous, key])}>
        {t(label)} · <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value}</span>
      </Checkbox>
    </div>)}
    {!review.valid && <Alert type="warning" message={t('请补充有效的外貌说明或档案照。')} />}
    {existing && <Alert type="warning" message={t('目标已有同名演员，请修改副本名称。')}
      action={<Button onClick={() => setShow(!show)}>{t(show ? '收起' : '查看同名演员')}</Button>}
      description={show && <div className="break-all"><strong>{existing.name}</strong>
        {fields(existing).map(item => <div key={item.key}>{t(item.label)} · <span>{item.value}</span></div>)}
        <div>{existing.tags?.join(' · ')}</div><div>{existing.visual_style} {existing.style}</div>
      </div>} />}
  </>
}
