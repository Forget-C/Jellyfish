import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { profileSnapshot, readResourceImages } from '../resourceImages'
import { ActorPhotoComparison, photoAngles, type PhotoSelection } from './ActorPhotoComparison'
import { loadCurrentUser } from '../../../../store/useCurrentUser'
import { readWorkDraft, removeWorkDraft, workDraftPrefix, writeWorkDraft } from '../../../../store/workDraft'
import { Alert, Button, Space } from 'antd'
import { type ComponentProps, useEffect, useRef, useState } from 'react'
import { LinkedComparison } from '../../../../components/LinkedComparison'
import { TextComparison } from '../../../../components/TextComparison'
import { ASSET_FIELDS } from './AssetFactsFields'
import { useProjectStyleOptions } from '../../project/useProjectStyleOptions'
import { ApiError, StudioEntitiesService, type ActorLibraryUpdate } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { useUiText } from '../../../../uiText'
import type { Resource } from './ResourceEditorDrawer'

type Notes = Map<string, Map<string, string>>
export type ActorReviewEntry = { id: string; text: string; before: string; after: string }
type Group = ComponentProps<typeof LinkedComparison>['groups'][number]
type Change = { choice: 'after' | 'custom' | 'clear'; action: string; key: keyof Resource; label: string; before: string; value: string | string[] | null }
const display = (value: unknown) => Array.isArray(value) ? value.join('\n') : String(value ?? '')

const normalizeTags = (input: string) => [...new Set(input.split('\n').map(tag => tag.trim()).filter(Boolean))]

/** 重放回执不含新成员编号，重放时不能将后来新增的同角度照片认作原操作的副本。 */
async function verifyPhotos(targetId: string, photos: PhotoSelection, appendedIds?: Record<string, number>) {
  const rows = profileSnapshot(await readResourceImages('actor', targetId))
  const added = rows.filter(row => !photos.retained.some(old => row.id === old.id))
  if (photos.selected.length) {
    if (added.length !== photos.selected.length || photos.retained.some(old =>
      !rows.some(row => row.id === old.id && row.file_id === old.file_id && row.view_angle === old.view_angle))) return false
    if (photos.selected.some((source, index) => added[index].id !== appendedIds?.[source.id] ||
      added[index].view_angle !== source.view_angle)) return false
    // 原位置优先，未指定的位置仅按本次追加顺序补缺。重放没有原追加编号，无法确认身份。
    if (!photos.display.some(item => item.position === 'primary')) {
      const expected = photos.retained.find(row => row.is_primary) ?? added[0]
      if (!rows.some(row => row.id === expected.id && row.is_primary)) return false
    }
    for (const angle of new Set(photos.selected.map(row => row.view_angle))) {
      if (angle === 'UNKNOWN' || photos.display.some(item => item.position === 'view_default' && item.view_angle === angle)) continue
      const expected = photos.retained.find(row => row.view_angle === angle && row.is_view_default)
        ?? added.find(row => row.view_angle === angle)
      if (!rows.some(row => row.id === expected?.id && row.is_view_default)) return false
    }
  }
  return photos.display.every(choice => {
    const row = choice.appended ? added[photos.selected.findIndex(item => item.id === choice.id)]
      : rows.find(item => item.id === choice.id && item.file_id === choice.file_id)
    return row?.view_angle === choice.view_angle && (choice.position === 'primary' ? row.is_primary : row.is_view_default)
  })
}

/** 每轮从正式档案重读两端，编辑器里的未保存输入不参与核对。 */
export function ActorLibraryReview({ previewOpen, onPreview, drafts, onDraft, onUpdated, projectActorId, libraryId, reverse, onProjectUpdated, busy, setBusy }: {
  previewOpen: boolean; onPreview: (open: boolean) => void
  drafts: Map<string, ActorReviewEntry[]>
  onDraft: (key: string, entries: ActorReviewEntry[]) => void
  onUpdated: () => void
  projectActorId: string; libraryId: string; reverse: boolean; onProjectUpdated: (latest: Resource) => void
  busy: boolean; setBusy: (value: boolean) => void
}) {
  const t = useUiText()
  // 只复用同一方向的输入。重新进入时所有决定仍从保留目标开始。
  const [scope, setScope] = useState('')
  const [restored, setRestored] = useState<ActorReviewEntry[]>([])
  const [pair, setPair] = useState<[Resource, Resource]>()
  const [rejected, setRejected] = useState('')
  const [failed, setFailed] = useState(false)
  const { options } = useProjectStyleOptions()
  const [checkingPhotos, setCheckingPhotos] = useState(false)
  const [photos, setPhotos] = useState<PhotoSelection>({ selected: [], retained: [], display: [] })
  const missingAngles = new Set<string>(photos.selected.map(row => row.view_angle))
  missingAngles.delete('UNKNOWN')
  for (const row of photos.retained) if (row.is_view_default) missingAngles.delete(row.view_angle)
  for (const item of photos.display) if (item.position === 'view_default') missingAngles.delete(item.view_angle)
  const photoChanged = !!(photos.selected.length || photos.display.length)
  const previewButton = useRef<HTMLButtonElement>(null)
  const [preview, setPreview] = useState<Change[]>()
  const [unconfirmed, setUnconfirmed] = useState<ActorLibraryUpdate>()
  const [feedback, setFeedback] = useState('')
  const [done, setDone] = useState(false)
  const [retry, setRetry] = useState<{ scope: string; changes: Change[]; photos?: PhotoSelection }>()
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  useEffect(() => {
    let active = true
    void Promise.all([StudioEntitiesApi.get('actor', projectActorId), StudioEntitiesApi.get('actor', libraryId)])
      .then(async ([{ data: project }, { data: library }]) => {
        if (!active) return
        const published = project?.library_copy_id === libraryId && library?.source_id === projectActorId &&
          library.source_kind === 'actor' && library.origin === 'project'
        const imported = project?.source_id === libraryId && project.source_kind === 'actor' && project.origin === 'library'
        if (project?.id !== projectActorId || !project.project_id || library?.id !== libraryId || library.project_id ||
          !(published || imported)) setFailed(true)
        else {
          if (!(reverse ? project.can_update_actor : project.can_publish_actor) ||
            [project, library].some(actor => actor.origin !== 'created' && !actor.details_editable)) {
            setPair([project as Resource, library as Resource])
            return
          }
          const owner = await loadCurrentUser(true)
          if (!active || !owner) { if (active) setFailed(true); return }
          const key = workDraftPrefix('person', owner, JSON.stringify([project.project_id, 'actor-review', projectActorId, libraryId, reverse])) + 'text'
          if (retry && retry.scope !== key) { setFailed(true); return }
          const entries: ActorReviewEntry[] = drafts.get(key) ?? readWorkDraft(key)?.entries ?? []
          if (entries.length) onDraft(key, entries)
          setScope(key)
          setRestored(entries)
          setPair([project as Resource, library as Resource])
        }
      }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [projectActorId, libraryId, drafts, reverse, onDraft, retry])
  const title = t('资料对照')
  if (!pair) return <TextComparison title={title} beforeLabel="" afterLabel="" state={failed ? 'error' : 'loading'} />
  const [project, library] = pair
  const [source, target] = reverse ? [library, project] : pair
  const sourceId = source.id
  const targetId = target.id
  const beforeLabel = (reverse ? t('项目资源') : t('资产库')) + ' · ' + target.name
  const afterLabel = (reverse ? t('资产库') : t('项目资源')) + ' · ' + source.name
  const success = reverse ? t('已更新项目演员') : project.library_copy_id === libraryId ? t('已更新入库副本') : t('已更新导入来源')
  if (!scope) return <Alert message={t('当前无法更新演员资料')} />
  const fields: { key: keyof Resource; label: string; maxLength?: number; choices?: string[] }[] = [
    ...ASSET_FIELDS.actor, { key: 'supplementary_info', label: '补充信息', maxLength: 8000 },
    { key: 'tags', label: '标签' },
    { key: 'visual_style', label: '画面表现形式', choices: options.visualStyles.map(item => item.value) },
    { key: 'style', label: '题材风格', choices: Object.values(options.stylesByVisual).flat().map(item => item.value) },
  ]
  const actions = {
    before: reverse ? t('保留项目值') : t('保留库端'),
    after: reverse ? t('采用库端值') : t('采用项目值'),
    custom: t('手改'), clear: t('明确清空'),
  }
  const groups: Group[] = []
  const same: string[] = []
  const unreadable: string[] = []
  for (const { key, label, choices } of fields) {
    const subject = t(label)
    if ([source[key], target[key]].some(value => key === 'tags'
      ? !Array.isArray(value) || value.some(tag => typeof tag !== 'string')
      : typeof value !== 'string' && !(value === null && key !== 'supplementary_info'))) {
      unreadable.push(subject)
      continue
    }
    const before = display(target[key])
    const after = display(source[key])
    if (JSON.stringify(target[key]) === JSON.stringify(source[key]) || (!before.trim() && !after.trim())) {
      same.push(subject)
      continue
    }
    const allowed: Group['allowed'][number][] = ['before']
    if (after.trim()) allowed.push('after')
    allowed.push('custom')
    if (before.trim() && !(choices && target.origin === 'created')) allowed.push('clear')
    const previous = retry?.changes.find(change => change.key === key)
    const initial = previous && allowed.includes(previous.choice) ? previous.choice : 'before'
    groups.push({ id: key, items: [{ id: key, subject, before, after }], allowed, initial, batch: true,
      note: [!after.trim() && t('来源为空，保留目标值'), key === 'tags' && t('手改标签时每行一个'),
        choices?.join(' / ')].filter(Boolean).join(' · ') })
  }
  const notes: Notes = new Map()
  const changed: string[] = []
  for (const entry of restored) {
    const item = groups.find(group => group.id === entry.id)?.items[0]
    if (!item) continue
    notes.set(entry.id, new Map([[entry.id, entry.text]]))
    if (item.before !== entry.before || item.after !== entry.after) changed.push(item.subject)
  }
  for (const change of retry?.changes ?? []) {
    if (change.choice === 'custom' && !notes.has(change.key))
      notes.set(change.key, new Map([[change.key, display(change.value)]]))
  }
  function persist(entries: ActorReviewEntry[]) {
    onDraft(scope, entries)
    try {
      if (entries.length) writeWorkDraft(scope, { entries })
      else removeWorkDraft(scope)
    } catch { setFeedback(t('暂存失败，请勿关闭页面')) }
  }
  function edit(value: Notes) {
    const entries = restored.filter(entry => !value.has(entry.id))
    for (const [id, values] of value) {
      const item = groups.find(group => group.id === id)?.items[0]
      const text = values.get(id)
      if (item && text?.trim() && text !== item.after && text !== item.before)
        entries.push({ id, text, before: item.before, after: item.after })
    }
    persist(entries)
  }
  async function submit(changes: Change[]) {
    const selected = (actor: Resource) => Object.fromEntries(changes.map(({ key }) => [key, actor[key]]))
    const clear = changes.filter(change => !display(change.value)).map(change => change.key)
    const requestBody: ActorLibraryUpdate = unconfirmed ?? {
      request_id: requestId, target_id: targetId, expected_source: selected(source), expected_target: selected(target),
      values: Object.fromEntries(changes.filter(change => !clear.includes(change.key)).map(item => [item.key, item.value])),
      clear,
      ...(photos.display.length ? { display_choices: photos.display } : {}),
      ...(photos.selected.length ? { append_images: photos.selected, retained_images: photos.retained } : {}),
    }
    setRejected('')
    let accepted = false
    setBusy(true)
    try {
      const { data: receipt } = await StudioEntitiesService.updateActorLibraryCopy({ entityId: sourceId, requestBody })
      accepted = true
      setUnconfirmed(undefined)
      onUpdated()
      persist((drafts.get(scope) ?? restored).filter(entry => !changes.some(change =>
        change.choice === 'custom' && change.key === entry.id &&
        display(change.value) === (entry.id === 'tags' ? display(normalizeTags(entry.text)) : entry.text))))
      setDone(true)
      const [{ data }, { data: other }, photosMatch] = await Promise.all([
        StudioEntitiesApi.get('actor', targetId), StudioEntitiesApi.get('actor', sourceId),
        photoChanged ? verifyPhotos(targetId, photos, receipt?.appended_ids) : true,
      ])
      if (reverse && data?.id === projectActorId) onProjectUpdated(data as Resource)
      const current = data as Resource
      setFeedback(receipt?.request_id === requestBody.request_id && receipt?.target_id === targetId &&
        photosMatch && current?.id === targetId && other?.id === sourceId &&
        changes.every(({ key, value }) => JSON.stringify(current[key]) === JSON.stringify(value))
        ? success : t('更新已提交，请重新核对当前资料'))
    } catch (error) {
      // 网络中断后只允许原样重送，保留提交标识和完整预览，避免重复补图。
      if (!accepted && error instanceof TypeError) {
        setUnconfirmed(requestBody)
        return
      }
      setUnconfirmed(undefined)
      // 仅明确拒绝的提交可重新预览。重读时重新验证双方关系、权限与草稿归属。
      if (error instanceof ApiError && error.request.method === 'POST' && error.status === 409) {
        setRetry({ scope, changes, photos: photoChanged ? photos : undefined })
        setCheckingPhotos(photoChanged)
        setPhotos({ selected: [], retained: [], display: [] })
        setRequestId(crypto.randomUUID())
        setPair(undefined)
        setScope('')
        setPreview(undefined)
      } else if (!accepted && error instanceof ApiError && error.request.method === 'POST' &&
        [400, 422, 503].includes(error.status)) {
        setRejected(apiErrorMessage(error))
      } else setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  if (unconfirmed && preview) return <Alert type="warning" message={t('未收到更新回执，可按原内容重试')}
    action={<Button loading={busy} onClick={() => void submit(preview)}>{t('重试更新')}</Button>} />
  if (failed) return <Alert type="warning" message={done ? t('更新已提交，重读失败') : t('无法确认更新结果，请返回重新核对资料及权限')} />
  if (done) return <Alert type={feedback && feedback !== success ? 'warning' : 'success'} message={feedback || t('正在重读目标演员')} />
  return <div className="resource-editor-fields">
    <p>{afterLabel} → {beforeLabel}</p>
    <p>{project.library_copy_id === libraryId
      ? t('此库演员由项目演员入库。本次只更新箭头指向的演员。')
      : t('项目演员由此库演员导入。本次只更新箭头指向的演员。')}</p>
    <p>{t('仅核对已保存的资料，改名请返回编辑。')}</p>
    {!!notes.size && <Alert message={t('有未提交的手改内容，请选择手改核对') + ' · ' +
      groups.filter(group => notes.has(group.id)).map(group => group.items[0].subject).join('、')} />}
    {retry && <Alert type="warning" message={t('资料已变化，请重新核对')}
      description={retry.changes.map(change => <div key={change.key} style={{ overflowWrap: 'anywhere' }}>
        {t('上次选择')} · {change.label} · {change.action} · {change.before || '—'} → {display(change.value) || '—'}
      </div>)} />}
    {!retry && !!changed.length && <Alert type="warning" message={t('资料已变化，请重新核对') + ' · ' + changed.join('、')} />}
    {!!unreadable.length && <Alert type="warning" message={t('资料不可读') + ' · ' + unreadable.join('、')} />}
    {!!same.length && <p>{t('两侧内容相同')} · {same.join('、')}</p>}
    <div hidden={!!preview}><ActorPhotoComparison selection={photos} retry={checkingPhotos ? retry?.photos : undefined}
      onSelection={next => { setPhotos(next); setCheckingPhotos(false) }} beforeId={targetId} afterId={sourceId} beforeLabel={beforeLabel} afterLabel={afterLabel}
      previewOpen={previewOpen} onPreview={onPreview} /></div>
    {!groups.length && !preview && photoChanged &&
      <Button ref={previewButton} onClick={() => setPreview([])}>{t('预览更新')}</Button>}
    {preview && <>
      {!!photos.selected.length && <>
        <strong>{t('追加档案照')} · {photos.selected.length}</strong>
        <p>{photos.selected.map(row => '#' + row.id).join('、')}</p>
        {!photos.retained.some(row => row.is_primary) && !photos.display.some(item => item.position === 'primary') &&
          <div>{t('自动补缺')} · {t('主图')} · #{photos.selected[0].id}</div>}
        {[...missingAngles].map(view => <div key={view}>{t('自动补缺')} · {t(photoAngles[view] ?? view)} · {t('视角默认')} · #{photos.selected.find(row => row.view_angle === view)?.id}</div>)}
        {photos.retained.map(row => <div key={row.id}>{t('保留档案照')} · #{row.id}</div>)}
      </>}
      {photos.display.map(item => <div key={item.position + item.id}>
        {t(photoAngles[item.view_angle] ?? item.view_angle)} · {item.position === 'primary' ? t('设为主图') : t('设为视角默认')} · {item.previous_id ? '#' + item.previous_id : '—'} → {item.appended && t('追加档案照') + ' '}#{item.id}
      </div>)}
      {groups.filter(group => !preview.some(change => change.key === group.id)).map(({ id, items: [item] }) =>
        <p key={id} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {actions.before} · {item.subject} · {item.before || '—'}
        </p>)}
      {preview.map(({ key, action, label, before, value }) => <TextComparison key={key} title={label} compact
        subject={action + ' · ' + label}
        beforeLabel={beforeLabel} afterLabel={t('更新后') + ' · ' + target.name}
        state={{ before, after: display(value) }} />)}
      {rejected && <Alert type="error" message={rejected} />}
      <Space wrap>
        <Button disabled={busy} onClick={() => {
          setPreview(undefined)
          requestAnimationFrame(() => previewButton.current?.focus())
        }}>{t('取消预览')}</Button>
        <Button type="primary" loading={busy} onClick={() => void submit(preview)}>{t('确认更新')}</Button>
      </Space>
    </>}
    {!!groups.length && <div hidden={!!preview}><LinkedComparison submitRef={previewButton} groups={groups}
      bulk={{ saved: notes, onDrafts: edit,
        scope: t('可批量处理'), excluded: t('未纳入'), filtered: t('筛选外'),
        keep: t('批量保留'), accept: t('批量采用'), reverse: t('字段倒序'), compact: t('紧凑布局'), reset: t('显示全部字段') }}
      labels={{ before: beforeLabel, after: afterLabel, custom: actions.custom, clear: actions.clear, filter: t('筛选字段'), pending: t('待核对'),
        submit: t('预览更新'), change: t('资料对照'), keep: actions.before, accept: actions.after }}
      feedback={feedback} onSubmit={({ decisions }) => {
        const changes: Change[] = []
        const errors: string[] = []
        for (const { id, choice, values } of decisions) {
          if (choice === 'before') continue
          const field = fields.find(item => item.key === id)!
          const { key, maxLength, choices } = field
          const label = t(field.label)
          const input = values[0].value
          let value: Change['value'] = input
          if (choice === 'clear') value = key === 'tags' ? [] : key === 'supplementary_info' ? '' : null
          else if (!input.trim()) errors.push(label + ' · ' + t('请填写内容或选择允许的清空操作'))
          else if (maxLength && [...input].length > maxLength) errors.push(label + ' · ' + t('最多') + ' ' + maxLength)
          else if (choices && !choices.includes(input)) errors.push(label + ' · ' + choices.join(' / '))
          else if (key === 'tags') value = choice === 'after' ? source.tags! :
            normalizeTags(input)
          if (JSON.stringify(value) !== JSON.stringify(target[key])) changes.push({ key, choice, action: actions[choice], label, before: display(target[key]), value })
        }
        if (checkingPhotos) return setFeedback(t('加载中'))
        if (errors.length || (!changes.length && !photoChanged)) setFeedback(errors.join(' / ') || t('没有选中变化'))
        else { setFeedback(''); setPreview(changes) }
      }} /></div>}
  </div>
}
