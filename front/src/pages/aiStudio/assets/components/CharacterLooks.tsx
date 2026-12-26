import { AppearanceCandidateDrawer } from './AppearanceCandidateDrawer'
import { LookProfileDialog } from './LookProfileDialog'
import { LookDelivery } from './LookDelivery'
import { readResourceImages } from '../resourceImages'
import { personDraftScope } from './personDraft'
import { readWorkDraft, removeWorkDraft, workDraftKeys, writeWorkDraft } from '../../../../store/workDraft'
import { TaskResultDialog } from '../../components/TaskResultDialog'
import { LookSource } from './LookSource'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { Alert, message, Button, Image, Input, Modal, Popconfirm, Space, Spin, Tag } from 'antd'
import { useUiText } from '../../../../uiText'
import { ApiError, StudioGenerationTasksService, StudioFilesService, StudioCharacterLooksService, type LookAngleCorrection, type LookImageRead, type CastingDifference, type DeriveLook, type AssetViewAngle, type LookEditValues, type CharacterLookRead, type LookTaskRead } from '../../../../services/generated'
import { ResourceComparison } from '../../../../components/ResourceComparison'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { BorrowedImages, BorrowPicker, type BorrowDraft } from './BorrowLook'
import { DefaultActor } from './DefaultActor'
import { buildFileDownloadUrl } from '../utils'

import { angleLabels } from './ResourceReferencePage'
import { ResourceDetails } from './ResourceDetails'
import { LookReferences } from './LookReferences'
import { AssetDetailLeaveGuard } from './AssetDetailLeaveGuard'
import { useWorkspaceDraft } from '../../directing/WorkspaceDrafts'
import { LookUploadForm } from './LookUploadForm'
import { DeriveLookForm, notes } from './DeriveLookForm'

/** 仅按有效成员的实际演员 ID 去重，同名演员仍算多人。 */
function LookPerformers({ images, compact }: Pick<CharacterLookRead, 'images'> & { compact?: boolean }) {
  const t = useUiText()
  const actors = new Map<string, string>()
  for (const { actual_actor: actor } of images) {
    if (actor) actors.set(actor.id, actor.name)
  }
  if (compact) {
    if (!images.length) return t('待制作')
    const names = [...actors.values()]
    if (images.some(image => !image.actual_actor)) names.push(t('人选未记录'))
    return names.join(' / ')
  }
  if (!images.length) return <Tag>{t('待制作')}</Tag>
  if (!actors.size) return <span>{t('整套演员未记录')}</span>
  return <span className="break-all">
    {t('整套演员 · {{name}}', { name: [...actors.values()].join(' / ') })}
    {actors.size > 1 && <Tag>{t('多人')}</Tag>}
    {images.some(image => !image.actual_actor) && <Tag>{t('部分未记录')}</Tag>}
  </span>
}

function lookTaskLabel(task: LookTaskRead) {
  if (task.submission_unknown) return '外发受理未知，请先核实原任务。再次生成可能重复消耗。'
  if (task.archive_successor) return '已尝试取回，请查看归档任务'
  if (task.archived_file_id && task.delivery_status !== 'published') return '已归档，未写入套别'
  if (task.delivery_status === 'published') return '生成成功'
  if (task.archive_action === 'unavailable') return '原图无法取回'
  if (task.archive_action) return '已成图，未归档'
  return ({
    queued: '排队中', running: '生成中', succeeded: task.delivery_status === 'published' ? '生成成功' : '生成成功，结果未写入', failed: '生成失败', cancelled: '已取消',
  } as Record<string, string>)[task.status] ?? task.status
}

function LookSwitcher({ looks, selected, disabled, onSelect }: {
  looks: CharacterLookRead[]
  selected?: CharacterLookRead
  disabled: boolean
  onSelect: (id: string) => void
}) {
  const t = useUiText()
  const [query, setQuery] = useState('')
  const searchable = looks.length > 3
  const term = searchable ? query.trim().toLocaleLowerCase() : ''
  const matches = looks.filter(item => item.name.toLocaleLowerCase().includes(term))
  return <div className="mb-3 flex min-w-0 flex-col gap-2">
    {searchable && <Input allowClear aria-label={t('搜索套名')} placeholder={t('搜索套名')}
      value={query} onChange={event => setQuery(event.target.value)} />}
    {selected && searchable && <strong className="break-all">{t('当前套 · {{name}}', { name: selected.name })}</strong>}
    {!matches.length && <span>{t('没有匹配的套别')}</span>}
    <div className="flex max-h-[30dvh] flex-wrap gap-2 overflow-y-auto">
      {matches.map(item => {
        // 任务已按时间倒序。优先显示未结束的任务，其余记录可在套内查看。
        const task = item.tasks?.find(job => ['queued', 'running'].includes(job.status)) ?? item.tasks?.[0]
        const cover = item.images.find(image => image.is_primary) ?? item.images[0]
        return <div key={item.id} role="group" aria-label={item.name} className="flex max-w-full items-center gap-2">
          {cover && <img loading="lazy" alt="" className="size-10 rounded object-cover" src={buildFileDownloadUrl(cover.file_id)} />}
          <div className="min-w-0 break-all">
            <Button autoInsertSpace={false} className="!h-auto max-w-full !whitespace-normal break-all"
              aria-pressed={selected?.id === item.id} type={selected?.id === item.id ? 'primary' : 'default'}
              disabled={disabled} onClick={() => onSelect(item.id)}>{item.name}</Button>
            {item.preferred && <Tag>{t('常用')}</Tag>}
            <small className="block">
              {t('{{count}} 张', { count: item.images.length })} · <LookPerformers compact images={item.images} />
              {task && <> · {t(lookTaskLabel(task))}</>}
            </small>
          </div>
        </div>
      })}
    </div>
  </div>
}

function LookAngleEditor({ image, images, disabled, onConfirm }: {
  image: LookImageRead
  images: LookImageRead[]
  disabled: boolean
  onConfirm: (body: LookAngleCorrection) => void
}) {
  const t = useUiText()
  const [angle, setAngle] = useState(image.view_angle)
  const prior = images.find(row => row.view_angle === image.view_angle && row.is_view_default)
  const destination = images.findIndex(row => row.view_angle === angle && row.is_view_default)
  const replacement = images.findIndex(row => row.id !== image.id && row.view_angle === image.view_angle)
  return <>
    <label>{t('校正视角')}
      <select className="ml-1 rounded border border-solid border-gray-300 bg-transparent p-1" disabled={disabled} value={angle}
        onChange={event => setAngle(event.target.value as LookImageRead['view_angle'])}>
        {Object.entries(angleLabels).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}
      </select>
    </label>
    {angle !== image.view_angle && <>
      <span>{!image.is_view_default ? t('原视角默认选择不变') : replacement < 0
        ? t('原视角将无默认图') : t('视角默认图将改为 #{{id}}', { id: replacement + 1 })}</span>
      {angle !== 'UNKNOWN' && <span>{destination < 0 ? t('补为视角默认图')
        : t('保留默认图 #{{id}}', { id: destination + 1 })}</span>}
      <Button disabled={disabled} onClick={() => onConfirm({
        expected_angle: image.view_angle, view_angle: angle,
        previous_default_id: prior?.id ?? null, destination_default_id: images[destination]?.id ?? null,
      })}>{t('确认校正')}</Button>
    </>}
  </>
}

type LookDraft = {
  draftKey: string
  updated: number
  preparation?: { name: string; request_id: string }
  changes: LookEditValues
  original: LookEditValues
}

function lookFields(look: CharacterLookRead): LookEditValues {
  return { name: look.name, references: look.references,
    ...Object.fromEntries(notes.map(([key]) => [key, look[key]])) }
}

/** 核实原成员和原件，不用新主图代替旧选择。 */
async function verifyReferences(references: LookEditValues['references']) {
  for (const ref of references ?? []) {
    if (ref.source_image_id) {
      if (!ref.source_kind || !ref.source_id) throw new Error()
      const images = await readResourceImages(ref.source_kind, ref.source_id)
      if (!images.some(image => image.id === ref.source_image_id && image.file_id === ref.file_id
        && (!ref.view_angle || image.view_angle === ref.view_angle))) throw new Error()
    }
    await StudioFilesService.downloadFileApiApiV1StudioFilesFileIdDownloadGet({ fileId: ref.file_id, range: 'bytes=0-0' })
  }
}

type LookPair = Partial<Record<'left' | 'right', string>>

/** 仅比较已选成员。切套、打开管理页都不改变左右选择。 */
function LookComparison({ looks, pair, onChange }: {
  looks: CharacterLookRead[]
  pair: LookPair
  onChange: (pair: LookPair) => void
}) {
  const t = useUiText()
  const sources: Record<string, string> = {
    adopted: '另行采用', upload: '上传', generation: '生成', file: '文件管理', profile: '档案照', derived: '衍生',
  }
  const options = looks.flatMap(look => look.images.map((image, index) => ({
    image,
    label: [look.name, '#' + (index + 1), t(angleLabels[image.view_angle]),
      t(sources[image.source] ?? '来源未提供'), image.actual_actor?.name ?? t('实际演员未记录')].join(' · '),
  })))
  return <section className="grid grid-cols-2 gap-2" aria-label={t('双图比较')}>
    {(['left', 'right'] as const).map(side => {
      const label = t(side === 'left' ? '左侧' : '右侧')
      const selected = options.find(row => row.image.id === pair[side])
      return <div key={side} className="min-w-0 space-y-2">
        <label>{label}
          <select className="w-full rounded border border-solid border-gray-300 bg-transparent p-1" aria-label={label} value={selected?.image.id ?? ''}
            onChange={event => onChange({ ...pair, [side]: event.target.value })}>
            <option value="">{t('请选择图片')}</option>
            {options.map(row => <option key={row.image.id} value={row.image.id}>{row.label}</option>)}
          </select>
        </label>
        {pair[side] && !selected && <Alert type="warning" message={t('图片不可用')} />}
        {selected && <figure className="m-0 break-all">
          <Image width="100%" height="35dvh" className="object-contain" alt={label}
            src={buildFileDownloadUrl(selected.image.file_id)} />
          <figcaption>{selected.label}</figcaption>
        </figure>}
      </div>
    })}
  </section>
}

/** 定妆照单独提交，上传中的文件不进入正式套别。 */
export function CharacterLooks({ panel, onOpen, onCommitted, onSelection, profileLook, projectId, characterId, characterName, views, selectionDisabled, generationDisabled, onGenerate, open, onClose, onState, saveRef }: {
  panel: HTMLElement | null
  onOpen: () => void
  profileLook?: Pick<CharacterLookRead, 'id' | 'character_id'>
  onCommitted: (label: string) => void
  onSelection: (id: string) => void
  open: boolean
  onClose: () => void
  onState: (state: { dirty: boolean; busy: boolean }) => void
  saveRef: Ref<() => Promise<boolean>>
  generationDisabled: boolean
  onGenerate: (look: CharacterLookRead, retry?: LookTaskRead, source?: CharacterLookRead['images'][number], original?: CharacterLookRead, trialActor?: string) => void
  projectId?: string
  characterId: string
  characterName?: string
  selectionDisabled: boolean
  views: ReadonlyArray<readonly [AssetViewAngle, string]>
}) {
  const t = useUiText()
  const [uploadDirty, setUploadDirty] = useState(false)
  // 打开管理器时图片面板会卸载，关闭后定位到重新挂载的入口。
  const managerTrigger = useRef<HTMLButtonElement>(null)
  const submitUpload = useRef<() => Promise<boolean>>(null)
  const [differences, setDifferences] = useState<CastingDifference[]>([])
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [error, setError] = useState('')
  const [params] = useSearchParams()
  const requested = params.has('file') && !params.has('borrowed') ? params.get('look') : null
  const [pair, setPair] = useState<LookPair>()
  // 缩略图打开时由预览组定位，独立放大按钮才需要指定起始图。
  const [zoom, setZoom] = useState<{ index?: number }>()
  const [selectedId, setSelectedId] = useState(requested ?? '')
  useEffect(() => {
    if (profileLook?.character_id === characterId) setSelectedId(profileLook.id)
  }, [profileLook, characterId])
  useLayoutEffect(() => onSelection(selectedId), [onSelection, selectedId])
  const locating = !!requested && selectedId === requested
  const selected = looks?.find(item => item.id === selectedId)
  const targetImage = locating && selected?.images.find(image =>
    image.id === params.get('member') && image.file_id === params.get('file'))
  const targetReference = locating ? selected?.references?.find(ref =>
    ref.role === params.get('reference') && ref.file_id === params.get('file') &&
    String(ref.source_image_id ?? '') === (params.get('sourceImage') ?? '')) : undefined
  const missing = locating && looks && !targetImage && !targetReference
  const [taskId, setTaskId] = useState<string>()
  const [recordId, setRecordId] = useState<string>()
  const record = recordId ? looks?.flatMap(item => item.tasks ?? []).find(task => task.task_id === recordId) : undefined
  const generation = record?.generation
  const [editor, setEditor] = useState<
    | { kind: 'derive'; value: DeriveLook }
    | { kind: 'borrow'; value: BorrowDraft }
    | { kind: 'edit'; value: LookEditValues }
    | { kind: 'upload'; value: { id: string; target?: CharacterLookRead } }
    | { kind: 'prepare'; value: { name: string; request_id: string } }
  >()
  const derivation = editor?.kind === 'derive' ? editor.value : undefined
  const borrow = editor?.kind === 'borrow' ? editor.value : undefined
  const draft = editor?.kind === 'edit' ? editor.value : undefined
  const upload = editor?.kind === 'upload' ? editor.value : undefined
  const preparation = editor?.kind === 'prepare' ? editor.value : undefined
  const setDerivation = (value: DeriveLook) => setEditor({ kind: 'derive', value })
  const setBorrow = (value: BorrowDraft) => setEditor({ kind: 'borrow', value })
  const setDraft = (value: LookEditValues) => setEditor({ kind: 'edit', value })
  const setUpload = (value: { id: string; target?: CharacterLookRead }) => setEditor({ kind: 'upload', value })
  const setPreparation = (value: { name: string; request_id: string }) => setEditor({ kind: 'prepare', value })
  const [conflict, setConflict] = useState<CharacterLookRead>()
  const latestDraft = useRef(draft)
  useLayoutEffect(() => { latestDraft.current = draft }, [draft])
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!open) { setRecordId(undefined); setTaskId(undefined) }
    if ((!open && !panel) || saving || editor) return
    let active = true
    let timer: number | undefined
    const refresh = () => {
      StudioCharacterLooksService.listCharacterLooks({ characterId, includePending: true }).then(({ data }) => {
        if (!active) return
        setLooks(data ?? [])
        // 首次进入才取常用或第一套，后续刷新按原 ID 核对。
        setSelectedId(id => id || data?.find(item => item.preferred)?.id || data?.[0]?.id || '')
        if (data?.some(item => item.tasks?.some(task => ['queued', 'running'].includes(task.status)))) {
          timer = window.setTimeout(refresh, 1500)
        }
      }).catch(e => { if (active) setError(apiErrorMessage(e)) })
    }
    refresh()
    return () => { active = false; window.clearTimeout(timer) }
  }, [open, panel, profileLook, characterId, saving, editor])
  // 差异读取失败时仍可查看原图和任务，补记演员的成功回执也不受影响。
  useEffect(() => {
    if (!open || !looks?.some(look => look.images.some(image => image.actual_actor))) {
      setDifferences([])
      return
    }
    if (saving) return
    const request = StudioCharacterLooksService.listCastingDifferences({ characterId })
    request.then(({ data }) => {
      if (!request.isCancelled) setDifferences(data ?? [])
    }).catch(e => {
      if (request.isCancelled) return
      setDifferences([])
      setError(apiErrorMessage(e))
    })
    return () => request.cancel()
  }, [open, characterId, looks, saving])
  const [pending, setPending] = useState<{ id?: string; trigger: Element | null }>()
  const requestBody: LookEditValues = {}
  if (selected && draft) {
    const name = draft.name?.trim() ?? ''
    if (name !== selected.name) requestBody.name = name
    for (const [field] of notes) {
      const value = draft[field]?.trim() || null
      if (value !== selected[field]) requestBody[field] = value
    }
    if (draft.references && JSON.stringify(draft.references) !== JSON.stringify(selected.references ?? [])) requestBody.references = draft.references
  }
  const [scope, setScope] = useState('')
  const [entries, setEntries] = useState<LookDraft[]>([])
  const active = useRef('')
  const restoredBase = useRef<LookEditValues>()
  useEffect(() => {
    setScope('')
    setEntries([])
    if (!open || !projectId) return
    let current = true
    personDraftScope('look', projectId, characterId).then(prefix => {
      if (!current) return
      setEntries(workDraftKeys(prefix).map(readWorkDraft).filter(Boolean))
      setScope(prefix)
    }).catch(() => { if (current) setError(t('暂时无法核实本机草稿，重新打开后可重试')) })
    return () => { current = false }
  }, [open, projectId, characterId, t])
  const prefix = scope && selected && scope + selected.id + ':'
  // 只记录待修改字段及其原值。卸载时保留，主动放弃或保存后清除。
  const changes = JSON.stringify(requestBody)
  useLayoutEffect(() => {
    try {
      if (preparation?.name.trim() && scope) {
        active.current ||= scope + 'new:' + preparation.request_id
        writeWorkDraft(active.current, { preparation, updated: Date.now() })
      } else if (!draft || changes === '{}') {
        if (active.current) removeWorkDraft(active.current)
        active.current = ''
        restoredBase.current = undefined
      } else if (prefix && selected) {
        active.current ||= prefix + crypto.randomUUID()
        const original = Object.fromEntries(Object.keys(JSON.parse(changes)).map(key => [
          key, restoredBase.current && key in restoredBase.current
            ? restoredBase.current[key as keyof LookEditValues] : selected[key as keyof LookEditValues],
        ]))
        writeWorkDraft(active.current, { original, changes: JSON.parse(changes), updated: Date.now() })
      }
    } catch { setError(t('无法暂存到本机，请及时保存')) }
  }, [draft, preparation, scope, changes, selected, prefix, t])
  const restore = async (entry: LookDraft) => {
    if (saving || editor || !scope || !entry.draftKey.startsWith(scope)) return
    setSaving(true)
    try {
      const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId, includePending: true })
      if (!data || !projectId || await personDraftScope('look', projectId, characterId) !== scope) throw new Error()
      const saved: LookDraft = readWorkDraft(entry.draftKey)
      if (!saved || saved.updated !== entry.updated) throw new Error()
      if (saved.preparation && entry.draftKey === scope + 'new:' + saved.preparation.request_id) {
        setEntries(previous => previous.filter(item => item !== entry))
        active.current = saved.draftKey
        setPreparation(saved.preparation)
        setError('')
        return
      }
      const latest = data.find(row => row.id === selected?.id && row.character_id === characterId)
      if (!latest || !prefix || !entry.draftKey.startsWith(prefix)) throw new Error()
      await verifyReferences(saved.changes.references ?? latest.references)
      const disputed = Object.keys(saved.changes).some(key => {
        const field = key as keyof LookEditValues
        const value = JSON.stringify(latest[field])
        return value !== JSON.stringify(saved.original[field]) && value !== JSON.stringify(saved.changes[field])
      })
      setLooks(data ?? [])
      setConflict(disputed ? latest : undefined)
      setEntries(previous => previous.filter(item => item !== entry))
      active.current = saved.draftKey
      restoredBase.current = saved.original
      setDraft({ ...lookFields(latest), ...saved.changes })
      setError('')
    } catch { setError(t('暂时无法恢复本机草稿，请重新打开核实')) }
    finally { setSaving(false) }
  }
  // 冲突后保留可见成员的原选择，直到用户明确撤选或重新确认变化。
  const changedImages = derivation && conflict ? derivation.images.filter(choice =>
    conflict.images.some(image => image.id === choice.image_id &&
      (image.file_id !== choice.file_id || image.actual_actor?.id !== choice.actor_id))) : []
  const canDerive = !changedImages.length && !!derivation?.name.trim() && !!(derivation.images.length || derivation.remake_actor_id) && !selectionDisabled
  const editingPurpose = borrow?.choice && borrow.choice.image_id === borrow.replacing?.image_id
  const dirty = derivation ? !!(derivation.target_character_id || derivation.name || derivation.images.length || derivation.references?.length || notes.some(([key]) => derivation[key]))
    : borrow ? !!((borrow.choice && !editingPurpose) || borrow.purpose.trim() !== (borrow.replacing?.purpose ?? '')) : preparation ? !!preparation.name.trim() : upload ? uploadDirty : Object.keys(requestBody).length > 0
  useLayoutEffect(() => {
    onState({ dirty, busy: saving })
  }, [onState, dirty, saving])
  const leave = (id?: string) => {
    setPending(undefined)
    setError('')
    if (id) setSelectedId(id)
    setConflict(undefined)
    setUploadDirty(false)
    setEditor(undefined)
  }
  const requestLeave = (id?: string) => {
    if (saving || id && id === selected?.id) return
    if (dirty) setPending({ id, trigger: document.activeElement })
    else if (editor || id) leave(id)
    else {
      onClose()
      setLooks(undefined)
      setError('')
    }
  }
  const update = async (reviewed = false) => {
    if (conflict && !reviewed) return false
    if (!selected || !draft) return false
    if (!draft.name?.trim()) { setError(t('请输入套名')); return false }
    if (!dirty) { leave(); return true }
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.updateCharacterLook({
        characterId, lookId: selected.id, requestBody: {
          ...requestBody,
          expected: Object.fromEntries(Object.keys(requestBody).map(key =>
            [key, (conflict ?? selected)[key as keyof CharacterLookRead]])),
        },
      })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      setLooks(previous => previous?.map(item => item.id === data.id ? data : item))
      setConflict(undefined)
      // 保存期间可继续打字。只把提交后改过的文字叠到回执上，避免带回未编辑的旧字段。
      onCommitted(t('编辑定妆照'))
      const latest = latestDraft.current
      if (latest && latest !== draft) {
        const next: LookEditValues = {
          name: latest.name === draft.name ? data.name : latest.name,
          references: data.references,
        }
        for (const [key] of notes) next[key] = latest[key] === draft[key] ? data[key] : latest[key]
        setDraft(next)
        return false
      }
      setEditor(undefined)
      return true
    } catch (e) {
      const message = apiErrorMessage(e)
      if (e instanceof ApiError && e.status === 409) {
        try {
          const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId })
          const latest = data?.find(row => row.id === selected.id)
          if (latest && Object.keys(requestBody).some(key => {
            const field = key as keyof LookEditValues
            return JSON.stringify(latest[field]) !== JSON.stringify((conflict ?? selected)[field])
          })) {
            setPending(undefined)
            setConflict(latest)
            return false
          }
        } catch (refreshError) {
          setError(apiErrorMessage(refreshError))
          return false
        }
      }
      setError(t(message))
      return false
    } finally {
      setSaving(false)
    }
  }
  const prepare = async (generate = false) => {
    if (!preparation?.name.trim() || saving) return false
    setSaving(true)
    try {
      const { data } = await StudioCharacterLooksService.prepareCharacterLook({ characterId, requestBody: preparation })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      onCommitted(t('新建定妆照'))
      setSelectedId(data.id)
      setLooks(previous => [data, ...(previous ?? []).filter(item => item.id !== data.id)])
      leave()
      if (generate) { onClose(); onGenerate(data) }
      return true
    } catch (e) {
      setError(apiErrorMessage(e))
      return false
    } finally { setSaving(false) }
  }
  const saveBorrow = async () => {
    if (!borrow?.choice || !borrow.purpose.trim() || saving || selectionDisabled) return false
    setSaving(true)
    setError('')
    try {
      const requestBody = { ...borrow.choice, purpose: borrow.purpose.trim() }
      if (borrow.replacing) {
        await StudioCharacterLooksService.replaceBorrowedLookImage({ characterId, imageId: borrow.replacing.image_id, requestBody })
      } else {
        await StudioCharacterLooksService.borrowLookImage({ characterId, requestBody })
      }
      leave()
      return true
    } catch (e) {
      setError(apiErrorMessage(e))
      return false
    } finally { setSaving(false) }
  }
  const saveDerivation = async (reviewed = false, generate = false) => {
    if (conflict && !reviewed) return false
    if (!selected || !derivation || saving || !canDerive) return false
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.deriveCharacterLook({
        characterId, lookId: selected.id, requestBody: derivation,
      })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      onCommitted(t('新建定妆照'))
      if (data.character_id !== characterId) {
        leave(selected.id)
        void message.success(t('新套已保存到目标角色'))
        return true
      }
      setLooks(previous => [data, ...(previous ?? []).filter(item => item.id !== data.id)])
      leave(data.id)
      if (generate) { onClose(); onGenerate(data, undefined, undefined, selected) }
      return true
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        try {
          const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId })
          const latest = data?.find(row => row.id === selected.id)
          if (latest) {
            // 仅移除已不可见的成员，按新回执重新绑定参考复选框。
            const { tasks: _tasks, derived_from: _origin, ...expected_source } = latest
            const images = derivation.images.filter(choice => latest.images.some(image => image.id === choice.image_id))
            const references = (derivation.references ?? []).flatMap(ref =>
              latest.references?.find(item => JSON.stringify(item) === JSON.stringify(ref)) ?? [])
            setPending(undefined)
            setConflict(latest)
            setDerivation({ ...derivation, images, references, expected_source })
            if (images.length !== derivation.images.length || references.length !== (derivation.references?.length ?? 0)) {
              setError(t('已取消失效的图片或参考，请核对剩余选择。'))
              return false
            }
          }
        } catch (refreshError) {
          setError(apiErrorMessage(refreshError))
          return false
        }
      }
      setError(t(apiErrorMessage(e)))
      return false
    } finally { setSaving(false) }
  }
  const save = async () => derivation ? saveDerivation() : borrow ? saveBorrow() : preparation ? prepare() : upload ? await submitUpload.current?.() ?? false : update()
  useImperativeHandle(saveRef, () => save)
  useWorkspaceDraft({ name: t('定妆照'), dirty, busy: saving, save, discard: () => leave() })
  const retain = async (difference: CastingDifference) => {
    if (!selected || saving || selectionDisabled) return
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.retainCharacterLookImage({
        characterId, lookId: selected.id, imageId: difference.image_id, requestBody: { actor_id: difference.actor_id },
      })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      setDifferences(previous => previous.map(row => row.image_id === data.image_id ? data : row))
    } catch (e) {
      setError(apiErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  const [removal, setRemoval] = useState<CharacterLookRead>()
  const [imageRemoval, setImageRemoval] = useState<CharacterLookRead>()
  const removeLook = async () => {
    if (!removal || removal.id !== selected?.id || saving || selectionDisabled) return
    setSaving(true)
    setError('')
    try {
      const { tasks: _tasks, derived_from: _origin, ...requestBody } = removal
      await StudioCharacterLooksService.removeCharacterLook({ characterId, lookId: removal.id, requestBody })
      setLooks(previous => previous?.filter(item => item.id !== removal.id))
      setSelectedId('')
    } catch (e) {
      setError(apiErrorMessage(e))
    } finally {
      setSaving(false)
      setRemoval(undefined)
    }
  }
  const changeImage = async (imageId: string, choice: 'primary' | 'view-default' | 'remove' | LookAngleCorrection) => {
    if (!selected || saving || selectionDisabled) return
    setSaving(true)
    setError('')
    try {
      if (choice === 'remove') {
        if (imageRemoval?.id !== selected.id) return
        const { tasks: _tasks, derived_from: _origin, ...confirmed } = imageRemoval
        const { data } = await StudioCharacterLooksService.removeCharacterLookImage({
          characterId, lookId: selected.id, imageId, requestBody: confirmed.images.length === 1 ? confirmed : undefined,
        })
        if (!data) throw new Error(t('结果不明，请用原请求重试'))
        setLooks(data)
        return
      }
      const image = selected.images.find(item => item.id === imageId)
      if (!image) return
      const member = { characterId, lookId: selected.id, imageId }
      const { data } = typeof choice === 'string'
        ? await StudioCharacterLooksService.selectCharacterLookImage({ ...member, choice, requestBody: {
          expected_angle: image.view_angle,
          expected_image_id: selected.images.find(item => choice === 'primary'
            ? item.is_primary : item.view_angle === image.view_angle && item.is_view_default)?.id ?? null,
        } })
        : await StudioCharacterLooksService.correctCharacterLookAngle({ ...member, requestBody: choice })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      if (choice === 'primary') onCommitted(t('定妆照主图'))
      setLooks(previous => previous?.map(item => item.id === data.id ? data : item))
    } catch (e) {
      setError(apiErrorMessage(e))
      try {
        const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId, includePending: true })
        setLooks(data ?? [])
      } catch {
        // 回执与重读都失败时，不再展示未经核实的旧选择。
        setLooks(undefined)
      }
    } finally {
      setSaving(false)
    }
  }
  const [profileReference, setProfileReference] = useState<string>()
  const switcher = looks && looks.length > 0 && <LookSwitcher key={selected ? 'active' : 'missing'}
    looks={looks} selected={selected} disabled={saving} onSelect={requestLeave} />
  const empty = selectedId ? <Alert type="warning" message={t('当前套已失效，请重新选择')} /> : t('暂无定妆照')
  return <>
    {panel && !open && createPortal(<section className="flex flex-col gap-3">
      <div className="actor-picture-heading">
        <h2>{t('角色图片')}</h2>
        {(pair || looks?.some(look => look.images.length)) &&
          <Button onClick={() => setPair(pair ? undefined : {})}>{t(pair ? '退出比较' : '双图比较')}</Button>}
        <Button ref={managerTrigger} onClick={onOpen}>{t('定妆照')}</Button>
      </div>
      {error && <Alert type="error" message={error} />}
      {switcher}
      {looks && pair && <LookComparison looks={looks} pair={pair} onChange={setPair} />}
      {!looks ? !error && <Spin /> : !selected ? empty : <>
        <LookPerformers images={selected.images} />
        {!selected.images.length && <span>{t('尚无可用图片')}</span>}
        <Image.PreviewGroup>
          {selected.images.map(image => <figure className="m-0 break-all" key={image.id}>
            <Image width="100%" style={{ maxHeight: '40dvh', objectFit: 'contain' }}
              src={buildFileDownloadUrl(image.file_id)} alt={selected.name} />
            <figcaption>{t(angleLabels[image.view_angle])}
              {' · '}{image.actual_actor ? t('实际演员 · {{name}}', { name: image.actual_actor.name }) : t('实际演员未记录')}</figcaption>
          </figure>)}
        </Image.PreviewGroup>
      </>}
      <Button type="primary" disabled={!looks || saving} onClick={() => {
        setUpload({ id: crypto.randomUUID() })
        onOpen()
      }}>{t('新建定妆照')}</Button>
    </section>, panel)}
    {open && profileReference && <AppearanceCandidateDrawer projectId={projectId} initialLookFile={profileReference}
      onCreated={() => setProfileReference(undefined)} onClose={() => setProfileReference(undefined)} />}
    <Modal centered title={<span className="break-all">{characterName} · {t(upload ? upload.target ? '追加图片' : '新建定妆照' : draft ? '编辑定妆照' : '定妆照')}</span>} open={open && !profileReference} onCancel={() => requestLeave()}
      afterClose={() => managerTrigger.current?.focus()}
      modalRender={node => <div onKeyDown={event => {
        // 取消浏览器刷新后，焦点仍在编辑区时由本层处理退出，避免被其他浮层截走。
        if (!draft || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing
          || !event.currentTarget.contains(event.target as Node) || pending) return
        event.stopPropagation()
        requestLeave()
      }}>{node}</div>}
      maskClosable={!derivation && !borrow && !upload && !draft && !preparation} closable={!saving} keyboard={!saving}
      styles={{
        container: { display: 'flex', flexDirection: 'column', maxHeight: 'calc(100dvh - 32px)' },
        header: { flex: 'none', marginInlineEnd: 32, maxHeight: '20dvh', overflowY: 'auto' },
        body: { overflowY: 'auto', overscrollBehavior: 'contain' },
      }}
      footer={derivation ? <Space wrap>
        <Button disabled={saving} onClick={() => requestLeave()}>{t('取消衍生')}</Button>
        {derivation.remake_actor_id && selected && <Button disabled={selectionDisabled || generationDisabled || saving || !!conflict}
          onClick={() => {
            leave()
            onClose()
            onGenerate({ ...selected, references: derivation.references ?? [] }, undefined, undefined, selected, derivation.remake_actor_id ?? undefined)
          }}>{t('在原套试做')}</Button>}
        {derivation.remake_actor_id && <Button disabled={!canDerive || generationDisabled || !!conflict} loading={saving}
          onClick={() => void saveDerivation(true, true)}>{t('保存并配置生成')}</Button>}
        <Button type="primary" loading={saving} disabled={!canDerive} onClick={() => void saveDerivation(true)}>{t(conflict ? '核对后保存' : derivation.remake_actor_id ? '保存待制作套' : '保存新套')}</Button>
      </Space> : borrow ? <Space wrap>
        <Button autoInsertSpace={false} disabled={saving} onClick={() => requestLeave()}>{t('取消')}</Button>
        <Button type="primary" loading={saving} disabled={selectionDisabled || !dirty || !borrow.choice || !borrow.purpose.trim()}
          onClick={saveBorrow}>{t(editingPurpose ? '保存借用用途' : borrow.replacing ? '确认替换' : '确认借用')}</Button>
      </Space> : preparation ? <Space wrap>
        <Button disabled={saving} onClick={() => requestLeave()}>{t('取消新建')}</Button>
        <Button disabled={!dirty} loading={saving} onClick={() => void prepare()}>{t('保存待制作套')}</Button>
        <Button type="primary" disabled={!dirty || generationDisabled} loading={saving} onClick={() => void prepare(true)}>{t('保存并配置生成')}</Button>
      </Space> : draft ? <Space key="edit" wrap>
        <Button disabled={saving} onClick={() => requestLeave()}>{t('取消编辑')}</Button>
        <Button type="primary" loading={saving} aria-label={conflict ? t('核对后保存') : t('保存定妆照')} onClick={() => void update(true)}>{conflict ? t('核对后保存') : t('保存定妆照')}</Button>
      </Space> : upload ? <Space key="create" wrap>
        <Button disabled={saving} onClick={() => requestLeave()}>{t(upload.target ? '取消追加' : '取消新建')}</Button>
        <Button type="primary" loading={saving} form={upload.id} htmlType="submit">{t('保存定妆照')}</Button>
      </Space> : <Space key="browse" wrap>
        <Button disabled={saving} onClick={() => requestLeave()}>{t("返回档案照")}</Button>
        {!!selected?.images.length && <Button disabled={saving} onClick={() => setDraft(lookFields(selected))}>{t('编辑定妆照')}</Button>}
        {!!selected?.images.length && <Button disabled={saving || selectionDisabled} onClick={() => {
          setError('')
          const { tasks: _tasks, derived_from: _origin, ...expected_source } = selected
          setDerivation({ request_id: crypto.randomUUID(), name: '', images: [], expected_source })
        }}>{t('衍生新套')}</Button>}
        {projectId && <Button disabled={saving || selectionDisabled} onClick={() => {
          setError('')
          setBorrow({ purpose: '' })
        }}>{t('借用定妆图片')}</Button>}
        {selected && <Button disabled={saving || generationDisabled ||
          selected.tasks?.some(task => ['queued', 'running'].includes(task.status))} onClick={() => {
          onClose()
          onGenerate(selected, undefined, undefined, looks?.find(row => row.id === selected.derived_from?.look_id))
        }}>{t('生成定妆照')}</Button>}
        {selected && <Button disabled={saving} onClick={() => setUpload({ id: crypto.randomUUID(), target: selected })}>{t(selected.images.length ? '追加图片' : '上传首图')}</Button>}
        <Button disabled={saving || !looks} onClick={() => setPreparation({
          name: '', request_id: crypto.randomUUID(),
        })}>{t('新建空套')}</Button>
        <Button disabled={saving || generationDisabled || !looks} onClick={() => setPreparation({
          name: '', request_id: crypto.randomUUID(),
        })}>{t('生成新套')}</Button>
        <Button type="primary" disabled={saving || !looks} onClick={() => {
          setUpload({ id: crypto.randomUUID() })
        }}>{t('新建定妆照')}</Button>
      </Space>}>
      {missing && <Alert type="warning" message={t('未找到指定图片，请重新核对用途')} />}
      {!derivation && !borrow && !upload && !preparation && switcher}
      {!editor && scope && entries.filter(item => item.preparation || prefix && item.draftKey.startsWith(prefix)).map(item =>
        <Button key={item.draftKey} disabled={saving} onClick={() => void restore(item)}
          title={new Date(item.updated).toLocaleString()}>{t(item.preparation ? '恢复新套草稿' : '恢复套内草稿')}</Button>)}
      {conflict && draft && <Alert type="warning" message={t('定妆照已变化，请核对后重试。')} description={<div className="break-all">
        <div>{t('套名')} · {conflict.name}</div>
        {notes.map(([key, title]) => <div key={key}>{t(title)} · {conflict[key] || '—'}</div>)}
        <LookReferences projectId={projectId} value={conflict.references} />
      </div>} />}
      {error && <Alert type="error" message={error} />}
      {open && projectId && !editor &&
        <BorrowedImages key={characterId} characterId={characterId} disabled={saving || selectionDisabled} setSaving={setSaving}
          onEdit={value => { setError(''); setBorrow(value) }} />}
      {derivation && selected ? <DeriveLookForm projectId={projectId} characterName={characterName} source={conflict ?? selected} value={derivation}
          changedImages={changedImages} onChange={setDerivation} disabled={saving} />
        : borrow && projectId ? <BorrowPicker projectId={projectId} characterId={characterId}
        draft={borrow} onChange={setBorrow} disabled={saving} /> : preparation ? <label>{t('新套名称')}<Input autoFocus disabled={saving} maxLength={255}
        value={preparation.name} onChange={e => setPreparation({ ...preparation, name: e.target.value })} /></label>
        : draft ? <Space direction="vertical" className="w-full">
        <label>{t('套名')}<Input value={draft.name ?? ''} maxLength={255}
          onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <LookReferences projectId={projectId} value={draft.references} disabled={saving}
          onChange={references => setDraft({ ...draft, references })} />
        {notes.map(([field, label]) => <label key={field}>{t(label)}
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} value={draft[field] ?? ''} maxLength={16000}
            onChange={e => setDraft({ ...draft, [field]: e.target.value })} />
        </label>)}
      </Space> : upload ? <LookUploadForm projectId={projectId} characterId={characterId} views={views} target={upload.target}
        key={upload.id} formId={upload.id} saveRef={submitUpload} onDirty={setUploadDirty} saving={saving} setSaving={setSaving} onSaved={data => {
          onCommitted(t(upload.target ? '追加图片' : '新建定妆照'))
          setLooks(previous => [data, ...(previous ?? []).filter(item => item.id !== data.id)])
          setSelectedId(data.id)
          setUploadDirty(false)
          setEditor(undefined)
        }} /> : !looks ? !error && <Spin /> : !selected ? !missing && empty :
        <section className="mb-3">
          {!!selected.images.length && <Button disabled={saving || selectionDisabled} onClick={async () => {
            setSaving(true)
            setError('')
            try {
              await StudioCharacterLooksService.setPreferredCharacterLook({ characterId, requestBody: {
                look_id: selected.preferred ? null : selected.id,
                expected_look_id: looks.find(item => item.preferred)?.id ?? null,
              } })
              setLooks(looks.map(item => ({ ...item, preferred: !selected.preferred && item.id === selected.id })))
            } catch (e) {
              setError(apiErrorMessage(e))
            } finally {
              setSaving(false)
            }
          }}>{t(selected.preferred ? '取消常用造型' : '设为常用造型')}</Button>}
          <Popconfirm key={'remove-' + selected.id} disabled={saving || selectionDisabled}
            title={<span className="break-all">{characterName} · {removal?.name ?? selected.name}</span>}
            description={t('移除全套 {{count}} 张图片及套内参考，原件保留在项目文件中。', { count: (removal ?? selected).images.length })}
            onOpenChange={visible => setRemoval(visible ? selected : undefined)}
            okText={t('确认移除整套')} cancelText={t('取消')} cancelButtonProps={{ autoInsertSpace: false }}
            okButtonProps={{ danger: true }} overlayStyle={{ maxWidth: 'min(320px, 90vw)' }} onConfirm={removeLook}>
            <Button danger disabled={saving || selectionDisabled}>{t('移除整套')}</Button>
          </Popconfirm>
          {selected.derived_from && <LookSource key={'source-' + selected.id} origin={selected.derived_from}
            projectId={projectId} images={selected.images} />}
          {selectionDisabled && <p>{t('对象设定尚未保存，请先保存再调整图片选择。')}</p>}
          <p><LookPerformers images={selected.images} /></p>
          {!selected.images.length && <p>{t('尚无可用图片')}</p>}
          {selected.tasks?.map(task => <div key={task.task_id} className="mb-2 break-all" role="status">
            {t(views.find(([value]) => value === task.view_angle)?.[1] ?? task.view_angle)} · <Tag>{t(lookTaskLabel(task))}</Tag>{!task.submission_unknown && task.error} {task.task_id}
            <LookDelivery task={task} look={selected} looks={looks ?? []} busy={saving} setBusy={setSaving} onCommitted={onCommitted} />
            {task.archive_source && <span>{t('原任务')} · {task.archive_source}</span>}
            {task.archive_action && task.archive_action !== 'unavailable' &&
              <Button size="small" disabled={saving} onClick={async () => {
                setSaving(true)
                try { await StudioGenerationTasksService.recoverAppearanceArchive({ taskId: task.task_id }) }
                catch (e) { setError(apiErrorMessage(e)) }
                finally { setSaving(false) }
              }}>{t(task.archive_action === 'retrieve' ? '取回原图并重新归档' : '检查留存并重新归档')}</Button>}
            {task.status === 'failed' && !task.archive_action && !task.archive_successor && !task.archived_file_id && task.generation && selected.tasks?.find(item => item.view_angle === task.view_angle) === task &&
              <Button size="small" disabled={saving || generationDisabled} onClick={() => {
                const sourceId = task.generation?.look_image_id
                const source = selected.images.find(image => image.id === sourceId)
                if (sourceId && (!source || source.file_id !== task.generation?.references[0]?.file_id)) {
                  setError(t('图片不可用'))
                  return
                }
                onClose()
                onGenerate(selected, task, source)
              }}>{t('重试此角度')}</Button>}
            {task.generation && <Button type="link" onClick={() => setRecordId(task.task_id)}>{t('生成记录')}</Button>}
          </div>)}
          <Image.PreviewGroup key={selected.id} preview={{
            open: zoom !== undefined, current: zoom?.index,
            onOpenChange: visible => setZoom(visible ? {} : undefined),
            onChange: index => setZoom({ index }),
            actionsRender: (actions, { current }) => {
              const image = selected.images[current]
              if (!image) return actions
              const label = t(angleLabels[image.view_angle])
              const member = t('{{label}}图片 {{value2}}', { label, value2: current + 1 })
              const caption = [characterName, selected.name, member, image.is_primary && t('主图'),
                image.is_view_default && t('视角默认')].filter(Boolean).join(' · ')
              return <><span className="actor-zoom-caption">{caption}</span>{actions}</>
            },
          }}>
            {selected.images.map((image, index) => {
              const difference = differences.find(row => row.image_id === image.id)
              const batch = image.source === 'adopted'
                ? looks?.flatMap(item => item.tasks ?? []).find(task => task.archived_file_id === image.file_id)
                : image.source === 'generation' && selected.tasks?.find(task => task.generation?.file_id === image.file_id)
              const label = t(angleLabels[image.view_angle])
              const member = t('{{label}}图片 {{value2}}', { label, value2: index + 1 })
              return <div key={image.id} role="group" aria-label={member}
                className="mb-3 flex flex-wrap items-center gap-2">
                {targetImage === image && <Tag color="blue">{t('文件定位')}</Tag>}
                <Image width={90} alt={selected.name} src={buildFileDownloadUrl(image.file_id)} />
                <Button aria-label={t('放大{{alt}}', { alt: member })} onClick={() => setZoom({ index })}>{t('放大')}</Button>
                {label}
                <Button disabled={saving || generationDisabled || image.view_angle === 'UNKNOWN' ||
                  selected.tasks?.some(task => ['queued', 'running'].includes(task.status))} onClick={() => {
                  onClose()
                  onGenerate(selected, undefined, image)
                }}>{t('局部修改')}</Button>
                {projectId && <LookProfileDialog projectId={projectId} characterId={characterId} characterName={characterName}
                  lookName={selected.name} image={image} onReference={() => setProfileReference(image.file_id)} disabled={saving || !!selectionDisabled} />}
                {batch && <Button onClick={() => setRecordId(batch.task_id)}>{t('本图生成记录')}</Button>}
                {image.source === 'adopted' && <Tag>{t('另行采用')}</Tag>}
                {image.source === 'derived' && <Tag>{t('衍生')}</Tag>}
                {image.source === 'profile' && <Tag>{t('档案照 #{{id}}', { id: image.actual_actor?.profile_image_id })}</Tag>}
                {image.source === 'file' && <Tag>{t('文件管理')}</Tag>}
                {image.source === 'upload' && <Tag>{t('上传')}</Tag>}
                {image.is_primary ? <Tag>{t('主图')}</Tag> :
                  <Button disabled={saving || selectionDisabled} onClick={() => changeImage(image.id, 'primary')}>
                    {t('设为主图')}
                  </Button>}
                {image.view_angle !== 'UNKNOWN' && (image.is_view_default ? <Tag>{t('视角默认')}</Tag> :
                  <Button disabled={saving || selectionDisabled} onClick={() => changeImage(image.id, 'view-default')}>
                    {t('设为{{label}}默认图', { label })}
                  </Button>)}
                <LookAngleEditor key={image.view_angle} image={image} images={selected.images}
                  disabled={saving || selectionDisabled} onConfirm={body => changeImage(image.id, body)} />
                <Popconfirm
                  title={<span className="break-all">{selected.name} · {member}</span>}
                  onOpenChange={visible => setImageRemoval(visible ? selected : undefined)}
                  description={t((imageRemoval ?? selected).images.length === 1
                    ? '移除最后一张图片后，这套造型将不可用，套内参考将解除。原件保留在项目文件中。'
                    : '仅从本套移除，缺失的默认图在同一视角内补选。原件保留在项目文件中。')}
                  okText={t('确认移除')} cancelText={t('取消')} cancelButtonProps={{ autoInsertSpace: false }}
                  okButtonProps={{ danger: true }} overlayStyle={{ maxWidth: 'min(320px, 90vw)' }}
                  disabled={saving || selectionDisabled} onConfirm={() => changeImage(image.id, 'remove')}>
                  <Button danger disabled={saving || selectionDisabled}>{t('移除图片')}</Button>
                </Popconfirm>
                {!image.actual_actor && <Tag>{t('实际演员未记录')}</Tag>}
                {image.actual_actor ? <div className="break-all">
                  <ResourceDetails key={image.actual_actor.id} kind="actor" id={image.actual_actor.id}
                    label={t('演员')} performer={image.actual_actor.name} />
                  <Tag>{t(({ created: '设定创建', upload: '上传', library: '资产库导入', project: '项目转化' } as Record<string, string>)[image.actual_actor.origin] ?? '来源未提供')}</Tag>
                  <small>{image.actual_actor.id}</small>
                </div> : projectId && <DefaultActor projectId={projectId} actorId={null} disabled={saving}
                  onRecord={async actorId => {
                    const { data } = await StudioCharacterLooksService.recordCharacterLookActor({
                      characterId, lookId: selected.id, imageId: image.id, requestBody: { actor_id: actorId },
                    })
                    if (!data) throw new Error(t('结果不明，请用原请求重试'))
                    setLooks(previous => previous?.map(item => item.id !== selected.id ? item : {
                      ...item, images: item.images.map(member => member.id === data.id ? data : member),
                    }))
                  }} />}
                {image.actual_actor && difference && <div className="w-full">
                  {difference.retained
                    ? <div className="break-all">
                      <Tag role="status">{t('已保留此图')}</Tag>
                      {t('当前默认演员')} · {difference.actor_name} · {difference.actor_id}
                    </div>
                    : <ResourceComparison location={t('选角差异')} beforeLabel={t('定妆时')} afterLabel={t('当前默认演员')}
                      before={{ ...image.actual_actor, preview: <span>{t('原图与实际演员记录不变')}</span> }}
                      after={{ id: difference.actor_id, name: difference.actor_name, preview:
                        <Space wrap>
                          <Button disabled={saving || selectionDisabled} onClick={() => retain(difference)}>
                            {t('保留此图用于当前选角')}
                          </Button>
                          <Button disabled={saving || selectionDisabled || generationDisabled} onClick={() => {
                            const { tasks: _tasks, derived_from: _origin, ...expected_source } = selected
                            setDerivation({
                              name: Array.from(`${selected.name} · ${difference.actor_name}`).slice(0, 255).join(''),
                              request_id: crypto.randomUUID(), images: [], expected_source, remake_actor_id: difference.actor_id,
                            })
                          }}>{t('按新人重制')}</Button>
                        </Space> }} />}
                </div>}
              </div>
            })}
          </Image.PreviewGroup>
          <LookReferences value={selected.references} located={targetReference} />
          <dl>{notes.map(([field, label]) => selected[field] && <div key={field} className="mt-2">
            <dt className="font-medium">{t(label)}</dt>
            <dd className="whitespace-pre-wrap break-all">{selected[field]}</dd>
          </div>)}</dl>
        </section>}
    </Modal>
    {open && taskId && <TaskResultDialog key={taskId} taskId={taskId} onClose={() => setTaskId(undefined)} />}
    {open && record && generation && <Modal open title={t('生成记录')} footer={null} onCancel={() => setRecordId(undefined)}
      styles={{ body: { maxHeight: '65dvh', overflowY: 'auto' } }}>
      <div className="break-all">
        {generation.model_name} · {t(views.find(([value]) => value === record.view_angle)?.[1] ?? record.view_angle)}
        <Button type="link" onClick={() => { setTaskId(record.task_id); setRecordId(undefined) }}>{t('查看原任务')}</Button>
        <small className="block">{record.task_id}</small>
        {generation.actual_actor && <p>{t('实际演员 · {{name}}', { name: generation.actual_actor.name })} · {generation.actual_actor.id}</p>}
        <LookReferences value={generation.references} historicalNames={generation.reference_names ?? {}} />
        <p className="mt-3 whitespace-pre-wrap">{generation.execution_prompt}</p>
      </div>
    </Modal>}
    {/* 退出确认按次挂载，避免快速重试沿用上一轮正在关闭的弹窗。 */}
    {pending && <AssetDetailLeaveGuard navigationManaged dirty={dirty} busy={saving} detecting={false}
      canCancelDetection={false} cancellingDetection={false} partialSave={false} cancelDetection={async () => false}
      closeRequested onContinue={() => {
        setPending(undefined)
        if (pending.trigger instanceof HTMLElement) pending.trigger.focus({ preventScroll: true })
      }} onClose={() => leave(pending.id)} save={save} />}
  </>
}
