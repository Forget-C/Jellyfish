import { deliveryItems } from './deliveryItems'
import type { DeliveryPreview } from './useDeliveryRequest'
import { Checkbox } from 'antd'
import { useEffect, useState, type ReactNode } from 'react'
import { boardReady, hasSavedPrompt } from './planBoards'
import { pendingScriptTargets } from './scriptItems'
import { expandPrompt } from './expandPrompt'
import { promptKey } from './PromptComparison'
import { ScriptLink, ShotLink } from './PlanLocation'
import type { DesignFocus } from './designFocus'
import { bridgeCondition } from './videoDraft'
import { StudioGenerationCanvasesService, type DeliveryImageChoice, type DeliverySelection, type FirstDeliveryReceipt, type PlanRead, type PlanShot, type StillPosition, type VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { PlayerReference } from './ShotStagingFields'
import { imagePurpose, purposes } from './stillPurpose'

// 不同拍法可重用位置代号。与正文按同一组正式标识匹配。
function positionKey(row: VideoPosition | StillPosition) {
  return JSON.stringify([row.shot_id, row.approach_id, row.position.position_id, row.position.purpose])
}

// 只采用已保存的位置输入。局部图片不能扩展到动作区间以外，也不能在撤回后回退为整镜图。
export function videoSourceReady(row: VideoPosition, shot: PlanShot, choices: DeliveryImageChoice[] = []) {
  if (row.mode === 'text_to_video') return !row.references?.length && !row.image_inputs?.length
  const inputs = row.image_inputs ?? []
  if (!inputs.length || row.references?.length !== inputs.length || row.references.some(kind => kind !== 'image')) return false
  return inputs.every(image => image.treatment === '原图' && image.sources.every(source => {
    const player = shot.staging?.players?.find(p => p.participant_id === source.participant_id)
    if (!player) return false
    const selected = (id?: string) => choices.find(c => c.participant_id === player.participant_id && c.span_id === id)?.reference
    const span = player.spans?.find(s => s.id === source.span_id)
    if (source.span_id && (!span || span.start_seconds > row.start_seconds || span.end_seconds < row.end_seconds)) return false
    if (!span && player.spans?.some(s => s.start_seconds < row.end_seconds && s.end_seconds > row.start_seconds &&
      (selected(s.id) || s.reference || s.performer))) return false
    const ref = selected(span?.id) ?? (span ? span.reference : player.reference)
    return !!ref && typeof ref === 'object' && ref.file_id === image.file_id
  }))
}

/** 首交回执仅用于定位。除共名外两侧修订及原卡均未变化才提示可复用。 */
function ExistingShot({ receipt, projectId, revision }: { revision: number; receipt: FirstDeliveryReceipt; projectId: string }) {
  const t = useUiText()
  const [matched, setMatched] = useState<boolean>()
  useEffect(() => {
    let current = true
    const request = StudioGenerationCanvasesService.canvasGet({ projectId, canvasId: receipt.canvas_id })
    request.then(({ data }) => {
      if (current) setMatched(data?.revision === revision &&
        data.document.fixed_source?.shooting_plan_id === receipt.plan_id &&
        data.document.cards?.some(card => 'shot_id' in card && card.id === receipt.card_id && card.type === 'direction.shot' &&
          card.shot_id === receipt.shot_id) === true)
    }).catch(() => { if (current) setMatched(false) })
    return () => { current = false; request.cancel() }
  }, [projectId, receipt, revision])
  return <strong>{t(matched === undefined ? '正在核对画布状态' : matched ? '可复用原镜头' : '请核对原画布与方案差异')}</strong>
}

/** 正式成果独立于历史任务回执，缺正文时不采用编辑器内的规则预填。 */
export function UndeliveredProgress({ plan, delivery, locate, confirm, projectId, restored }: {
  projectId?: string
  restored?: DeliveryPreview
  confirm?: (selection: DeliverySelection[], preview: DeliveryPreview) => ReactNode
  plan: PlanRead; delivery?: string[]; locate: (focus: DesignFocus) => void
}) {
  const t = useUiText()
  const [images, setImages] = useState<Record<string, DeliveryImageChoice[]>>(restored?.images ?? {})
  const [excluded, setExcluded] = useState(new Set<string>(restored?.excluded))
  const toggle = (keys: string[], included: boolean) => {
    const next = new Set(excluded)
    for (const key of keys) {
      if (included) next.delete(key)
      else next.add(key)
    }
    setExcluded(next)
  }
  const body = (row: VideoPosition | StillPosition) => t(hasSavedPrompt(plan, row) ? '已有正文' : '缺正文，请编写')
  if (!delivery && !plan.shots?.length) return null
  const { shots, labels, byItem } = deliveryShots(plan, delivery, t)
  const included = shots.filter(({ eligible, shot }) => eligible && !excluded.has(shot.id))
  const positions = new Set(included.flatMap(({ takes }) => takes.flatMap(take => take.keys.filter(key => !excluded.has(key)))))
  const first = plan.first_delivery
  const heading = t(first ? '分镜成果' : '未交付成果')
  const delivered = new Map((first ? [first, ...(plan.additions ?? [])] : []).flatMap(batch =>
    deliveryItems(batch).map(item => [item.shot_id, { ...batch, ...item }] as const)))
  const additions = included.filter(({ shot }) => !delivered.has(shot.id))
  const targets = new Set(additions.flatMap(({ shot }) => shot.item_ids.flatMap(id => [id, byItem.get(id)?.id])))
  const targetName = (id: string) => {
    const index = plan.structured_script.scenes.findIndex(scene => scene.id === id)
    return index >= 0 ? t('第 {{count}} 场', { count: index + 1 }) :
      [labels.get(id), byItem.get(id)?.items.find(item => item.id === id)?.text].join(' · ')
  }
  const selection = included.flatMap(({ shot, takes }) => {
    const [scene, ...others] = plan.structured_script.scenes.filter(row => row.items.some(item => shot.item_ids.includes(item.id)))
    const main = takes[0]
    if (!scene) return []
    const videos = takes.flatMap(take => take.videos).filter(row => positions.has(positionKey(row)))
    const stills = main.stills.filter(row => positions.has(positionKey(row)))
    if (videos.some(row =>
      !plan.video_models?.[scene.id] || !videoSourceReady(row, shot, images[shot.id]))) return []
    return [{ shot_id: shot.id, scene_id: scene.id, image_choices: images[shot.id], other_scene_ids: others.map(row => row.id),
      position_ids: [...stills, ...videos].map(row => row.position.position_id) }]
  })
  return <div aria-label={delivery ? undefined : heading} role={delivery ? undefined : 'region'}>
    {delivery && <p>{t('只交付正式镜头。候选、待答和在途任务留在方案，可在设计进度中继续处理。任务完成后不会自动加入画布。')}</p>}
    {delivery && [...plan.direction?.shared ?? [], ...plan.direction?.spaces ?? []].map((group, index) => {
      const scope = group.targets.filter(id => !('text' in group && plan.direction?.decisions?.[id]))
      const chosen = scope.filter(id => targets.has(id))
      if (!chosen.length) return null
      const omitted = scope.filter(id => !targets.has(id))
      return <div key={index}>
        {'text' in group ? [t('共同设计'), group.text].join(' · ') :
          [t('共享拍摄空间'), group.conflict && t('待核对'), group.layout, group.passage, group.visibility, group.audibility].filter(Boolean).join(' · ')}
        {' · '}{chosen.map(targetName).join('、')}
        {!!omitted.length && <> · {t('本批未纳入')} · {omitted.map(targetName).join('、')}</>}
      </div>
    })}
    {!delivery && <strong>{heading} · {t('整个方案')}</strong>}
    {delivery && plan.structured_script.scenes.map((scene, index) => {
      if (!delivery.includes(scene.id) || !scene.items.length ||
        shots.some(({ shot }) => scene.items.some(item => shot.item_ids.includes(item.id)))) return null
      return <div key={scene.id}>
        {t('第 {{count}} 场', { count: index + 1 })} · {t('缺少承担镜头')}
        <ScriptLink id={scene.items[0].id} plan={plan} locate={locate} />
      </div>
    })}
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
    {shots.map(({ shot, index, truncated, missing, review, eligible, takes, replaced }) => {
      if (truncated) return <p key={shot.id}>
        {t('跨场截断，暂不纳入。请缩小范围或另行授权扩大范围。')} · {t('第 {{count}} 镜', { count: index + 1 })}
        {shot.item_ids.map(id => <span key={id}> · {labels.get(id)} · {byItem.get(id)?.location} · {shot.source_ranges?.[id]?.scope}
          {' '}{shot.source_ranges?.[id]?.handoff}</span>)}
        {plan.direction?.spaces?.filter(space => shot.item_ids.some(id => space.targets.includes(byItem.get(id)?.id ?? '')))
          .map(space => <span key={space.targets[0]}> · {t('共享拍摄空间')} · {space.conflict && t('待核对')}
            {[space.layout, space.passage, space.visibility, space.audibility].filter(Boolean).join(' · ')}
          </span>)}
      </p>
      const scenes = [...new Set(shot.item_ids.map(id => labels.get(id)))]
      const receipt = delivered.get(shot.id)
      const checked = eligible && !excluded.has(shot.id)
      return <article key={shot.id}>
        {delivery && <>
          {missing.map((row, i) => <div key={i}>{t('等待前场分镜')} · {labels.get(row.source)} · {row.subject}</div>)}
          {review && <div>{t('待核对')}</div>}
          <Checkbox aria-label={t('纳入第 {{count}} 镜', { count: index + 1 })} disabled={!eligible}
            checked={checked} onChange={event => toggle([shot.id], event.target.checked)}>
            {t(!eligible ? '暂不纳入' : excluded.has(shot.id) ? '本批未选' : '可纳入')}
          </Checkbox>
        </>}
        <b>{scenes.join('、')} · {t('第 {{count}} 镜', { count: index + 1 })} · {shot.intent} · {
          takes[0].stills.length || takes[0].videos.length ? t('已规划') : t('仅设计，可继续安排制作')
        }</b> <ShotLink id={shot.id} plan={plan} locate={locate} />
        {delivery && checked && projectId && !receipt && !!shot.staging?.players?.length && <>
          {shot.picture && <div>{t('画面')} · {shot.picture}</div>}
          {shot.staging.audience && <div>{t('观众所知')} · {shot.staging.audience}</div>}
        </>}
        {delivery && checked && projectId && !receipt && shot.staging?.players?.map(player => {
          const choices = images[shot.id] ?? []
          const selected = (spanId?: string) => choices.find(row =>
            row.participant_id === player.participant_id && row.span_id === spanId)
          const current = selected()?.reference ?? player.reference
          return <fieldset key={player.participant_id} style={{ minWidth: 0 }}>
            <legend>{[t('本次用图'), player.alias, player.position, player.participant_id].filter(Boolean).join(' · ')}</legend>
            {[undefined, ...(player.spans ?? [])].map(span => {
              const choice = selected(span?.id)
              return <div key={span?.id ?? 'shot'}>
                {span && <strong>{span.action} · {span.start_seconds}–{span.end_seconds}{t('秒')}</strong>}
                <PlayerReference plan={plan} shot={shot} projectId={projectId}
                  player={{ ...player, reference: current }} delivery={{ changed: !!choice }}
                  span={span && { ...span, reference: choice?.reference ?? span.reference }}
                  set={reference => {
                    const next = choices.filter(row => row !== choice)
                    if (reference) next.push({ participant_id: player.participant_id, span_id: span?.id, reference })
                    setImages({ ...images, [shot.id]: next })
                  }} />
              </div>
            })}
          </fieldset>
        })}
        {first && !receipt && <div>{t('未加入画布')}</div>}
        {receipt && <div>
          {t('已交付')} · {t('修订')} {receipt.revision}
          {delivery && checked && projectId && (receipt.revision === plan.revision || typeof plan.renamed_canvas_revision === 'number'
            ? <ExistingShot revision={plan.renamed_canvas_revision ?? receipt.canvas_revision} receipt={receipt} projectId={projectId} />
            : <strong>{t('请核对原画布与方案差异')}</strong>)}
        </div>}
        {takes.map(({ stills, videos, keys, selected: official }, take) => {
          if (!stills.length && !videos.length) return null
          const label = take ? t(official ? '正式采用备选' : '备选拍法') + ' ' + take : t('主拍法')
          const count = keys.filter(key => positions.has(key)).length
          return <div key={take}>
            {delivery && keys.length > 0 && <Checkbox disabled={!checked} aria-label={t('纳入') + label}
              checked={count === keys.length} indeterminate={count > 0 && count < keys.length}
              onChange={event => toggle(keys, event.target.checked)}>{label}</Checkbox>}
            {stills.map((row, i) => <div key={positionKey(row)}>
              {delivery && <Checkbox disabled={!checked} aria-label={t('纳入图片位置 {{count}}', { count: i + 1 })}
                checked={positions.has(positionKey(row))} onChange={event => toggle([positionKey(row)], event.target.checked)} />}
              {t(purposes[row.position.purpose as keyof typeof purposes])} · {row.position.intent} · {
                !delivery && row.file_id ? [body(row), t('已指定素材'), row.file_id].join(' · ') :
                row.file_id ? [t('复用原件'), row.file_id, row.source].filter(Boolean).join(' · ') :
                  row.source || !imagePurpose(row.position.purpose)
                    ? [t('仅说明'), row.source || (row.position.purpose === 'external' && t('来源待补'))].filter(Boolean).join(' · ')
                    : <>{body(row)} · {t('待素材，请指定图片')}</>
              }
            </div>)}
            {videos.map((row, i) => {
              const condition = bridgeCondition(plan, videos[i - 1])
              const key = positionKey(row)
              const superseded = !take && replaced.has(row.position.position_id)
              return <div key={key}>
                {delivery && !take && <Checkbox disabled={!checked} aria-label={label + ' · ' + t('纳入视频位置 {{count}}', { count: i + 1 })}
                  checked={positions.has(key)} onChange={event => toggle([key], event.target.checked)} />}
                {superseded ? t('主拍法，已由备选替代') : label} · {t(row.position.purpose === 'segment' ? '视频片段' : '整镜视频')} · {
                  row.start_seconds}–{row.end_seconds} {t('秒')} · {body(row)}
                {delivery && <> · {row.model_id} · {t('生成')} {row.seconds} {t('秒')}</>}
                {condition && <> · {t(condition.bound ? '已指定素材' : '待素材')} · {t(condition.label)}</>}
                {!!row.image_inputs?.length && <> · {t('视频图片输入')} {row.image_inputs.length}</>}
                {delivery && row.image_inputs?.map((input, index) => <div key={index}>
                  {index + 1} · {t(({ reference: '参考图', subject: '主体', start_frame: '首帧', end_frame: '尾帧', key_frame: '关键帧' })[input.role])}
                  {' · '}{input.treatment} · {input.sources.map(source => source.participant_id).join('、')} · {input.file_id}
                </div>)}
                {delivery && !videoSourceReady(row, shot, images[shot.id]) &&
                  <> · {t('图片待核对')} · {t('请核对参与者、片段范围和原图处理')}</>}
                {' · '}{t('方案内暂不可提交制作')}
              </div>
            })}
          </div>
        })}
      </article>
    })}
    {delivery && (included.length ? <>
      <DeliveryInputs plan={plan} labels={labels} positions={positions} />
      <p role="status">{t('拟新增 {{count}} 镜', { count: additions.length })} · {t('制作位置')} {positions.size}</p>
      {selection.length === included.length && confirm?.(selection, { revision: plan.revision, scenes: delivery ?? [], excluded: [...excluded], images })}
    </> : <p role="status">{t(shots.some(row => row.eligible) ? '请选择要纳入的镜头' : '没有可独立交付的镜头，请回到文字分镜补充或核对。')}</p>)}
  </div>
}

/** 只按正文中的明确引用找共同输入。未选场的例外仍需展示，不能用共同文字覆盖。 */
function DeliveryInputs({ plan, labels, positions }: {
  plan: PlanRead; labels: Map<string, string>; positions: Set<string>
}) {
  const t = useUiText()
  const rows = plan.position_prompts?.flatMap(prompt => {
    const index = plan.shots?.findIndex(shot => shot.id === prompt.shot_id) ?? -1
    const shot = plan.shots?.[index]
    if (!shot) return []
    const designs = plan.shot_designs?.[shot.id] ?? []
    const input = expandPrompt(prompt.text, designs)
    return input.uses.length ? [{ prompt, index, shot, designs, input,
      included: positions.has(promptKey(prompt)) }] : []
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

/** 交付确认和只读影响预览使用同一套场次、分镜和位置规则。 */
export function deliveryShots(plan: PlanRead, delivery: string[] | undefined, t: ReturnType<typeof useUiText>) {
  const selected = new Set(plan.structured_script.scenes.filter(scene => delivery?.includes(scene.id))
    .flatMap(scene => scene.items.map(item => item.id)))
  const byItem = new Map(plan.structured_script.scenes.flatMap(scene => scene.items.map(item => [item.id, scene] as const)))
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
  const shots = (plan.shots ?? []).flatMap((shot, index) => {
    if (delivery && !shot.item_ids.some(id => selected.has(id))) return []
    const truncated = delivery && shot.item_ids.some(id => !selected.has(id))
    const missing = waits.filter(row => shot.item_ids.includes(row.target))
    // 遗漏条目的相邻镜只是补镜锚点，不应被当作冲突镜头。
    const blocked = delivery && plan.shot_issues?.some(issue =>
      issue.reason !== '缺少承担镜头' && (issue.shot_ids.includes(shot.id) || !issue.target))
    const review = shot.item_ids.some(id => pending?.has(id))
    const eligible = !truncated && !blocked && !missing.length && !review
    const stills = plan.still_positions?.filter(row => row.shot_id === shot.id) ?? []
    const main = plan.video_positions?.filter(row => row.shot_id === shot.id) ?? []
    const alternatives = plan.alternatives?.filter(row => row.positions[0]?.shot_id === shot.id) ?? []
    const replaced = new Set(alternatives.filter(alt => alt.selected).flatMap(alt => alt.source_ids))
    const takes = [
      { stills, videos: main, selected: false, keys: [...stills, ...main].map(positionKey) },
      ...alternatives.map(alt => ({ stills: [], videos: alt.positions, selected: alt.selected, keys: alt.positions.map(positionKey) })),
    ]
    return [{ shot, index, truncated, missing, review, blocked, eligible, takes, replaced }]
  })
  return { shots, labels, byItem }
}
