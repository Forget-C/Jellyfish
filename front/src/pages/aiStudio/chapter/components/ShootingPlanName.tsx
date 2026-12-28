import { PlanDefaultCasting, type DefaultRows } from './PlanDefaultCasting'
import { PlanVideo } from './PlanVideo'
import { confirmPlanDiscard } from './confirmPlanDiscard'
import { usePlanEditor } from './usePlanEditor'
import { planDraftKey, usePlanDraft } from './planDraft'
import { ShootingTiming } from './ShootingTiming'
import { prefill, textFields } from './planRequirements'
import { RequirementsComparison } from './RequirementsComparison'
import { Alert, Button, Input, Space } from 'antd'
import { useEffect, useLayoutEffect, useState } from 'react'
import { ApiError, FilmService, StudioChaptersService, type PlanVideoSelection, type ObjectReview, type DirectionRequest, type ChapterRead, type ProjectRead, type PlanRequirements, type SharedLook, type ManualObject, type ObjectDecision, type ObjectDesign, type ParticipantArrangement, type PlanDirection, type PlanShot, type ApplyDesign, type ActorPhotoChoice, type PlanSave, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

export type ShotChange = Pick<PlanSave, 'write_prompt' | 'plan_alternative' | 'choose_alternative' | 'corrections' | 'plan_still' | 'plan_video' | 'adopt_structure' | 'adopt_draft' | 'merge_shots' | 'split_shot' | 'add_shot' | 'edit_shot' | 'move_shot' | 'confirm_original' | 'shot_position' | 'delete_shot'>

/** 一次统一更新共享图源，每个目标仍须独立核对位置、用途、顺序和人选差异。 */
function matchesLookPhotos(data: PlanRead, choice: NonNullable<PlanSave['look_photo']>, revision: number) {
  const { photo, update, bring } = choice
  if (update && data.revision !== revision + 1) return false
  const uses = data.production_objects?.filter(obj => !update || obj.id === update.object_id).flatMap(obj => obj.uses)
  return [choice, ...(update?.additional ?? [])].every(target => {
    const use = uses?.find(row => row.scene_id === target.scene_id &&
      row.item_id === target.item_id && row.participant_id === target.participant_id)
    if (!use || use.look_photo_unavailable || (bring && use.look_id !== bring.id)) return false
    if (target.retain && (!use.look_retained || use.look_actor?.id !== target.retain.actual_actor_id)) return false
    if (!!use.no_look_photo !== !!choice.no_look_photo) return false
    const actual = use.look_photo
    const details = 'photo' in target ? target.photo : target
    return actual?.borrowed === photo?.borrowed && actual?.character_id === photo?.character_id &&
      actual?.look_id === photo?.look_id && actual?.look_image_id === photo?.look_image_id &&
      actual?.file_id === photo?.file_id && actual?.purpose === details?.purpose && actual?.order === details?.order
  })
}

/** 断网后独立重读也要核对完整列表，不能将另一编辑者的同修订写入视为成功。 */
function expectedShots(before: PlanShot[], change: ShotChange) {
  const rows = [...before]
  const target = change.split_shot?.shot_id ?? change.edit_shot?.id ?? change.move_shot ?? change.delete_shot
  const index = target ? rows.findIndex(row => row.id === target) : rows.length
  if (index < 0) return null
  const previous = target ? rows.splice(index, 1)[0] : undefined
  const incoming = change.add_shot ?? change.edit_shot ?? previous
  if (change.split_shot) rows.splice(index, 0, ...change.split_shot.parts)
  else if (!change.delete_shot && incoming) rows.splice(change.shot_position ? change.shot_position - 1 : index, 0, incoming)
  return rows.map(row => row.beats?.length === 0 ? { ...row, beats: undefined } : row)
}

// 保存回执与提交稿按字段比较，服务端可按契约次序返回对象属性。列表顺序仍有意义。
function decisionText(value: unknown) {
  return JSON.stringify(value, (_, part) =>
    part && typeof part === 'object' && !Array.isArray(part)
      ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]]))
      : part)
}

/** 新建时分配一次编号。未知回执先查同一目标，避免在断网后另建。 */
export function usePlanName(chapter: ChapterRead, initial?: PlanRead, scenes: PlanRead['structured_script']['scenes'] = [], project?: ProjectRead) {
  const t = useUiText()
  const { id: chapterId, project_id: projectId } = chapter
  const version = initial?.basis_version ?? chapter.basis_version
  const [planId] = useState(() => initial?.id ?? crypto.randomUUID())
  const [key] = useState(() => planDraftKey(chapter, planId))
  const { restored, failed, persist } = usePlanDraft<{
    revision: number; name: string; order: string[]; requirements: PlanRequirements
  }>(key && key + 'settings', input =>
    typeof input?.name === 'string' && Number.isInteger(input.revision) &&
    Array.isArray(input.order) && input.order.every(id => scenes.some(scene => scene.id === id)) &&
    !!input.requirements && Object.entries(input.requirements).every(([field, value]) =>
      field === 'timings' ? !!value && typeof value === 'object' && Object.values(value).every(row =>
        row && typeof row === 'object' && typeof row.pace === 'string') : value === null || typeof value === 'string'))
  const [outdated, setOutdated] = useState(restored && restored.revision !== initial?.revision ? restored : undefined)
  const resume = outdated ? undefined : restored
  const [reviewing, setReviewing] = useState(!!resume)
  const [latestTask, setLatestTask] = useState<string>()
  const [initialVideo, setInitialVideo] = useState<PlanVideoSelection>()
  const [castingRows, setCastingRows] = useState<DefaultRows>()
  const [plan, setPlan] = useState(initial)
  const ownership = usePlanEditor(chapterId, planId, key, !!plan)
  const { writable, editToken } = ownership
  const [defaultName] = useState(() => t('拍摄方案'))
  const [name, setName] = useState(resume?.name ?? initial?.name ?? defaultName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [defaultOrder] = useState(() => scenes.map(scene => scene.id))
  const [shootingOrder, setOrder] = useState(resume?.order ?? initial?.shooting_order ?? defaultOrder)
  const setShootingOrder = (order: string[]) => { setOrder(order); setError('') }
  const matchesOrder = (order: string[]) => order.length === shootingOrder.length &&
    order.every((id, index) => shootingOrder[index] === id)
  const [defaults] = useState(() => initial?.requirements ?? prefill(project))
  const [requirements, setRequirements] = useState(resume?.requirements ?? defaults)
  const update = (key: keyof PlanRequirements, value: string | PlanRequirements['timings']) => {
    setRequirements({ ...requirements, [key]: value })
    setError('')
  }
  const matches = (other: PlanRequirements, expected = requirements) => {
    const timings = expected.timings ?? {}
    return Object.entries(expected).every(([key, value]) => key === 'timings'
      ? Object.keys(timings).length === Object.keys(other.timings ?? {}).length &&
        Object.entries(timings).every(([id, row]) => {
          const actual = other.timings?.[id]
          return actual && row.target === actual.target && row.exact === actual.exact && row.pace === actual.pace
        })
      : value === other[key as keyof PlanRequirements])
  }
  const changed = !matches(plan?.requirements ?? defaults) ||
    name.trim() !== (plan?.name ?? defaultName) || !matchesOrder(plan?.shooting_order ?? defaultOrder)
  // 刷新找回的输入先核对，避免打开页面就把本机文字写成正式要求。
  useLayoutEffect(() => {
    if (ownership.paused && changed) setReviewing(true)
    if (outdated || !plan || !writable) return
    persist(changed ? { revision: plan.revision, name, order: shootingOrder, requirements } : undefined)
    if (!changed) setReviewing(false)
  }, [outdated, plan, changed, name, shootingOrder, requirements, persist, ownership.paused, writable])
  const save = async ({ localCast, planCast, lookPhoto, actorPhoto, sceneCharacter, application, video, shot, check, addition, direction, taskId, excludeStoryChange, arrangement, design, look, decision, review }: {
    localCast?: PlanSave["local_cast"]; planCast?: PlanSave['plan_cast']; lookPhoto?: PlanSave["look_photo"]; actorPhoto?: ActorPhotoChoice; sceneCharacter?: PlanSave['scene_character']; application?: ApplyDesign; video?: PlanVideoSelection; shot?: ShotChange; check?: ObjectReview; look?: SharedLook; decision?: ObjectDecision; design?: ObjectDesign; addition?: ManualObject; direction?: PlanDirection; taskId?: string; excludeStoryChange?: boolean; arrangement?: ParticipantArrangement; review?: { value: PlanRequirements; latest: PlanRequirements }
  } = {}, revision = plan?.revision ?? 0) => {
    if (((localCast || planCast || sceneCharacter || actorPhoto || lookPhoto) && (changed || reviewing)) || !writable || busy || !name.trim() || (reviewing && (application || shot || check || addition || direction || arrangement || design || look || decision))) return false
    setBusy(true)
    setError('')
    const scope = { chapterId, planId }
    const videoSelection = plan ? video : initialVideo
    const selected = plan ? [] : Object.entries(castingRows ?? {}).filter(([, row]) => row.basis && !row.skipped && shootingOrder.includes(row.scene_id))
    const projectDefaults = selected.length ? Object.fromEntries(selected.map(([id, row]) => [id, row.basis!])) : undefined
    const requestBody = { project_defaults: projectDefaults, local_cast: localCast, plan_cast: planCast, scene_character: sceneCharacter, video_selection: videoSelection, edit_token: editToken, name: name.trim(), revision, basis_version: version, shooting_order: shootingOrder,
      // 旧方案可能没有要求。单独选模、核对对象或保存镜头不能顺带采用项目预填值。
      requirements: actorPhoto || localCast || planCast || lookPhoto || sceneCharacter || application || shot || video || check ? plan?.requirements : review?.value ?? requirements, expected_project_requirements: review?.latest, ...shot, apply_design: application, shared_look: look, object_review: check, object_decision: decision, object_design: design, add_object: addition, direction, direction_task_id: taskId, exclude_story_change: excludeStoryChange, look_photo: lookPhoto, actor_photo: actorPhoto, arrangement }
    try {
      const { data } = await StudioChaptersService.saveShootingPlan({ ...scope, requestBody }).catch(async cause => {
        if (check) throw cause
        if (cause instanceof ApiError && cause.status < 500) throw cause
        const receipt = await StudioChaptersService.getShootingPlan(scope)
        if (receipt.data?.name !== requestBody.name || !matchesOrder(receipt.data.shooting_order) ||
          receipt.data.revision !== requestBody.revision + 1) throw cause
        return receipt
      })
      if (!data || (actorPhoto || localCast || planCast || lookPhoto || sceneCharacter || application || shot || video || check ? decisionText(data.requirements) !== decisionText(plan?.requirements)
        : !data.requirements || !matches(data.requirements, review?.value ?? requirements))) throw new Error(t('保存失败'))
      if (selected.some(([id, row]) => !data.production_objects?.some(obj => obj.uses.some(use =>
        use.participant_id === id && use.from_project_default && use.character_id === row.default_id)))) throw new Error(t('保存失败'))
      if (application) {
        const row = data.shot_designs?.[application.shot_id]?.find(item => item.source === application.source)
        if (!row || row.changed || row.status !== application.status || row.note !== application.note ||
          row.other_id !== (application.other_id ?? null) ||
          data.shots?.find(item => item.id === application.shot_id)?.technique !== application.technique)
          throw new Error(t('保存失败'))
      }
      if (shot?.write_prompt) {
        const target = shot.write_prompt
        if (data.revision !== revision + 1 || !data.position_prompts?.some(row => row.shot_id === target.shot_id && row.approach_id === target.approach_id &&
          row.position_id === target.position_id && row.purpose === target.purpose && row.text === target.text &&
          decisionText(row.references ?? []) === decisionText(target.references ?? [])))
          throw new Error(t('保存失败'))
      } else if (shot?.plan_still) {
        const target = shot.plan_still
        const saved = data.still_positions?.find(row => row.shot_id === target.shot_id &&
          row.position.position_id === target.position.position_id)
        if (decisionText(saved) !== decisionText(target) || decisionText(data.shots) !== decisionText(plan?.shots))
          throw new Error(t('保存失败'))
      } else if (shot?.plan_alternative || shot?.choose_alternative) {
        const id = shot.plan_alternative?.positions[0].approach_id ?? shot.choose_alternative?.approach_id
        const saved = data.alternatives?.find(row => row.positions[0].approach_id === id)
        if (!saved || saved.selected !== (shot.choose_alternative?.selected ?? false)
          || (shot.plan_alternative && decisionText(saved) !== decisionText({ ...shot.plan_alternative, selected: false }))
          || decisionText(data.video_positions) !== decisionText(plan?.video_positions)
          || decisionText(data.shots) !== decisionText(plan?.shots)) throw new Error(t('保存失败'))
      } else if (shot?.plan_video) {
        const saved = data.video_positions?.filter(row => row.shot_id === shot.plan_video?.[0].shot_id)
        // 已交付位置改变范围后，服务端为新段分配独立编号并留下拆分来源。
        const expected = shot.plan_video.map((row, i) => {
          const key = row.position.position_id
          const next = saved?.[i]?.position.position_id
          if (!plan?.first_delivery || !next || key === next || !plan.video_positions?.some(v =>
            v.shot_id === row.shot_id && v.position.position_id === key)) return row
          const segment = row.segment
          return { ...row, position: { ...row.position, position_id: next }, segment: segment && {
            ...segment, sources: [...new Set([...(segment.sources ?? []), key])],
            bridge: segment.bridge?.kind === 'last_frame' ? { ...segment.bridge, position_id: next } : segment.bridge,
          } }
        })
        if (decisionText(saved) !== decisionText(expected)) throw new Error(t('保存失败'))
      } else if (shot?.adopt_structure) {
        if (!plan || data.revision !== plan.revision + 1) throw new Error(t('保存失败'))
      } else if (shot?.merge_shots) {
        const { first, second, id, technique } = shot.merge_shots
        const expected = [...(plan?.shots ?? [])]
        const index = expected.findIndex(row => row.id === first)
        const merged = data.shots?.[index]
        const record = data.shot_merges?.find(row => row.child === id)
        if (!merged || merged.id !== id || merged.technique !== technique || expected[index + 1]?.id !== second ||
            decisionText(record?.originals) !== decisionText(expected.splice(index, 2, merged)) ||
            decisionText(data.shots) !== decisionText(expected)) throw new Error(t('保存失败'))
      } else if (shot?.corrections) {
        const { task_ids, action, reason } = shot.corrections
        const expected = (plan?.shots ?? []).map(row => ({ ...row }))
        for (const taskId of task_ids) {
          const task = (await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })).data
          const meta = task?.metadata
          if (meta?.choice?.action !== action || meta.choice.reason !== (reason ?? '')) throw new Error(t('保存失败'))
          if (action !== 'adopt') continue
          const row = expected.find(item => item.id === meta.inspected_shots[0])
          if (!row || data.adopted_drafts?.[taskId]?.[0] !== row.id) throw new Error(t('保存失败'))
          const field = meta.inspection === 'sound' ? 'sound' : 'picture'
          row[field] = task?.result?.shots[0][field]
        }
        if (decisionText(expected) !== decisionText(data.shots)) throw new Error(t('保存失败'))
      } else if (shot?.adopt_draft) {
        const ids = data.adopted_drafts?.[shot.adopt_draft]?.filter(Boolean)
        const appended = data.shots?.slice(plan?.shots?.length ?? 0).map(row => row.id)
        const previous = plan?.shots?.find(row => row.id === ids?.[0])
        if (ids?.length === 1 && previous) {
          const updated = data.shots?.find(row => row.id === previous.id)
          const field = updated?.sound !== previous.sound ? 'sound' : 'picture'
          const expected = plan?.shots?.map(row => row.id === previous.id ? { ...row, [field]: updated?.[field] } : row)
          if (!updated?.[field]?.startsWith(previous[field] || '') || updated[field] === previous[field] ||
            decisionText(expected) !== decisionText(data.shots)) throw new Error(t('保存失败'))
        } else if (!ids?.length || decisionText(ids) !== decisionText(appended)) throw new Error(t('保存失败'))
      } else if (shot && decisionText(data.shots) !== decisionText(expectedShots(plan?.shots ?? [], shot))) {
        throw new Error(t('保存失败'))
      }
      if (videoSelection && data.structured_script.scenes.some(scene =>
        (!videoSelection.scene_id || videoSelection.scene_id === scene.id) &&
        data.video_models?.[scene.id] !== videoSelection.model_id)) throw new Error(t('保存失败'))
      if (addition && !data.production_objects?.some(obj => obj.source === 'manual' && obj.source_id === addition.id)) {
        throw new Error(t('保存失败'))
      }
      const brought = lookPhoto?.bring
      if (brought && (data.revision !== revision + 1 || !data.shared_looks?.some(row =>
        row.id === brought.id && row.object_id === brought.object_id && row.name === brought.name.trim() &&
        row.description === brought.description.trim()))) throw new Error(t('保存失败'))
      if (lookPhoto && !matchesLookPhotos(data, lookPhoto, revision)) throw new Error(t('保存失败'))
      if (localCast) {
        const use = data.production_objects?.flatMap(row => row.uses).find(row =>
          row.scene_id === localCast.scene_id && row.participant_id === localCast.participant_id &&
          row.item_id === localCast.item_id)
        const actual = localCast.scope === 'scene' ? use?.scene_cast : use?.action_cast
        if (!use || data.revision !== revision + 1 || (localCast.inherit ? !!actual :
          actual?.character_id !== localCast.character_id || actual.actor_id !== localCast.actor_id)) throw new Error(t('保存失败'))
      }
      if (planCast && (data.revision !== revision + 1 ||
        (data.plan_cast?.[planCast.character_id]?.id ?? null) !== planCast.actor_id)) throw new Error(t('保存失败'))
      if (actorPhoto && !data.production_objects?.some(obj => obj.uses.some(use =>
        use.scene_id === actorPhoto.scene_id && use.item_id === actorPhoto.item_id &&
        use.participant_id === actorPhoto.participant_id && !use.photo_unavailable &&
        use.actor_photo?.borrowed === actorPhoto.photo?.borrowed && use.actor_photo?.actor_id === actorPhoto.photo?.actor_id && use.actor_photo?.image_id === actorPhoto.photo?.image_id &&
        use.actor_photo?.file_id === actorPhoto.photo?.file_id && use.actor_photo?.purpose === actorPhoto.photo?.purpose))) {
        throw new Error(t('保存失败'))
      }
      if (sceneCharacter && !data.production_objects?.some(obj => obj.uses.some(use =>
        use.scene_id === sceneCharacter.scene_id && use.participant_id === sceneCharacter.participant_id &&
        use.item_id === sceneCharacter.item_id && use.character_id === sceneCharacter.character_id))) {
        throw new Error(t('保存失败'))
      }
      if (arrangement && !data.production_objects?.some(obj => obj.uses.some(use =>
        use.scene_id === arrangement.scene_id && use.participant_id === arrangement.participant_id &&
        use.item_id === arrangement.item_id && use.position === arrangement.position &&
        !!use.separate_medium === !!arrangement.separate_medium &&
        (!arrangement.modes ? !use.modes : use.modes?.length === arrangement.modes.length &&
          arrangement.modes.every(mode => use.modes?.includes(mode))) &&
        use.state === arrangement.state && (use.look_id ?? null) === (arrangement.look_id ?? null) && use.separate === arrangement.separate))) {
        throw new Error(t('保存失败'))
      }
      if (look && !data.shared_looks?.some(row => row.id === look.id && row.object_id === look.object_id &&
        row.name === look.name && row.description === look.description)) throw new Error(t('保存失败'))
      if (decision && !decision.object_ids.every(id => data.object_designs?.some(row =>
        row.scene_id === decision.scene_id && row.object_id === id &&
        row.choice?.method === decision.choice.method && row.choice.part_of === decision.choice.part_of))) {
        throw new Error(t('保存失败'))
      }
      if (design) {
        const saved = data.object_designs?.find(row => row.object_id === design.object_id && row.scene_id === design.scene_id)
        const expected = { ...design }
        delete expected.look_id
        delete expected.variation
        delete expected.reference_note
        delete expected.reference_file_id
        if (saved?.choice || design.look_id || design.variation || design.reference_note || design.total || design.members.length || design.purposes.length || design.relations.length
          ? saved?.look_id !== design.look_id || saved?.variation !== design.variation || (saved?.reference_note ?? '') !== (design.reference_note ?? '') ||
            (saved?.reference_file_id ?? null) !== (design.reference_file_id ?? null) ||
            JSON.stringify(saved, (key, value) => ['choice', 'look_id', 'variation', 'reference_note', 'reference_file_id'].includes(key) ? undefined : value) !== JSON.stringify(expected) : saved) throw new Error(t('保存失败'))
      }
      if (direction) {
        const actual = data.direction?.decisions ?? {}
        const expected = direction.decisions ?? {}
        const reasons = data.direction?.reasons ?? {}
        const acting = data.direction?.performance ?? {}
        if (Object.keys(acting).length !== Object.keys(direction.performance ?? {}).length ||
          Object.entries(direction.performance ?? {}).some(([key, text]) => acting[key] !== text)) throw new Error(t('保存失败'))
        const camera = data.direction?.camera ?? {}
        if (Object.keys(camera).length !== Object.keys(direction.camera ?? {}).length ||
          Object.entries(direction.camera ?? {}).some(([id, row]) => row.text !== camera[id]?.text || row.video_ratio !== camera[id]?.video_ratio)) {
          throw new Error(t('摄影方向保存不完整'))
        }
        const art = data.direction?.art ?? {}
        const editing = data.direction?.editing ?? {}
        if (Object.keys(editing).length !== Object.keys(direction.editing ?? {}).length ||
          Object.entries(direction.editing ?? {}).some(([id, row]) =>
            Object.entries(row).some(([key, text]) => editing[id]?.[key as keyof typeof row] !== text))) throw new Error(t('保存失败'))
        const sound = data.direction?.sound ?? {}
        if (Object.keys(sound).length !== Object.keys(direction.sound ?? {}).length ||
          Object.entries(direction.sound ?? {}).some(([id, row]) =>
            Object.entries(row).some(([key, text]) => sound[id]?.[key as keyof typeof row] !== text)) ||
          Object.keys(art).length !== Object.keys(direction.art ?? {}).length ||
          Object.entries(direction.art ?? {}).some(([id, row]) => row.text !== art[id]?.text || row.place_id !== art[id]?.place_id) ||
          direction.statement !== data.direction?.statement ||
          decisionText(direction.cues ?? {}) !== decisionText(data.direction?.cues ?? {}) ||
          decisionText(direction.carry ?? []) !== decisionText(data.direction?.carry ?? []) ||
          decisionText(direction.continuity ?? []) !== decisionText(data.direction?.continuity ?? []) ||
          decisionText(direction.blocking ?? {}) !== decisionText(data.direction?.blocking ?? {}) ||
          decisionText(direction.spaces ?? []) !== decisionText(data.direction?.spaces ?? []) ||
          decisionText(direction.shared ?? []) !== decisionText(data.direction?.shared ?? []) ||
          Object.keys(reasons).length !== Object.keys(direction.reasons ?? {}).length ||
          Object.entries(direction.reasons ?? {}).some(([key, text]) => reasons[key] !== text) ||
          Object.keys(actual).length !== Object.keys(expected).length ||
          Object.entries(expected).some(([key, text]) => actual[key] !== text)) throw new Error(t('保存失败'))
      }
      if (review) {
        const saved = data.requirements
        setRequirements(current => {
          const next = { ...saved }
          for (const field of Object.keys(current) as Array<keyof PlanRequirements>) {
            if (current[field] !== requirements[field]) Object.assign(next, { [field]: current[field] })
          }
          return next
        })
      }
      setReviewing(false)
      setPlan(data)
      return true
    } catch (cause) {
      if (review) throw cause
      setError(apiErrorMessage(cause))
      return false
    }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (!writable || reviewing || !changed || busy || error || !name.trim()) return
    const timer = window.setTimeout(() => void save(), 350)
    return () => window.clearTimeout(timer)
  })
  return {
    recordAddition: (receipt: NonNullable<PlanRead['first_delivery']>) => setPlan(current => {
      if (!current || current.id !== receipt.plan_id) return current
      if (!current.first_delivery) return { ...current, first_delivery: receipt }
      const prior = [current.first_delivery, ...current.additions ?? []]
      if (prior.some(row => row.canvas_revision === receipt.canvas_revision)) return current
      return { ...current, additions: [...(current.additions ?? []), receipt] }
    }),
    applyDesign: (application: ApplyDesign) => save({ application }),
    savePrompt: (write_prompt: NonNullable<ShotChange['write_prompt']>, offset: number) =>
      save({ shot: { write_prompt } }, (plan?.revision ?? 0) + offset),
    changeShot: (shot: ShotChange) => save({ shot }),
    reviewObjects: (check: ObjectReview) => save({ check }),
    decide: (decision: ObjectDecision) => save({ decision }),
    ownership,
    saveLook: (look: SharedLook) => save({ look }),
    saveDesign: (design: ObjectDesign) => save({ design }),
    saveLookPhoto: (lookPhoto: PlanSave['look_photo'], revision?: number) => save({ lookPhoto }, revision),
    saveLocalCast: (localCast: NonNullable<PlanSave["local_cast"]>) => save({ localCast }),
    saveCast: (planCast: NonNullable<PlanSave['plan_cast']>) => save({ planCast }),
    savePhoto: (actorPhoto: ActorPhotoChoice) => save({ actorPhoto }),
    saveCharacter: (sceneCharacter: NonNullable<PlanSave['scene_character']>) => save({ sceneCharacter }),
    arrange: (value: ParticipantArrangement) => save({ arrangement: value }),
    latestTask, key, plan, busy, changed, reviewing, risk: changed && (!plan || failed || !!outdated), addObject: (addition: ManualObject) => save({ addition }),
    adopt: (direction: PlanDirection, taskId?: string, excludeStoryChange?: boolean) => save({ direction, taskId, excludeStoryChange }), shootingOrder, setShootingOrder,
    async startDirection(target: string, requestId: string, redo: boolean, options?: { storyboardOperationId?: string; promptCorrection?: DirectionRequest['prompt_correction']; promptReview?: DirectionRequest['prompt_review']; writing?: DirectionRequest['writing']; carry?: PlanDirection['carry']; waitForScene?: string; structure?: DirectionRequest['structure']; shotReview?: DirectionRequest['shot_review']; storyboard?: boolean; objectQuestion?: DirectionRequest['object_question']; revealCheck?: boolean; coordinateFrom?: string; collaboration?: 'combined' | 'split'; blocking?: boolean; editing?: boolean; sound?: boolean; artPlace?: string; camera?: boolean; performance?: boolean; suggestion?: string }) {
      if (!writable || (!plan && !await save())) return
      if (options?.carry && (!plan || !await save({ direction: { ...plan.direction, carry: options.carry } }))) return
      const revision = (plan?.revision ?? 1) + (options?.carry ? 1 : 0)
      const { data } = await StudioChaptersService.generatePlanDirection({
        chapterId, planId, requestBody: { edit_token: editToken, target, revision, redo, request_id: requestId,
          storyboard_operation_id: options?.storyboardOperationId, prompt_correction: options?.promptCorrection, prompt_review: options?.promptReview, writing: options?.writing, wait_for_scene: options?.waitForScene, structure: options?.structure, shot_review: options?.shotReview, storyboard: options?.storyboard, object_question: options?.objectQuestion, reveal_check: options?.revealCheck, coordinate_from: options?.coordinateFrom, collaboration: options?.collaboration, blocking: options?.blocking, editing: options?.editing, sound: options?.sound, art_place: options?.artPlace, camera: options?.camera, performance: options?.performance, suggestion: options?.suggestion },
      })
      if (data) setLatestTask(data.task_id)
      return data && { taskId: data.task_id, revision, reused: data.reused }
    },
    editor: <Space direction="vertical" style={{ width: '100%', marginBlock: 12 }}>
      <Space wrap>
        <label>{t('方案名称')} <Input style={{ width: 195 }} value={name} maxLength={128}
          onChange={event => { setName(event.target.value); setError('') }} /></label>
        <Button type="primary" disabled={!name.trim() || (!!plan && !changed)} loading={busy}
          onClick={() => void save()}>{t('保存方案')}</Button>
        <span role="status">{busy ? t('保存中…') : !name.trim() ? t('请输入方案名称')
          : error ? t('保存未确认，请核对正式稿')
          : changed && (failed || outdated) ? t('名称、要求或顺序无法暂存，请立即保存')
          : changed && reviewing ? t('本机暂存，核对后保存')
          : changed && plan ? t('已暂存到本机，尚未保存') : changed ? t('未保存') : plan ? t('方案已保存') : t('尚未创建拍摄方案。')}</span>
      </Space>
      {!plan && <PlanDefaultCasting projectId={projectId} chapterId={chapterId} scenes={scenes} order={shootingOrder}
        disabled={busy || !writable} rows={castingRows} change={setCastingRows} />}
      <PlanVideo plan={plan} initial={initialVideo} disabled={!writable || busy || reviewing || (changed && !!plan)}
        choose={video => { if (plan) void save({ video }); else setInitialVideo(video) }} />
      {outdated && <details>
        <summary>{t('方案已在别处更新，展开复制旧输入')}</summary>
        <p>{outdated.name}</p>
        {textFields.map(([field, label]) => <p key={field}>{t(label)} · {outdated.requirements[field]}</p>)}
        <p>{[outdated.requirements.visual_style, outdated.requirements.video_ratio,
          outdated.requirements.style_reference, outdated.requirements.target_video_model].filter(Boolean).join(' · ')}</p>
        <p>{t('拍摄顺序')} · {outdated.order.map(id => scenes.findIndex(scene => scene.id === id) + 1).join(' → ')}</p>
        {Object.entries(outdated.requirements.timings ?? {}).map(([id, timing]) => {
          const index = scenes.findIndex(scene => scene.id === id || scene.items.some(item => item.id === id))
          const item = scenes[index]?.items.find(row => row.id === id)
          return <p key={id}>{[id ? t('第 {{count}} 场', { count: index + 1 }) : t('整个方案'), item?.text,
            timing.pace, timing.target && t('目标秒数') + ' ' + timing.target,
            timing.exact && t('硬性秒数') + ' ' + timing.exact].filter(Boolean).join(' · ')}</p>
        })}
        <Button onClick={async () => {
          if (await confirmPlanDiscard(t('放弃旧输入？已保存的方案不受影响。'))) setOutdated(undefined)
        }}>{t('放弃旧输入')}</Button>
      </details>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 8 }}>
        <label>{t('画幅比例')}<Input maxLength={16} value={requirements.video_ratio}
          onChange={event => update('video_ratio', event.target.value)} /></label>
        <label>{t('视觉风格')}<Input value={requirements.visual_style}
          onChange={event => update('visual_style', event.target.value)} /></label>
        <label>{t('风格参考')}<Input value={requirements.style_reference ?? ''}
          onChange={event => update('style_reference', event.target.value)} /></label>
        <label>{t('目标视频模型')}<Input placeholder={t('选填意向名称，不启动制作')} value={requirements.target_video_model ?? ''}
          onChange={event => update('target_video_model', event.target.value)} /></label>
        {textFields.map(([key, label]) => <label key={key} style={key === 'creative_direction' ? { gridColumn: '1 / -1' } : undefined}>
          {t(label)}<Input.TextArea rows={2} value={requirements[key] ?? ''}
            onChange={event => update(key, event.target.value)} />
        </label>)}
      </div>
      <ShootingTiming scenes={scenes} order={shootingOrder} timings={requirements.timings ?? {}}
        change={next => update('timings', next)} />
      {plan && <RequirementsComparison apply={(value, latest) => save({ review: { value, latest } })}
        projectId={projectId} plan={plan} disabled={busy || changed} />}
      {error && <Alert type="error" message={error} />}
    </Space>,
  }
}
