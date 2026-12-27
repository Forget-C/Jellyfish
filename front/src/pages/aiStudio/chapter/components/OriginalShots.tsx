import { Button } from 'antd'
import type { PlanRead, PlanShot, ScriptItem_Output as Item } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export function originalItems(plan: PlanRead, shot: PlanShot) {
  return plan.structured_script.scenes.flatMap(scene =>
    scene.items.filter(item => item.attributes?.shot_number && shot.item_ids.includes(item.id)))
}

function requirements(item: Item) {
  const a = item.attributes ?? {}
  return [a.camera, a.movement, a.requirement].filter(Boolean).join(' · ')
}

/** 同一原处下的标题、动作和对白合成一镜。没有原处时按条目区分，不能按镜号猜测。 */
export function OriginalShots({ plan, disabled, start }: {
  plan: PlanRead; disabled: boolean; start: (shot: PlanShot, at?: number) => void
}) {
  const t = useUiText()
  const shots = plan.shots ?? []
  const script = plan.structured_script
  const links = new Map(script.conversion?.links.filter(link => link.field === 'shot_number').map(link => [link.target, link]))
  const items = script.scenes.filter(scene => plan.shooting_order.includes(scene.id)).flatMap(scene => scene.items)
  if (!items.some(item => item.attributes?.shot_number)) return null
  const owners = (ids: string[]) => shots.flatMap((s, i) => s.item_ids.some(key => ids.includes(key)) ? [i] : [])
  const seed = (group: Item[]) => {
    const ids = group.map(item => item.id)
    const at = shots.findIndex(s => items.slice(items.indexOf(group[0])+1).some(item => s.item_ids.includes(item.id)))
    const duration = group.find(item => item.attributes?.duration)?.attributes?.duration ?? ''
    const value = duration.match(/(\d+(?:\.\d+)?)\s*(毫秒|ms|秒|s|分钟)/)
    const seconds = value ? Number(value[1]) * (value[2] === '分钟' ? 60 : ['毫秒','ms'].includes(value[2]) ? .001 : 1) : 0
    const audio = (item: Item) => ['dialogue','sound'].includes(item.kind)
    start({ id: crypto.randomUUID(), item_ids: ids, original_number: group[0].attributes?.shot_number ?? null,
      duration: seconds, limit_seconds: duration.includes('不超过') ? seconds : null, intent: '',
      picture: group.filter(item => !audio(item)).map(item => item.text).join('\n'),
      sound: group.filter(audio).map(item => item.text).join('\n'),
      technique: group.map(requirements).filter(Boolean).join(' · '),
      source_ranges: group.length > 1 ? Object.fromEntries(group.map(item => [item.id, { scope: item.text }])) : undefined,
    }, at < 0 ? undefined : at + 1)
  }
  return <section>
    <p>{t('按正式剧本沿用，事实或分场问题请返回章节核对')}</p>
    {script.scenes.map((scene, n) => {
      if (!plan.shooting_order.includes(scene.id) || !scene.items.some(item => item.attributes?.shot_number)) return null
      const groups = new Map<string | number, Item[]>()
      for (const item of scene.items) {
        const key = links.get(item.id)?.start ?? item.id
        groups.set(key, [...(groups.get(key) ?? []), item])
      }
      return <div key={scene.id}>
        <strong>{t('第 {{count}} 场', { count: n+1 })} · {scene.location}</strong>
        {[...groups.values()].map(group => {
          const first = group[0]
          const number = first.attributes?.shot_number
          const assigned = owners(group.map(item => item.id))
          return <div key={first.id}>
            {number && <strong>{t('原稿镜号')} {number}</strong>}
            {group.map(item => <p key={item.id}>{scene.items.indexOf(item)+1} · {item.text} {item.attributes?.duration} {requirements(item)}
              {script.conversion?.links.filter(link => link.target === item.id).map((link, i) =>
                <small key={i}> · {link.start}–{link.end} {link.excerpt}</small>)}</p>)}
            {assigned.map(i => <span key={shots[i].id}>{t('第 {{count}} 镜', { count: i+1 })}
              {number && ' · ' + t(shots[i].redesigned ? '重做' : '沿用原稿')} </span>)}
            {!assigned.length && <Button disabled={disabled} onClick={() => seed(group)}>
              {number ? t('沿用原稿') + ' ' + number : t('建议补镜')}</Button>}
          </div>
        })}
      </div>
    })}
  </section>
}
