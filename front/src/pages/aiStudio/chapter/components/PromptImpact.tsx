import { TextComparison } from '../../../../components/TextComparison'
import type { PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { expandPrompt } from './expandPrompt'
import { promptKey, useSelectedPrompts } from './PromptComparison'
import { videoDraft } from './videoDraft'
import { stillDraft } from './stillDraft'

const purposes = {
  image: '独立图片', key_frame: '关键画面', start_frame: '起始图', end_frame: '结束图', segment: '视频片段', video: '整镜视频',
}

/** 从采用快照和当前方案分别展开同一份原稿。镜头筛选不能隐藏其他场次的影响。 */
export function PromptImpact({ plan }: { plan: PlanRead }) {
  const t = useUiText()
  const selected = useSelectedPrompts()
  const positions = [...(plan.still_positions ?? []), ...(plan.video_positions ?? []),
    ...(plan.alternatives ?? []).flatMap(alt => alt.positions)]
  const changes = (plan.position_prompts ?? []).flatMap(prompt => {
    const index = plan.shots?.findIndex(item => item.id === prompt.shot_id) ?? -1
    const shot = plan.shots?.[index]
    const row = positions.find(item =>
      item.shot_id === prompt.shot_id && item.approach_id === prompt.approach_id &&
      item.position.position_id === prompt.position_id && item.position.purpose === prompt.purpose)
    if (!shot || !row) return []
    const designs = plan.shot_designs?.[shot.id] ?? []
    const before = expandPrompt(prompt.text, prompt.basis.designs)
    const after = expandPrompt(prompt.text, designs)
    // 只比较本位置参与规则编写的依据，不从人工正文猜测逐句归属。
    const oldDraft = 'start_seconds' in row ? videoDraft(prompt.basis.position, prompt.basis.shot)
      : stillDraft({ shot_designs: { [shot.id]: prompt.basis.designs } }, prompt.basis.position)
    const newDraft = 'start_seconds' in row ? videoDraft(row, shot) : stillDraft(plan, row)
    const previous = 'text' in oldDraft ? oldDraft.text : oldDraft.issue
    const current = 'text' in newDraft ? newDraft.text : newDraft.issue
    if (before.expanded === after.expanded && previous === current) return []
    const scenes = plan.structured_script.scenes.flatMap((scene, i) => scene.items.some(item =>
      shot.item_ids.includes(item.id)) ? [t('第 {{count}} 场', { count: i + 1 })] : [])
    const key = promptKey(prompt)
    return <div key={key} style={{ overflowWrap: 'anywhere' }}>
      <strong>{scenes.join('、')} · {t('第 {{count}} 镜', { count: index + 1 })} · {shot.technique}
        {' · '}{row.approach_id === shot.id ? t('主拍法') : t('备选拍法')} {row.approach_id}
        {'start_seconds' in row && <> · {row.start_seconds}–{row.end_seconds} {t('秒')}</>}
        {' · '}{t(purposes[prompt.purpose])} · {prompt.position_id}
        {' · '}{t(selected.has(key) ? '已选' : '未选 · 潜在影响')}</strong>
      {designs.filter(item => item.status === 'exception' && after.uses.includes(item.source)).map(item =>
        <div key={item.source}>{t(item.changed ? '例外依据已变，请核对' : '已确认例外')} · {item.source} · {item.note}</div>)}
      {previous !== current && <TextComparison compact title={t('编写依据变化')}
        beforeLabel={t('采用时设计')} afterLabel={t('当前设计')}
        state={{ before: previous ?? '', after: current ?? '' }} />}
      {before.expanded !== after.expanded && <TextComparison compact title={t('动态展开变化')} beforeLabel={t('采用时展开')} afterLabel={t('当前展开')}
        state={{ before: before.expanded, after: after.expanded }} />}
    </div>
  })
  return changes.length ? <section aria-label={t('提示词更新范围')}>
    <h5>{t('提示词更新范围')} · {changes.length}</h5>
    <p>{t('未选位置也可能受动态展开影响。原稿不变，请在对应位置逐份核对后采用。')}</p>
    {changes}
  </section> : null
}
