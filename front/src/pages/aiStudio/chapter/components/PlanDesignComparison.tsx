import { CastingLine, deliveredShot, deliveryCasting, invalidCast } from '../../DeliveryCasting'
import type { DeliveredAppearance } from '../../../../services/generated'
import { deliveryItems } from './deliveryItems'
import { ShotLink } from './PlanLocation'
import type { DesignFocus } from './designFocus'
import { DynamicReview } from './DynamicReview'
import type { Deliver } from './useDeliveryRequest'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { SegmentReview, type SegmentDecision } from './SegmentReview'
import { StructureReview } from './StructureReview'
import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import { Alert, Button, Checkbox } from 'antd'
import { ApiError, StudioChaptersService, StudioGenerationCanvasesService,
  type PromptReplacement, type PromptFillTarget, type VideoConfigChange, type DesignChoice, type DesignUpdateRequest, type CanvasRead, type PlanRead, type PlanShot, type ShotTiming, type ShotDesignCard, type ReferenceDesignField } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { describe } from '../../shotDesignText'
import { ShotStagingFields } from './ShotStagingFields'
import { ShotTimingReview } from './ShotBeats'
import { effective } from '../../generationCanvas/CanvasDesign'

type Translate = ReturnType<typeof useUiText>
type Selected = DesignUpdateRequest['selected']
type Key = Selected[string][number]
type Choices = NonNullable<DesignUpdateRequest["choices"]>
type Snapshot = { plan: PlanRead; canvas: CanvasRead; configs: VideoConfigChange[]; prompts: PromptFillTarget[] }
const configLabels: Record<string, string> = { model_id: '模型', seconds: '生成时长（秒）', resolution: '分辨率', ratio: '画幅', audio: '声音开关', mode: '模式', references: '规划参考' }

type ConfigAction = 'update' | 'keep' | 'adopt'

function ConfigReview({ items, disabled, save, withPrompts }: {
  withPrompts: boolean
  items: VideoConfigChange[]
  disabled: boolean
  save: (item: VideoConfigChange, action: ConfigAction) => void
}) {
  const t = useUiText()
  const kept = items.find(item => item.kept)
  const [target, setTarget] = useState(kept?.card_id ?? '')
  const [action, setAction] = useState<ConfigAction>()
  const [review, setReview] = useState(false)
  const item = items.length === 1 ? items[0] : items.find(candidate => candidate.card_id === target)
  const describeConfig = (values: Record<string, string>) => Object.entries(values)
    .map(([key, value]) => t(configLabels[key] ?? key) + ' · ' + (value || t('无'))).join('\n')
  if (kept && !review) return <p>{t('已保留当前配置')} · {kept.card_id}
    <Button onClick={() => setReview(true)}>{t('查看配置差异')}</Button></p>
  return <>
    {items.length > 1 && <select aria-label={t('本次制作目标')} disabled={disabled} value={target}
      onChange={e => { setTarget(e.target.value); setAction(undefined) }}>
      <option value="">{t('请选择本次制作目标')}</option>
      {items.map(candidate => <option key={candidate.card_id} value={candidate.card_id ?? ''}>{candidate.card_id}</option>)}
    </select>}
    {item && <>
      <p style={{ whiteSpace: 'pre-wrap' }}>{t('上次实际应用')} · {describeConfig(item.previous)}</p>
      <TextComparison compact title={t('生成卡配置')} beforeLabel={t('当前画布')} afterLabel={t('当前方案')}
        state={{ before: describeConfig(item.actual), after: describeConfig(item.proposed) }} />
      {item.reason && <p>{t(item.reason)}</p>}
      {item.selectable ? <>
        <select aria-label={t('整卡取舍')} disabled={disabled} value={action ?? ''}
          onChange={e => setAction(e.target.value === 'keep' ? 'keep' : e.target.value === 'adopt' ? 'adopt' : undefined)}>
          <option value="">{t('暂缓')}</option>
          <option value="keep">{t('保留当前配置')}</option>
          <option value="adopt">{t('采用新配置')}</option>
        </select>
        {action && <p style={{ whiteSpace: 'pre-wrap' }}>{t('最终预览')} · {describeConfig(action === 'keep' ? item.actual : item.proposed)}</p>}
        <Button disabled={disabled || !action || (withPrompts && action === 'keep')} onClick={() => action && save(item, action)}>{t(withPrompts ? '确认配置和选中正文' : '确认整卡取舍')}</Button>
      </> : !item.reason && <Button disabled={disabled} onClick={() => save(item, 'update')}>{t(withPrompts ? '确认配置和选中正文' : '更新生成卡配置')}</Button>}
    </>}
  </>
}

function fieldValue(field: ReferenceDesignField | undefined, t: Translate) {
  const value = field?.document?.segments?.map(segment => {
    if (segment.kind === 'text') return segment.text
    const source = segment.source
    return '【' + t('引用') + ' ' + [source.canvas_id, source.card_id, source.port_id, source.position, source.object_id].filter(v => v !== null && v !== undefined).join('/') + '】'
  }).join('') ?? field?.text ?? ''
  return [value, field?.source_locator && t('来源') + ' · ' + field.source_locator,
    field?.purpose === 'constraint' && t('约束'), field?.purpose === 'background' && t('背景'),
    field?.authorship === 'model' && t('模型提取')].filter(Boolean).join('\n')
}

function scope(shot: PlanShot, items: Map<string, string>) {
  return shot.item_ids.map(id => [items.get(id) || id,
    shot.source_ranges?.[id]?.scope, shot.source_ranges?.[id]?.handoff].filter(Boolean).join(' · ')).join('\n')
}

type Arrangement = { invalid?: boolean; appearances: DeliveredAppearance[]; shot: PlanShot; timing?: ShotTiming | null }

function arrangement({ shot, timing, appearances, invalid }: Arrangement) {
  const references = appearances.map(row => [row.casting, row.reference_file_id, row.reference_note])
  return JSON.stringify([shot.beats, timing, shot.staging, shot.source_ranges, references, !!invalid])
}

function ArrangementPreview({ value: { shot, timing, appearances, invalid }, plan }: { value: Arrangement; plan: PlanRead }) {
  const t = useUiText()
  return <>
    {invalid && <p>{t('选角失效，请重新选择')}</p>}
    {appearances.map((row, i) => <div key={i} style={{ overflowWrap: 'anywhere' }}>
      {row.casting && <CastingLine value={row.casting} />}
      {row.reference_file_id && !row.casting?.photo && [row.name, row.reference_note, row.reference_file_id].filter(Boolean).join(' · ')}
    </div>)}
    <ShotTimingReview beats={shot.beats} timing={timing} />
    {shot.item_ids.map(id => <div key={id}>{describe(shot.source_ranges?.[id])}</div>)}
    <ShotStagingFields plan={plan} shot={shot} />
  </>
}

/** 筛选只定位整组，不能改变同一选角、剧本条目或转交物的关联范围。 */
function linkedChanges(groups: ReturnType<typeof comparisons>) {
  type Item = Extract<typeof groups[number], { rows: unknown }>
  let batches: Item[][] = []
  for (const group of groups) {
    if (!('rows' in group) || arrangement(group.before) === arrangement(group.after)) continue
    const related = batches.filter(batch => batch.some(item => item.links.some(link => group.links.includes(link))))
    batches = [...batches.filter(batch => !related.includes(batch)), [...related.flat(), group]]
  }
  return batches
}

/** 仅对照交付写入的各项设计。配对按回执定位，移卡和修订号不参与内容判定。 */
function comparisons({ plan, canvas }: Snapshot, t: Translate) {
  const first = plan.first_delivery
  const doc = canvas.document
  const fixed = doc.fixed_source
  if (!first || first.canvas_id !== canvas.id || fixed?.shooting_plan_id !== plan.id) return []
  const items = new Map(plan.structured_script.scenes.flatMap(scene => scene.items.map(item => [item.id, item.text] as const)))
  const seen = new Set<string>()
  return [first, ...(plan.additions ?? [])].flatMap(batch =>
    deliveryItems(batch).filter(item => {
      if (seen.has(item.card_id)) return false
      seen.add(item.card_id)
      return true
    }).map(item => {
      const basis = fixed.shot_basis?.[item.card_id]
      const source = plan.shots?.find(row => row.id === item.shot_id)
      const shot = source && deliveredShot(source, 'image_choices' in item ? item.image_choices : undefined)
      const card = doc.cards?.find((row): row is ShotDesignCard => row.type === 'direction.shot' && row.id === item.card_id)
      const location = { id: item.card_id, revision: batch.revision, name: card?.name || item.shot_id }
      if (!basis || basis.shot.id !== item.shot_id || basis.scene.id !== item.scene_id ||
          !shot || card?.shot_id !== shot.id) return location

      // 首交与补镜各自固定加入时的值。已更新的字段按最近一次实际应用值核对。
      const applied = plan.applied_designs?.[item.card_id]
      const old = basis.shot
      const appearances = basis.appearances ?? []
      let invalid = false
      const castLinks: string[] = []
      const proposedUses = appearances.map(row => {
        const use = plan.production_objects?.find(obj => obj.id === row.object_id)?.uses.find(position =>
          (position.item_id ?? null) === row.item_id && (position.participant_id ?? null) === row.participant_id)
        if (!use || (use.item_id && !shot.item_ids.includes(use.item_id))) return row
        const design = plan.object_designs?.find(d => d.scene_id === use.scene_id && d.object_id === row.object_id)
        if (design?.choice?.method === 'exclude' || design?.choice?.method === 'defer') return row
        const player = shot.staging?.players?.find(p => p.participant_id === row.participant_id)
        if (invalidCast(plan, use)) invalid = true
        const casting = deliveryCasting(plan, use, !!player?.reference)
        const before = row.casting
        if (before && casting && before.scope !== 'action' && casting.scope !== 'action' &&
          before.character_id === casting.character_id &&
          before.actor_id !== casting.actor_id) {
          if (before.scope === 'scene' || casting.scope === 'scene') {
            castLinks.push(JSON.stringify(['scene', use.scene_id, row.participant_id, casting.character_id]))
          } else castLinks.push('plan:' + casting.character_id)
        }
        const inherit = !player?.reference && !casting?.omitted && !use.review_reason && (!use.look_id || use.look_id === design?.look_id)
        return { ...row, casting,
          reference_file_id: casting?.photo?.file_id ?? (inherit ? design?.reference_file_id ?? null : null),
          reference_note: casting?.photo?.purpose ?? (inherit ? design?.reference_note ?? '' : '') }
      })
      const previous = basis.designs.find(row => row.part === 'camera' && row.target === item.scene_id)
      const current = plan.shot_designs?.[shot.id]?.find(row => row.part === 'camera' && row.target === item.scene_id)
      const camera = plan.direction?.camera?.[item.scene_id]
      const original = [previous && (!previous.status || previous.status === 'here') && previous.content.text, old.technique].filter(Boolean).join('\n')
      const proposed = [(!current?.status || current.status === 'here') && camera?.text, shot.technique].filter(Boolean).join('\n')
      const cameraLayers = effective(doc, card, 'cinematography', t)
      const live = cameraLayers
        .map(([name, value]) => name === t('本镜安排') ? value : name + ' · ' + value).join('\n')
      const moved = scope(old, items) !== scope(shot, items) || JSON.stringify(old.item_ids) !== JSON.stringify(shot.item_ids)
      const kept = plan.kept_designs?.[item.card_id]
      const row = (key: Key | undefined, label: string, initial: string, next: string, actual: string, changed = false, local = false, protectedField = false) => {
        const base = (key && applied?.[key]) ?? initial
        const samePlan = base === next && !changed
        const reason = samePlan
          ? !local && actual === base ? '' : t('仅画布改，保留画布调整')
          : !local && actual === base ? t('仅方案改，画布仍沿用原值')
            : !local && actual === next && !changed ? t('双方相同，无需重复写入') : t('双方不同，需要核对')
        const conflict = !protectedField && !moved && !local && !changed && !samePlan && actual !== base && actual !== next ? key : undefined
        const record = conflict && kept?.[conflict]
        const retained = record && record.base === base && record.actual === actual && record.proposed === next &&
          (record.source ?? undefined) === (key === 'camera' ? current?.source : undefined)
        return { key, label, base, next, actual, reason: retained ? t('已保留画布') : reason, initial, conflict, retained,
          update: !protectedField && !moved && !local && !changed && !samePlan && actual === base ? key : undefined }
      }
      const plain = (field?: ReferenceDesignField) => !field || (!field.document && !field.extraction_context && !field.extraction_reason &&
        (field.text ? field.authorship === 'user' : !field.authorship || field.authorship === 'unknown') &&
        !field.source_locator && (!field.purpose || field.purpose === 'design'))
      const props = [old.staging, shot.staging].flatMap(stage => stage?.transfer ? ['prop:' + stage.transfer.prop] : [])
      return { ...location, scene: basis.scene_number, before: { appearances, shot: old, timing: basis.timing },
        after: { invalid, appearances: proposedUses, shot, timing: plan.shot_timing?.[shot.id] }, links: [...old.item_ids.concat(shot.item_ids).map(id => 'item:' + id), ...props, ...castLinks],
        rows: [
        row('camera', t('摄影与拍法'), original, proposed, live, previous?.source !== current?.source && original === proposed,
          !!card.design_exceptions?.cinematography || cameraLayers.length > (card.design_requirements?.cinematography ? 1 : 0)),
        row('intent', t('创作意图'), old.intent, shot.intent, fieldValue(card.narrative_role, t), false, false, !plain(card.narrative_role)),
        row('picture', t('画面'), old.picture ?? '', shot.picture ?? '', fieldValue(card.visible_result, t), false, false, !plain(card.visible_result)),
        row('sound', t('声音'), old.sound ?? '', shot.sound ?? '', fieldValue(card.sound, t), false, false, !plain(card.sound)),
        row('duration', t('预计时长'), old.duration + ' 秒', shot.duration + ' 秒', fieldValue(card.estimated_duration, t), false, false, !plain(card.estimated_duration)),
        ...(moved ? [row(undefined, t('剧本范围'), scope(old, items), scope(shot, items), scope(old, items), true)] : []),
      ] }
    }))
}

// 核对候选实际使用的卡、素材和镜头设计。其他卡的备注、排布和修订号不参与取舍。
function promptBasis(snapshot: Snapshot, id: string, t: Translate) {
  const target = snapshot.prompts.find(item => item.card_id === id)
  if (!target) return
  const doc = snapshot.canvas.document
  const card = doc.cards?.find(item => item.id === id)
  const owner = doc.cards?.find((item): item is ShotDesignCard => item.id === target.shot_card_id && item.type === 'direction.shot')
  if (!card || !('input_bindings' in card) || !owner) return
  const sources = card.input_bindings?.map(input => doc.cards?.find(item => item.id === input.source.card_id))
  const group = comparisons(snapshot, t).find(item => item.id === owner.id)
  return JSON.stringify([target, card, sources, owner.design_exceptions, owner.design_requirements,
    owner.productions?.filter(link => link.model_card_id === id), doc.dynamic_requirements?.[owner.shot_id ?? ''],
    doc.design_requirements, doc.input_order?.[id], group && 'rows' in group && group.rows,
    snapshot.plan.position_prompts?.find(item => item.position_id === target.position_id && item.shot_id === owner.shot_id)])
}

/** 比较单项及完整配套组，不能把旧勾选带到扩大后的组。 */
function designBasis(snapshot: Snapshot, t: Translate) {
  const groups = comparisons(snapshot, t)
  const values = new Map<string, string>()
  for (const group of groups) {
    if (!('rows' in group)) continue
    for (const row of group.rows) {
      if (row.key && (row.update || row.conflict)) values.set(group.id + '/' + row.key,
        JSON.stringify([row, group.before.shot.item_ids, group.before.shot.source_ranges, group.after.shot.source_ranges]))
    }
  }
  for (const batch of linkedChanges(groups)) {
    const basis = JSON.stringify(batch.map(item => [item.id, item.before, item.after, item.links]))
    for (const item of batch) values.set(item.id + '/continuity', basis)
  }
  return values
}

type Previous = Record<string, { before: string; after: string }>
type ComparisonProps = {
  recheck: () => Promise<void>
  owner: string | null
  pausedInputs?: MutableRefObject<string[]>
  locate: (focus: DesignFocus) => void
  deliver: Deliver
  recordAddition: (receipt: NonNullable<PlanRead['first_delivery']>) => void
  plan: PlanRead; projectId: string; editToken: string; disabled: boolean
}

// 接管后仅保留只读对照。新凭据必须重读双方现值并重新取舍。
export function PlanDesignComparison(props: ComparisonProps) {
  const [previous, setPrevious] = useState<Previous>({})
  return <Comparison key={props.editToken} {...props} previous={previous} setPrevious={setPrevious} />
}

function Comparison({ owner, locate, plan, projectId, editToken, deliver, disabled: blocked, recordAddition,
  pausedInputs, recheck, previous, setPrevious }: ComparisonProps & {
  previous: Previous
  setPrevious: (value: Previous) => void
}) {
  const t = useUiText()
  const [result, setResult] = useState<Snapshot | 'loading' | 'failed'>()
  const [selected, setSelected] = useState<Selected>({})
  const [choices, setChoices] = useState<Choices>({})
  const choose = (id: string, key: Key, choice?: DesignChoice) => {
    const fields = { ...choices[id] }
    if (choice) fields[key] = choice
    else delete fields[key]
    setChoices({ ...choices, [id]: fields })
  }
  const [part, setPart] = useState('')
  const [scene, setScene] = useState('')
  const [shot, setShot] = useState('')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  // 只保存主体和方案范围内的原操作号，不存正文或编辑凭据。重开只读核实，绝不自动重送。
  const storageKey = 'increment:' + owner
  const pendingId = () => {
    try { return owner ? localStorage.getItem(storageKey) : '' } catch { return '' }
  }
  const [pendingIdValue, setPendingId] = useState(pendingId)
  const disabled = blocked || (pendingIdValue !== null && !saving)
  const [verified, setVerified] = useState('')
  const clearRequest = (id: string) => {
    if (pendingId() === id) localStorage.removeItem(storageKey)
    setPendingId(pendingId())
  }
  const submitOnce = async <T extends { canvas_id: string },>(send: (id: string) => Promise<{ data?: T | null }>) => {
    const prior = pendingId()
    if (prior !== null) {
      setPendingId(prior)
      throw new Error(t('请先核实原增量结果'))
    }
    const id = crypto.randomUUID()
    localStorage.setItem(storageKey, id)
    setPendingId(id)
    setVerified('')
    try {
      const response = await send(id)
      if (response.data?.canvas_id === plan.first_delivery?.canvas_id) clearRequest(id)
      return response
    } catch (error) {
      if (error instanceof ApiError && [400, 403, 404, 409, 422].includes(error.status) && error.body?.code === error.status) clearRequest(id)
      throw error
    }
  }
  const verify = async () => {
    if (!pendingIdValue) return
    setSaving(true)
    try {
      const { data: receipt } = await StudioChaptersService.getIncrementReceipt({
        chapterId: plan.chapter_id, planId: plan.id, projectId, requestId: pendingIdValue,
      })
      if (!receipt || receipt.canvas_id !== plan.first_delivery?.canvas_id) {
        setVerified(t('尚未查到原增量结果，请稍后再核实'))
        return
      }
      clearRequest(pendingIdValue)
      setVerified(t('已核实原增量结果') + ' · ' + receipt.canvas_revision + ' · ' + receipt.canvas_id)
      setFeedback('')
      setResult(undefined)
    } catch (error) {
      setVerified(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }
  const [replacements, setReplacements] = useState<Record<string, PromptReplacement>>({})
  // 失权后编辑控件会隐藏。保留手写文字供复制，不携带取舍或提交权限。
  useEffect(() => {
    if (!pausedInputs) return
    const texts = [
      ...Object.values(choices).flatMap(items => Object.values(items).map(choice => choice.text)),
      ...Object.values(replacements).map(choice => choice.text),
    ].filter((text): text is string => !!text)
    if (texts.length) pausedInputs.current = texts
  }, [pausedInputs, choices, replacements])
  const selectedPrompts = Object.values(replacements)
  const [promptConflict, setPromptConflict] = useState<{ before: string; after: string }>()
  const retryBasis = useRef<Snapshot | undefined>(undefined)
  const load = async (stale?: Snapshot) => {
    retryBasis.current = stale
    if (!stale || result === 'failed') setResult('loading')
    try {
      if (stale) await recheck()
      const [latest, canvas] = await Promise.all([
        StudioChaptersService.getShootingPlan({ planId: plan.id, chapterId: plan.chapter_id }),
        StudioGenerationCanvasesService.canvasGet({ canvasId: plan.first_delivery!.canvas_id, projectId }),
      ])
      if (!latest.data || !canvas.data) throw new Error()
      const review = latest.data.video_positions?.length
        ? (await StudioChaptersService.reviewVideoConfig({ planId: plan.id, chapterId: plan.chapter_id, projectId })).data
        : { revision: latest.data.revision, canvas_id: canvas.data.id, canvas_revision: canvas.data.revision, changes: [] }
      if (review?.revision !== latest.data.revision || review.canvas_id !== canvas.data.id ||
          review.canvas_revision !== canvas.data.revision) throw new Error()
      const prompts = latest.data.position_prompts?.length
        ? (await StudioChaptersService.reviewPrompt({ planId: plan.id, chapterId: plan.chapter_id, projectId })).data
        : { ...review, targets: [] }
      if (prompts?.revision !== latest.data.revision || prompts.canvas_id !== canvas.data.id ||
          prompts.canvas_revision !== canvas.data.revision) throw new Error()
      const next = { plan: latest.data, canvas: canvas.data, configs: review.changes, prompts: prompts.targets }
      const drafts: typeof previous = {}
      const valid: typeof replacements = {}
      const checked: Selected = {}
      const retained: Choices = {}
      if (stale) {
        const before = designBasis(stale, t)
        const after = designBasis(next, t)
        const same = (id: string, key: string) => before.has(id + '/' + key) && before.get(id + '/' + key) === after.get(id + '/' + key)
        for (const [id, keys] of Object.entries(selected)) {
          const fields = keys.filter(key => same(id, key))
          if (fields.length) checked[id] = fields
        }
        for (const [id, items] of Object.entries(choices)) {
          const entries = Object.entries(items).filter(([key]) => same(id, key))
          if (entries.length) retained[id] = Object.fromEntries(entries)
        }
        for (const choice of selectedPrompts) {
          const id = choice.card_id
          const item = stale.prompts.find(target => target.card_id === id)
          const basis = promptBasis(stale, id, t)
          if (basis && basis === promptBasis(next, id, t)) valid[id] = choice
          else if (item) drafts[id] = { before: item.current ?? '', after: choice.text ?? item.text }
        }
      }
      if (stale) setPrevious(drafts)
      setPromptConflict(undefined)
      setReplacements(valid)
      setChoices(retained)
      setSelected(checked)
      retryBasis.current = undefined
      setResult(next)
    } catch {
      setResult('failed')
    }
  }
  const data = typeof result === 'object' && result
  const refreshConflict = async (error: unknown) => {
    if (data && error instanceof ApiError && error.status === 409) await load(data)
  }
  const groups = data ? comparisons(data, t) : []
  const changedSegments = data && Object.values(data.canvas.document.fixed_source?.shot_basis ?? {}).some(basis =>
    basis.video_positions?.some(row => row.approach_id === basis.shot.id &&
      !data.plan.video_positions?.some(v => v.shot_id === row.shot_id && v.position.position_id === row.position.position_id)))
  const batches = linkedChanges(groups)
  const matches = (group: typeof groups[number]) => (!shot || group.id === shot) &&
    (!scene || ('scene' in group && String(group.scene) === scene))
  const visible = batches.filter(batch => (!part || part === 'continuity') && batch.some(matches))
  const decisions = groups.flatMap(group => 'rows' in group
    ? group.rows.filter(row => row.update || row.conflict).map(row => ({ group, row })) : [])
  const fields = { ...selected }
  for (const [id, items] of Object.entries(choices)) {
    const keys = Object.keys(items) as Key[]
    if (keys.length) fields[id] = [...(fields[id] ?? []), ...keys]
  }
  const invalid = Object.values(choices).some(items => Object.values(items).some(item => item.action === 'custom' && !item.text?.trim()))
  const chosen = (id: string) => !!selected[id]?.includes('continuity')
  const count = decisions.filter(({ group, row }) => row.key && fields[group.id]?.includes(row.key)).length +
    batches.filter(batch => chosen(batch[0].id)).length
  const pending = decisions.filter(({ group, row }) => !row.retained && row.key && !fields[group.id]?.includes(row.key)).length +
    batches.filter(batch => !chosen(batch[0].id)).length
  const positions = new Map<string, VideoConfigChange[]>()
  for (const item of data ? data.configs : []) {
    const key = item.shot_card_id + '/' + item.position_id
    positions.set(key, [...(positions.get(key) ?? []), item])
  }
  const configs = [...positions.values()]
  const shownConfigs = configs.filter(([item]) => (!part || part === 'config') &&
    groups.some(group => group.id === item.shot_card_id && matches(group)))
  const addGroup = async (shots: PlanShot[], resegment?: SegmentDecision) => {
    if (!data || disabled || saving || count) return
    const [first, ...additional] = shots.map(shot => {
      const [scene_id, ...other_scene_ids] = data.plan.structured_script.scenes.filter(scene =>
        scene.items.some(item => shot.item_ids.includes(item.id))).map(scene => scene.id)
      const position_ids = resegment ? data.plan.video_positions?.filter(row => row.shot_id === shot.id).map(row => row.position.position_id) : []
      return { shot_id: shot.id, scene_id, other_scene_ids, position_ids }
    })
    setSaving(true)
    setFeedback('')
    try {
      const receipt = await deliver({ revision: data.plan.revision, basis_version: data.plan.basis_version,
        reviewed_canvas_revision: data.canvas.revision, resegment, ...first, additional })
      if (!receipt) return
      if (receipt.canvas_id !== data.canvas.id) throw new Error(t('请重新打开方案核对交付结果'))
      recordAddition(receipt)
    } catch (cause) {
      setFeedback(apiErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }
  const updateConfig = async (item: VideoConfigChange, action: ConfigAction) => {
    const cardId = item.card_id
    if (!cardId) return
    if (!data || disabled || saving || count) return
    setSaving(true)
    setFeedback('')
    try {
      const { data: receipt } = await submitOnce(request_id => StudioChaptersService.applyVideoConfig({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: { request_id, edit_token: editToken, revision: data.plan.revision, basis_version: data.plan.basis_version,
          canvas_revision: data.canvas.revision, card_id: cardId, action, decision_revision: item.decision_revision, prompts: selectedPrompts },
      }))
      const result = action === 'keep' ? receipt?.kept : receipt?.applied
      if (!receipt || receipt.canvas_id !== data.canvas.id || result?.card_id !== cardId ||
          selectedPrompts.some(choice => choice.action !== 'keep' && !receipt.prompts?.includes(choice.card_id))) throw new Error()
      setFeedback(t(action === 'keep' ? '已保存取舍' : '已更新生成卡配置') + ' · ' + result.position_id)
      await load()
    } catch (error) {
      await refreshConflict(error)
      setFeedback(error instanceof ApiError && error.status === 409 ? apiErrorMessage(error) : t('未能确认更新结果，请重新查看设计差异'))
    } finally {
      setSaving(false)
    }
  }
  const shownPrompts = data ? data.prompts.filter(item => (!part || part === 'prompt') &&
    groups.some(group => group.id === item.shot_card_id && matches(group))) : []
  const replacePrompts = async () => {
    if (!data || disabled || saving || count || !selectedPrompts.length) return
    setSaving(true)
    setFeedback('')
    try {
      const { data: receipt } = await submitOnce(request_id => StudioChaptersService.replacePrompts({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: { request_id, edit_token: editToken, revision: data.plan.revision, basis_version: data.plan.basis_version,
          canvas_revision: data.canvas.revision, choices: selectedPrompts },
      }))
      if (!receipt || receipt.canvas_id !== data.canvas.id) throw new Error()
      setFeedback([receipt.applied.length && t('已更新') + ' · ' + receipt.applied.join('、'),
        receipt.kept.length && t('已保留画布') + ' · ' + receipt.kept.join('、')].filter(Boolean).join(' / '))
      await load()
    } catch (error) {
      await refreshConflict(error)
      setFeedback(apiErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }
  const fillPrompt = async (item: PromptFillTarget) => {
    if (!data || item.blocked || disabled || saving || count) return
    setSaving(true)
    setFeedback('')
    try {
      const { data: receipt } = await submitOnce(request_id => StudioChaptersService.applyPrompt({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: { request_id, edit_token: editToken, revision: data.plan.revision, basis_version: data.plan.basis_version,
          canvas_revision: data.canvas.revision, card_id: item.card_id, position_id: item.position_id },
      }))
      if (!receipt || receipt.canvas_id !== data.canvas.id || receipt.card_id !== item.card_id) throw new Error()
      setFeedback(t('已补入正文') + ' · ' + item.position_id)
      await load()
    } catch (error) {
      const latest = await StudioGenerationCanvasesService.canvasGet({ canvasId: data.canvas.id, projectId }).catch(() => undefined)
      const card = latest?.data?.document.cards?.find(c => c.id === item.card_id)
      if (card && 'prompt' in card && card.prompt?.segments?.length) {
        const before = card.prompt.segments.map(segment => {
          if (segment.kind === 'text') return segment.text
          if (segment.kind === 'reference') return '[' + segment.binding_id + ']'
          if (segment.kind === 'instruction') return '[' + segment.command + ']'
          return '[' + segment.requirement_id + ']'
        }).join('')
        setPromptConflict({ before, after: item.text })
      }
      setFeedback(error instanceof ApiError && error.status === 409 ? apiErrorMessage(error) : t('未能确认更新结果，请重新查看设计差异'))
    } finally {
      setSaving(false)
    }
  }
  const filtered = shownPrompts.length + shownConfigs.length + visible.length + decisions.filter(({ group, row }) => matches(group) && (!part || row.key === part)).length
  const submit = async () => {
    if (!data || !count || invalid || saving || disabled) return
    setSaving(true)
    setFeedback('')
    try {
      const { data: receipt } = await submitOnce(request_id => StudioChaptersService.applyPlanDesign({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: { request_id, edit_token: editToken, revision: data.plan.revision, basis_version: data.plan.basis_version,
          canvas_revision: data.canvas.revision, selected: fields, choices },
      }))
      if (!receipt || receipt.canvas_id !== data.canvas.id) throw new Error()
      const kept: string[] = []
      const labels = groups.flatMap(group => 'rows' in group ? group.rows.flatMap(row => {
        const key = row.update ?? row.conflict
        if (!key) return []
        const label = group.name + ' · ' + row.label
        if (receipt.applied[group.id]?.includes(key)) return [label]
        if (receipt.kept?.[group.id]?.includes(key)) kept.push(label + ' · ' + t('已保留画布'))
        return []
      }) : [])
      for (const batch of batches) {
        if (batch.every(item => receipt.applied[item.id]?.includes('continuity')))
          labels.push(t('配套声画') + ' · ' + batch.map(item => item.name).join('、'))
      }
      const updated = labels.length ? t('已更新') + ' · ' + labels.join('、') : ''
      setFeedback([updated, ...kept].filter(Boolean).join(' / ') || t('没有差异'))
      await load()
    } catch (error) {
      await refreshConflict(error)
      setFeedback(t('未能确认更新结果，请重新查看设计差异'))
    } finally {
      setSaving(false)
    }
  }
  return <>
    {pendingIdValue !== null && !saving && <Alert type="warning" message={t('请先核实原增量结果')}
      action={<Button disabled={!pendingIdValue} onClick={verify}>{t('核实原增量结果')}</Button>} />}
    {verified && <p role="status">{verified}</p>}
    {data ? <Button disabled={saving} onClick={() => { setResult(undefined); setPrevious({}); setFeedback(''); setPart(''); setShot(''); setScene('') }}>{t('收起设计差异')}</Button>
      : <Button disabled={result === 'loading'} onClick={() => load(result === 'failed' ? retryBasis.current : undefined)}>{t(result === 'loading' ? '正在读取设计' : '查看设计差异')}</Button>}
    {result === 'failed' && <Alert type="error" message={t('读取失败，请重新查看设计差异')} />}
    {data && <section aria-label={t('设计差异')} style={{ overflowWrap: 'anywhere' }}>
      <DynamicReview projectId={projectId} plan={data.plan} canvas={data.canvas} disabled={disabled || saving || !!count || !!selectedPrompts.length}
        save={async choice => {
          setSaving(true)
          setFeedback('')
          try {
            const { data: receipt } = await submitOnce(request_id => StudioChaptersService.applyDynamic({
              chapterId: plan.chapter_id, projectId, planId: plan.id,
              requestBody: { request_id, edit_token: editToken, revision: data.plan.revision, basis_version: data.plan.basis_version,
                canvas_revision: data.canvas.revision, ...choice },
            }))
            if (receipt?.canvas_id !== data.canvas.id) throw new Error()
            setFeedback(t('已更新') + ' · ' + receipt.text)
            await load()
          } catch (error) {
            await refreshConflict(error)
            setFeedback(apiErrorMessage(error))
          } finally {
            setSaving(false)
          }
        }} />
      <SegmentReview plan={data.plan} canvas={data.canvas} confirm={disabled ? undefined : addGroup} disabled={saving || !!count || !!selectedPrompts.length} />
      <StructureReview plan={data.plan} canvas={data.canvas} confirm={disabled ? undefined : addGroup} disabled={saving || !!count || !!selectedPrompts.length} />
      <p>{t('首次交付')} · {data.plan.first_delivery?.revision} · {data.plan.first_delivery?.basis_version}</p>
      <p>{t('已保存方案')} · {data.plan.revision} · {t('当前画布')} · {data.canvas.revision}</p>
      {(!groups.length || groups.some(group => !('rows' in group))) ? <p>{t('无法核实部分镜头的交付对应')}</p>
        : !changedSegments && !data.prompts.length && !configs.length && !batches.length && groups.every(group => 'rows' in group && group.rows.every(row => !row.reason)) && <p>{t('没有差异')}</p>}
      <select aria-label={t('筛选专业')} value={part} onChange={event => setPart(event.target.value)}>
        <option value="">{t('全部专业')}</option>
        {Object.entries({ camera: '摄影与拍法', intent: '创作意图', picture: '画面', sound: '声音', duration: '预计时长', continuity: '配套声画', config: '生成卡配置', prompt: '生成卡正文' })
          .map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
      </select>
      <select aria-label={t('筛选场次')} value={scene} onChange={event => setScene(event.target.value)}>
        <option value="">{t('全部场次')}</option>
        {[...new Set(groups.flatMap(group => 'scene' in group ? [group.scene] : []))].map(n =>
          <option key={n} value={n}>{t('第 {{count}} 场', { count: n })}</option>)}
      </select>
      <select aria-label={t('筛选镜头')} value={shot} onChange={event => setShot(event.target.value)} style={{ maxWidth: '100%' }}>
        <option value="">{t('全部镜头')}</option>
        {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
      </select>
      <p>{t('总计')} {decisions.length + batches.length + configs.length + data.prompts.length} · {t('筛选结果')} {filtered} · {t('已选')} {count + selectedPrompts.length} · {t('未决')} {pending + data.prompts.filter(item => !item.retained && !replacements[item.card_id]).length + configs.filter(items => !items.some(item => item.kept)).length}</p>
      {promptConflict && <TextComparison compact title={t('补入正文')} beforeLabel={t('当前画布')}
        afterLabel={t('当前方案')} state={promptConflict} />}
      {shownPrompts.map(item => {
        const group = groups.find(g => g.id === item.shot_card_id)
        const key = item.card_id
        const choice = replacements[key]
        const refs = item.references.map(ref => '[' + ref.file_id + ']').join('')
        const choosePrompt = (action?: PromptReplacement['action'], text?: string) => {
          const next = { ...replacements }
          if (action) next[key] = { card_id: key, position_id: item.position_id, action, text }
          else delete next[key]
          setReplacements(next)
        }
        if (typeof item.current === 'string') return <article key={key}>
          <strong>{group?.name} · {item.position_id} · {key}</strong>
          {previous[key] && <TextComparison compact title={t('原依据')} beforeLabel={t('发起时正文')} afterLabel={t('候选全文')}
            state={previous[key]} />}
          <p>{item.retained ? t('已保留画布') : t('双方不同，需要核对')}</p>
          {group && 'rows' in group && group.rows.filter(row => row.actual || row.next).map(row =>
            <p key={row.label}>{row.label} · {row.actual}{row.actual !== row.next && ' → ' + row.next}</p>)}
          <TextComparison compact title={t('生成卡正文')} beforeLabel={t('当前画布')} afterLabel={t('当前方案')}
            state={{ before: item.current, after: item.text + refs }} />
          {item.blocked && <p>{t(item.blocked)}</p>}
          {!disabled && <fieldset style={{ minWidth: 0 }} disabled={saving || !!count || !!promptConflict}>
            <Button aria-pressed={choice?.action === 'keep'} onClick={() => choosePrompt('keep')}>{t('保留当前全文')}</Button>
            {!item.blocked && <>
              <Button aria-pressed={choice?.action === 'adopt'} onClick={() => choosePrompt('adopt')}>{t('采用候选全文')}</Button>
              <Button aria-pressed={choice?.action === 'edit'} onClick={() => choosePrompt('edit', choice?.text ?? item.text)}>{t('编辑候选全文')}</Button>
            </>}
            {choice && <Button onClick={() => choosePrompt()}>{t('暂缓')}</Button>}
            {choice?.action === 'edit' && <textarea aria-label={t('编辑候选全文')} value={choice.text ?? ''}
              onChange={event => choosePrompt('edit', event.target.value)} />}
          </fieldset>}
        </article>
        return <article key={item.card_id}>
          <strong>{group?.name} · {t('空白生成卡')} · {item.position_id}</strong>
          <p>{item.card_id}</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{item.text}</p>
          {item.references.map((ref, index) => <p key={index}>{index + 1} · {ref.participant_id} · {ref.purpose} · {ref.file_id}</p>)}
          {item.blocked ? <p>{t(item.blocked)}</p> :
            <Button disabled={disabled || saving || !!selectedPrompts.length || !!count || !!promptConflict} onClick={() => fillPrompt(item)}>{t('补入正文')}</Button>}
        </article>
      })}
      {!!selectedPrompts.length && !disabled && <>
        <strong>{t('本次确认')} · {selectedPrompts.length}</strong>
        {selectedPrompts.map(choice => {
          const item = data.prompts.find(target => target.card_id === choice.card_id)!
          const refs = item.references.map(ref => '[' + ref.file_id + ']').join('')
          return <p key={choice.card_id} style={{ whiteSpace: 'pre-wrap' }}>{choice.position_id} · {choice.card_id} · {
            choice.action === 'keep' ? t('保留当前全文') + ' · ' + item.current : t('采用候选全文') + ' · ' + (choice.text ?? item.text) + refs}</p>
        })}
        <Button disabled={saving} onClick={() => setReplacements({})}>{t('取消正文选择')}</Button>
        <Button loading={saving} disabled={!!count || selectedPrompts.some(c => c.action === 'edit' && !c.text?.trim())}
          onClick={replacePrompts}>{t('确认选中正文')}</Button>
      </>}
      {shownConfigs.map(items => <article key={items[0].shot_card_id + '/' + items[0].position_id}>
        <strong>{groups.find(group => group.id === items[0].shot_card_id)?.name} · {t('生成卡配置')} · {items[0].position_id}</strong>
        <ConfigReview key={JSON.stringify(items)} items={items} withPrompts={!!selectedPrompts.length} disabled={disabled || saving || !!count ||
          selectedPrompts.some(c => c.action === 'edit' && !c.text?.trim())} save={updateConfig} />
      </article>)}
      {visible.map(batch => <article key={batch[0].id}>
        <strong>{t('配套声画')} · {batch.map(item => item.name).join('、')}</strong>
        <p>{t('同一选角的人选变更、同一剧本条目或交接物的声画安排必须一起采用。')}</p>
        {batch.map(item => <details key={item.id} open>
          <summary>{t('第 {{count}} 场', { count: item.scene })} · {item.name}</summary>
          <strong>{chosen(item.id) ? t('当前画布') : t('当前画布 · 暂时保留')}</strong><ArrangementPreview plan={data.plan} value={item.before} />
          <strong>{chosen(item.id) ? t('当前方案 · 最终预览') : t('当前方案')}</strong><ArrangementPreview plan={data.plan} value={item.after} />
        </details>)}
        {batch.some(item => item.before.shot.duration !== item.after.shot.duration || item.after.timing?.issues?.length ||
          JSON.stringify(item.before.shot.item_ids) !== JSON.stringify(item.after.shot.item_ids))
          ? <p>{t('请先核对配套镜头的剧本范围与时长')}</p>
          : !disabled && <Checkbox checked={chosen(batch[0].id)} disabled={saving || !!selectedPrompts.length || batch.some(item => item.after.invalid)} onChange={event => {
          const next = { ...selected }
          for (const { id } of batch) {
            const keys = next[id] ?? []
            next[id] = event.target.checked ? [...keys, 'continuity'] : keys.filter(key => key !== 'continuity')
            if (!next[id].length) delete next[id]
          }
          setSelected(next)
        }}>{t('一起采用配套声画')}</Checkbox>}
      </article>)}
      {groups.filter(group => matches(group) && part !== 'continuity').map(group => <article key={group.id}>
        <strong>{group.name} · {t('加入时方案版本')} {group.revision}</strong>
        {'rows' in group ? <>
          <span> · {t('第 {{count}} 场', { count: group.scene })}</span>
          <ShotLink plan={plan} locate={locate} id={group.after.shot.id} />
          {group.rows.filter(row => !part || row.key === part).map(row => {
            const key = row.conflict
            const choice = key && choices[group.id]?.[key]
            const preview = choice?.action === 'custom' ? choice.text : choice?.action === 'adopt' ? row.next : row.actual
            return <details key={row.label} open={!!row.reason && !row.retained}>
            <summary>{row.label} · {row.reason || t('未改')}</summary>
            {row.initial !== row.base && <p style={{ whiteSpace: 'pre-wrap' }}>{t('加入时')} · {row.initial || t('空')}</p>}
            <TextComparison compact title={row.label} beforeLabel={t('上次实际应用')} afterLabel={t('当前方案')}
              state={{ before: row.base, after: row.next }} />
            <p style={{ whiteSpace: 'pre-wrap' }}>{t('当前画布')} · {row.actual || t('空')}</p>
            {key && !disabled && <>
              <select aria-label={t('冲突取舍')} disabled={saving || !!selectedPrompts.length} value={choice?.action ?? ''}
                onChange={event => {
                  const action = event.target.value as DesignChoice['action'] | ''
                  choose(group.id, key, action ? { action, ...(action === 'custom' ? { text: row.actual } : {}) } : undefined)
                }}>
                <option value="">{t('暂缓')}</option>
                <option value="keep">{t('保留画布')}</option>
                <option value="adopt">{t('采用方案')}</option>
                <option value="custom">{t('自定义')}</option>
              </select>
              {choice?.action === 'custom' && <textarea aria-label={t('自定义内容')} disabled={saving}
                value={choice.text ?? ''} onChange={event => choose(group.id, key, { action: 'custom', text: event.target.value })} />}
              <p style={{ whiteSpace: 'pre-wrap' }}>{t('最终预览')} · {preview || t('空')}</p>
            </>}
            {row.update && !disabled && <Checkbox disabled={saving || !!selectedPrompts.length} checked={selected[group.id]?.includes(row.update) ?? false}
              onChange={event => {
                const key = row.update!
                const fields = selected[group.id] ?? []
                const next = { ...selected, [group.id]: event.target.checked ? [...fields, key] : fields.filter(k => k !== key) }
                if (!next[group.id].length) delete next[group.id]
                setSelected(next)
              }}>{t('采用方案')} · {group.name} · {row.label}</Checkbox>}
          </details>
          })}
        </> : <p>{t('无法核实')}</p>}
      </article>)}
      {!!count && !disabled && <p>{t('本次确认')} · {[
        ...decisions.filter(({ group, row }) => row.key && fields[group.id]?.includes(row.key))
          .map(({ group, row }) => group.name + ' · ' + row.label),
        ...batches.filter(batch => chosen(batch[0].id)).map(batch => t('配套声画') + ' · ' + batch.map(item => item.name).join('、')),
      ].join('、')}</p>}
      {!!count && !disabled && <Button disabled={invalid} loading={saving} onClick={submit}>{t('更新画布')}</Button>}
      {feedback && <p role="status">{feedback}</p>}
    </section>}
  </>
}
