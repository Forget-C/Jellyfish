import { boardReady } from './planBoards'
import { pendingScriptTargets } from './scriptItems'
import { expandPrompt } from './expandPrompt'
import { promptKey } from './PromptComparison'
import { ScriptLink, ShotLink } from './PlanLocation'
import type { DesignFocus } from './designFocus'
import { bridgeCondition } from './videoDraft'
import type { PlanRead, StillPosition, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { purposes } from './ShotStill'

/** 正式成果独立于历史任务回执，缺正文时不采用编辑器内的规则预填。 */
export function UndeliveredProgress({ plan, delivery, locate }: {
  plan: PlanRead; delivery?: string[]; locate: (focus: DesignFocus) => void
}) {
  const t = useUiText()
  const body = ({ shot_id, approach_id, position }: VideoPosition | StillPosition) => {
    const saved = plan.position_prompts?.find(row => row.shot_id === shot_id && row.approach_id === approach_id &&
      row.position_id === position.position_id && row.purpose === position.purpose)
    return saved?.text.trim() ? t('已有正文') : t('缺正文，请编写')
  }
  if (!plan.shots?.length) return null
  const selected = new Set(plan.structured_script.scenes.filter(scene => delivery?.includes(scene.id))
    .flatMap(scene => scene.items.map(item => item.id)))
  const labels = new Map(plan.structured_script.scenes.flatMap((scene, i) =>
    scene.items.map(item => [item.id, t('第 {{count}} 场', { count: i + 1 })] as const)))
  const pending = delivery && pendingScriptTargets(plan.structured_script)
  const waits = delivery ? [
    ...(plan.direction?.carry ?? []).filter(row => row.need === 'board'),
    ...(plan.direction?.continuity ?? []).filter(row => row.need === 'board').map(row => row.edge),
  ].filter(row => {
    const scene = plan.structured_script.scenes.find(s => s.items.some(item => item.id === row.source))
    return !scene || !boardReady(plan, scene.id)
  }) : []
  return <div aria-label={delivery ? undefined : t('未交付成果')} role={delivery ? undefined : 'region'}>
    {!delivery && <strong>{t('未交付成果')} · {t('整个方案')}</strong>}
    {plan.shot_issues?.map((issue, index) => {
      const scene = plan.structured_script.scenes.findIndex(row => row.id === issue.target ||
        row.items.some(item => item.id === issue.target) || row.participants?.some(person => person.id === issue.target))
      if (delivery && scene >= 0 && !delivery.includes(plan.structured_script.scenes[scene].id)) return null
      return <div key={index}>
        {t(issue.review ? '待核对' : '存在冲突')} · {scene < 0 ? t('整个方案') : t('第 {{count}} 场', { count: scene + 1 })}
        {' · '}{t(issue.reason)} · {t(issue.next_step)}
        <ScriptLink id={issue.target} plan={plan} locate={locate} />
      </div>
    })}
    {plan.shots.map((shot, index) => {
      if (delivery && !shot.item_ids.some(id => selected.has(id))) return null
      if (delivery && shot.item_ids.some(id => !selected.has(id))) return <p key={shot.id}>
        {t('跨场截断，暂不纳入。请缩小范围或另行授权扩大范围。')} · {t('第 {{count}} 镜', { count: index + 1 })}
        {shot.item_ids.map(id => <span key={id}> · {labels.get(id)} · {shot.source_ranges?.[id]?.scope}
          {' '}{shot.source_ranges?.[id]?.handoff}</span>)}
      </p>
      const scenes = [...new Set(shot.item_ids.map(id => labels.get(id)))]
      const stills = plan.still_positions?.filter(row => row.shot_id === shot.id) ?? []
      const main = plan.video_positions?.filter(row => row.shot_id === shot.id) ?? []
      const alternatives = plan.alternatives?.filter(row => row.positions[0]?.shot_id === shot.id) ?? []
      const missing = waits.filter(row => shot.item_ids.includes(row.target))
      // 遗漏条目的相邻镜只是补镜锚点，不应被当作冲突镜头。
      const blocked = delivery && plan.shot_issues?.some(issue =>
        issue.reason !== '缺少承担镜头' && (issue.shot_ids.includes(shot.id) || !issue.target))
      const review = shot.item_ids.some(id => pending?.has(id))
      return <article key={shot.id}>
        {delivery && <>
          {missing.map((row, i) => <div key={i}>{t('等待前场分镜')} · {labels.get(row.source)} · {row.subject}</div>)}
          {review && <div>{t('待核对')}</div>}
          <strong>{t(blocked || missing.length || review ? '暂不纳入' : '可纳入')} · </strong>
        </>}
        <b>{scenes.join('、')} · {t('第 {{count}} 镜', { count: index + 1 })} · {shot.intent} · {
          stills.length || main.length ? t('已规划') : t('仅设计，可继续安排制作')
        }</b> <ShotLink id={shot.id} plan={plan} locate={locate} />
        {stills.map(row => <div key={row.position.position_id}>
          {t(purposes[row.position.purpose as keyof typeof purposes])} · {row.position.intent} · {
            row.position.purpose === 'external' ? row.source : <>
              {body(row)} · {row.file_id ? t('已指定素材') + ' · ' + row.file_id : t('待素材，请指定图片')}
            </>
          }
        </div>)}
        {[main, ...alternatives.map(alt => alt.positions)].map((rows, take) => rows.map((row, i) => {
          const condition = bridgeCondition(plan, rows[i - 1])
          const label = take ? (alternatives[take - 1].selected ? t('正式采用备选') : t('备选拍法')) + ' ' + take
            : alternatives.some(alt => alt.selected && alt.source_ids.includes(row.position.position_id))
              ? t('主拍法，已由备选替代') : t('主拍法')
          return <div key={row.position.position_id}>
            {label} · {t(row.position.purpose === 'segment' ? '视频片段' : '整镜视频')} · {
              row.start_seconds}–{row.end_seconds} {t('秒')} · {body(row)}
            {condition && <> · {t(condition.bound ? '已指定素材' : '待素材')} · {t(condition.label)}</>}
            {!!row.image_inputs?.length && <> · {t('视频图片输入')} {row.image_inputs.length}</>}
            {' · '}{t('方案内暂不可提交制作')}
          </div>
        }))}
      </article>
    })}
    {delivery && <DeliveryInputs plan={plan} labels={labels} selected={selected} />}
  </div>
}

/** 只按正文中的明确引用找共同输入。未选场的例外仍需展示，不能用共同文字覆盖。 */
function DeliveryInputs({ plan, labels, selected }: {
  plan: PlanRead; labels: Map<string, string>; selected: Set<string>
}) {
  const t = useUiText()
  const rows = plan.position_prompts?.flatMap(prompt => {
    const index = plan.shots?.findIndex(shot => shot.id === prompt.shot_id) ?? -1
    const shot = plan.shots?.[index]
    if (!shot) return []
    const designs = plan.shot_designs?.[shot.id] ?? []
    const input = expandPrompt(prompt.text, designs)
    return input.uses.length ? [{ prompt, index, shot, designs, input,
      included: shot.item_ids.every(id => selected.has(id)) }] : []
  }) ?? []
  const sources = new Set(rows.flatMap(row => row.included ? row.input.uses : []))
  if (!sources.size) return null
  return <div>
    <strong>{t('动态文字与实际输入')}</strong>
    {rows.map(({ shot, prompt, designs, input, index, included }) => {
      const common = [...new Set(input.uses.filter(source => sources.has(source)))]
      if (!common.length) return null
      return <p key={promptKey(prompt)}>
        {t(included ? '已选' : '未选 · 潜在影响')} · {[...new Set(shot.item_ids.map(id => labels.get(id)))].join('、')}
        {' · '}{t('第 {{count}} 镜', { count: index + 1 })} · {prompt.position_id}
        {common.map(source => {
          const design = designs.find(item => item.source === source)
          return <span key={source}> · {source} · {design?.status === 'exception' && t(design.changed
            ? '例外依据已变，请核对' : '已确认例外')} {input.sources.get(source) || t('待核对')}</span>
        })}
        <br />{input.expanded}
      </p>
    })}
  </div>
}
