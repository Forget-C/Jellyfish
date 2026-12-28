import type { PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { headerFields, itemFields, modes, roles, scriptKinds } from './scriptItems'
import { sceneDesigns } from './ShootingImpact'

const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ')

/** 仅使用重开后仍可读到的正式版本。选择只限定本次展开，不回写方案或启动分镜。 */
export function ShootingHandoff({ plan, delivery, positions, waits, preview, children }: {
  preview?: boolean
  children?: React.ReactNode
  plan: PlanRead
  delivery: string[]
  positions: Map<string, string>
  waits?: Set<string> | null
}) {
  const t = useUiText()
  const { direction: d, structured_script: script, requirements: r } = plan
  const intent = (id: string) => {
    const common = d?.shared?.find(row => row.targets.includes(id))
    const local = d?.decisions?.[id]
    const timing = r?.timings?.[id]
    return join(local ? join(common ? t('本场例外') : t('导演决定'), local)
      : common && join(t('共同设计'), common.text),
    typeof timing?.exact === 'number' ? t('硬性秒数') + ' ' + timing.exact : undefined,
    typeof timing?.target === 'number' ? t('目标秒数') + ' ' + timing.target : undefined, timing?.pace)
  }
  const title = preview ? t('工作范围内的设计依据') : t('分镜交接')
  return <section aria-label={title}>
    <strong>{title} · {plan.name} · {t('修订')} {plan.revision}</strong>
    <p>{plan.first_delivery ? t('已完成首次画布交付，方案可继续编辑。') : plan.shots?.length ? t('已保存文字分镜，尚未交付画布。') : t('剧本身份已核对。仅列已保存的设计，未进入分镜、画布交付或制作。')}</p>
    <p>{join(script.requirements, r?.creative_direction, r?.directing_requirements, r?.visual_style,
      r?.video_ratio, r?.art_requirements, r?.cinematography_requirements, r?.performance_requirements,
      r?.sound_requirements, r?.editing_requirements, d?.statement, intent(''))}</p>
    {script.scenes.map((scene, index) => {
      const sid = scene.id
      if (!delivery.includes(sid) || !plan.shooting_order.includes(sid)) return null
      const space = d?.spaces?.find(row => row.targets.includes(sid))
      const designs = sceneDesigns(scene, d)
      const review = (part: string, id: string) => !!plan.design_reviews?.[part]?.[id]?.length
        || (part === 'camera' && d?.camera?.[id]?.video_ratio !== (r?.video_ratio?.trim() ?? ''))
      const editing = !review('editing', sid) && d?.editing?.[sid]
      const objects = (target?: string) => plan.production_objects?.flatMap(obj => {
        const design = plan.object_designs?.find(row => row.object_id === obj.id && row.scene_id === sid)
        const method = design?.choice?.method
        if (method === 'exclude') return []
        return obj.uses.filter(use => use.scene_id === sid && (use.item_id ?? undefined) === target).map(use => {
          const look = plan.shared_looks?.find(row => row.id === (use.look_id ?? design?.look_id))
          const person = scene.participants?.find(p => p.id === use.participant_id)
          const stages: { id: string; name: string }[] = script.identity_basis?.assignments
            .find(row => row.owner === person?.identity_id)?.roles ?? []
          const stage = stages.find(row => row.id === person?.role_id)?.name ?? (stages.length > 1 ? t('阶段待定') : undefined)
          return method === 'defer' ? join(obj.name, t('制作取舍待定')) : join(t('制作对象'), obj.name,
            person?.name === obj.name ? undefined : person?.name, stage, use.position, use.state, look?.name, look?.description,
            design?.variation, use.manual_mode && t(modes[use.manual_mode]),
            use.medium_id && script.objects?.find(row => row.id === use.medium_id)?.name,
            use.modes?.map(mode => t(modes[mode])).join('、'))
        })
      }).join(' / ')
      return <article key={sid}>
        <strong>{join(t('第 {{count}} 场', { count: index + 1 }), ...Object.values(headerFields(scene)))}</strong>
        <p>{join(intent(sid), objects())}</p>
        {space && <p>{space.conflict || review('art', sid) ? t('拍摄空间需复查')
          : join(t('拍摄空间'), space.layout, space.passage, space.visibility, space.audibility,
            space.unverified && t('待核实区域') + ' ' + space.unverified)}</p>}
        {designs.map(({ part, id, label, text }) => <div key={part + id}>
          {label} · {review(part, id) ? t('需复查') : text}
        </div>)}
        {editing && <p>{join(editing.transition, editing.continuity, editing.production, editing.alternate)}</p>}
        {scene.items.map(item => {
          const id = item.id
          const cue = d?.cues?.[id]
          const move = !review('blocking', id) && d?.blocking?.[id]
          const sound = !review('sound', id) && d?.sound?.[id]
          const missing = [!d?.art?.[sid] && t('美术'), !d?.camera?.[sid] && t('摄影'), !d?.sound?.[id] && t('声音')].filter(Boolean)
          const pending = waits?.has(id) || (item.piece && waits?.has(item.piece.original))
          const status = pending ? t('剧情待核对') : missing.length ? t('仍缺') + ' · ' + missing.join('、')
            : review('camera', sid) || review('art', sid) || review('sound', id) ? t('需复查') : t('视听设计可用')
          return <div key={id}>
            <p>{join(positions.get(id), status, t(scriptKinds[item.kind]), item.text, intent(id))}</p>
            {Object.entries(item.attributes ?? {}).map(([key, value]) =>
              <div key={key}>{t(itemFields(item.kind)[key])} · {value}</div>)}
            {item.participant_ids?.map(key => {
              const person = scene.participants?.find(row => row.id === key)
              const detail = item.participation?.[key]
              return <div key={key}>{join(person?.name, person?.position, detail?.roles?.map(role => t(roles[role])).join('、'),
                detail?.modes?.map(mode => t(modes[mode])).join('、'))}</div>
            })}
            {objects(id)}
            {cue && <p>{t('剧情次数')} {cue.count} {cue.after && join(t('等到结束再反应'), positions.get(cue.after))}
              {cue.placements.map((row, i) => <span key={i}> / {row.position} · {row.replay && t('重现')} #{row.ordinal} · {row.start}–{row.start + row.duration} s</span>)}
            </p>}
            {move && <p>{join(move.continuity, t({ none: '无交接', pending: '交接未定', missed: '未接住', caught: '已接住' }[move.outcome]), ...move.moves.map(row => join(scene.participants?.find(p => p.id === row.participant)?.name,
              row.start, row.facing, row.focus, row.path, row.speed, row.contact, row.reaction, row.end)))}</p>}
            {sound && <p>{join(sound.delivery, sound.coverage, sound.audience && t('观众能听到') + ' ' + sound.audience,
              sound.audible && t('人物所在位置可听') + ' ' + sound.audible, sound.heard && t('人物实际听见') + ' ' + sound.heard,
              sound.understood && t('人物理解') + ' ' + sound.understood, sound.believed && t('人物相信') + ' ' + sound.believed, sound.implementation)}</p>}
          </div>
        })}
      </article>
    })}
    {children}
  </section>
}
