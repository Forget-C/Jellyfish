import type { PlanDirection, PlanRead } from '../../../../services/generated'
import { uiText as t } from '../../../../uiText'

type Scene = PlanRead['structured_script']['scenes'][number]

/** 同一套定位文字供共同设计预览、移出确认和已采用决定复查使用。 */
export function sceneDesigns(scene: Scene, value?: PlanDirection | null) {
  if (!value) return []
  const rows: { part: string; id: string; label: string; text: string }[] = []
  const add = (part: string, id: string, label: string, text?: string) => {
    if (text) rows.push({ part, id, label, text })
  }
  const id = scene.id
  add('art', id, t('美术与环境'), value.art?.[id]?.text)
  add('camera', id, t('摄影方向'), value.camera?.[id]?.text)
  add('editing', id, t('剪辑覆盖与切换'), value.editing?.[id]?.coverage)
  for (const person of scene.participants ?? []) {
    add('performance', person.id, t('人物表演') + ' · ' + person.name, value.performance?.[person.id])
  }
  scene.items.forEach((item, i) => {
    add('sound', item.id, t('声音与留白') + ' · ' + (i + 1), value.sound?.[item.id]?.layers)
    add('blocking', item.id, t('走位与交接') + ' · ' + (i + 1), value.blocking?.[item.id]?.trigger)
  })
  return rows
}

export function DesignReviews({ plan }: { plan: PlanRead }) {
  const reasons: Record<string, string> = { cues: t('共用声画时机'), direction: t('导演决定'), requirements: t('拍摄要求'),
    art: t('美术与环境'), spaces: t('共享拍摄空间'), performance: t('人物表演'), sound: t('声音与留白') }
  const rows = plan.structured_script.scenes.flatMap((scene, i) => sceneDesigns(scene, plan.direction).flatMap(row => {
    const changes = plan.design_reviews?.[row.part]?.[row.id]
    if (!changes?.length) return []
    return <p key={row.part + row.id}>{t('第 {{count}} 场', { count: i + 1 })} · {row.label} · {t('需复查')} · {changes.map(name => reasons[name]).join('、')} · {row.text}</p>
  }))
  return rows.length ? <section aria-label={t('需复查')}><strong>{t('依据已变化，保留原成果')}</strong>{rows}</section> : null
}

export function removedDesigns(scene: Scene, plan: PlanRead) {
  const value = plan.direction
  const lines = sceneDesigns(scene, value).map(row => row.label + ' · ' + row.text)
  for (const { id } of [scene, ...scene.items]) {
    const shared = value?.shared?.find(row => row.targets.includes(id))
    if (shared) lines.push(t('共同设计') + ' · ' + shared.text)
    if (value?.decisions?.[id]) lines.push((shared ? t('本场例外') : t('导演决定')) + ' · ' + value.decisions[id])
  }
  for (const space of value?.spaces ?? []) {
    if (space.targets.includes(scene.id)) lines.push(t('共享拍摄空间') + ' · ' + space.layout)
  }
  for (const row of plan.object_designs ?? []) {
    if (row.scene_id === scene.id) lines.push(t('制作对象') + ' · ' + (plan.production_objects?.find(obj => obj.id === row.object_id)?.name ?? row.object_id))
  }
  return lines
}
