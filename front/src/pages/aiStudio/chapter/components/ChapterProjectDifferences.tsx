import { ChapterSourceLink } from './ChapterSourceLink'
import { Alert, Button, Input, Modal, Space } from 'antd'
import { useEffect, useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import { StudioChaptersService, type ProjectDifference, type SuggestionChoice } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { StoryEvidence, fields } from '../../project/ProjectWorkbench/tabs/StoryEvidence'
import { StoryReviewItems } from '../../project/ProjectWorkbench/tabs/StoryReviewItems'
import catalog from '../../storyFields.json'

const published = (item: ProjectDifference) => ['追加出处', '采用关系', '采用称谓', '采用属性', '新建故事角色', '更新故事角色'].includes(item.decision ?? '')
const resolved = (item: ProjectDifference) => published(item) || ['拒绝本次', '明确排除', '仅保留本章'].includes(item.decision ?? '')
const changed = (item: ProjectDifference) => !resolved(item) && !['一致', '追加出处'].includes(item.kind)
const consequences = {
  追加出处: '请确认原句能独立支持该事实。只追加出处，不修改原值或适用条件。',
  新建故事角色: '仅新建所选阶段，不改写其他章节或制作资料',
  更新故事角色: '仅为该阶段补充特征，保留已有资料和出处',
  采用属性: '只补充所选属性，保留其他值和正式章稿出处',
  采用关系: '确认该关系长期或跨章适用，将按所示方向和范围加入项目。临时作用请仅保留本章',
  采用称谓: '将本条称谓和适用条件加入项目，保留正式章稿出处。失去支持时暂停采用',
  仅保留本章: '同一依据不再建议、写入项目或追加出处。允许按权限查证正式章内判断',
  暂缓: '保留本章待办，稍后继续核对',
  拒绝本次: '结束本章本轮建议，有新依据时可重新核对',
  明确排除: '对项目内各章相同目标、具体值与条件持续生效，直到显式修订',
  修订决定: '撤销项目排除，按各章当前依据和原有决定重新核对',
}
function actions(item: ProjectDifference): SuggestionChoice['action'][] {
  if (item.kind === '一致' || published(item) || item.decision === '拒绝本次' || item.decision === '仅保留本章') return []
  if (item.decision === '明确排除') return ['修订决定']
  const options: SuggestionChoice['action'][] = ['仅保留本章', '暂缓', '拒绝本次', '明确排除']
  if (item.kind === '追加出处') options.unshift('追加出处')
  if (item.role && item.kind === '新增') options.unshift('新建故事角色')
  if (item.role && item.kind === '补充') options.unshift('更新故事角色')
  if (['新增', '补充'].includes(item.kind) && item.field in catalog.fields && item.field !== 'category') options.unshift('采用属性')
  if (item.kind === '新增' && item.field === 'relation') options.unshift('采用关系')
  if (item.kind === '补充' && item.field === 'aliases' && item.value === item.excerpt) options.unshift('采用称谓')
  return options
}

/** 同名不代表同一事实。只合并同一目标、字段、具体值和全部限定相同的正式称谓。 */
function sameAliases(items: ProjectDifference[]) {
  const groups = new Map<string, ProjectDifference[]>()
  for (const item of items) {
    if (item.decision || !actions(item).includes('采用称谓') || !item.sentence) continue
    const key = JSON.stringify([item.target, item.field, item.value, Object.entries(item.conditions ?? {}).sort()])
    const group = groups.get(key) ?? []
    if (group.length < 32 && !group.some(other => other.chapter_id === item.chapter_id || other.sentence?.trim() === item.sentence?.trim())) {
      group.push(item)
      groups.set(key, group)
    }
  }
  return new Map([...groups.values()].filter(rows => rows.length > 1).map(rows => [rows[0], rows]))
}

/** 两处可复用同一批已保存的具体值。收起一致项，不把查看当作提交。 */
export function ProjectDifferenceReview({ items, refresh, onUnavailable }: {
  items: ProjectDifference[]; refresh: () => Promise<void>; onUnavailable: () => void
}) {
  const t = useUiText()
  const [choice, choose] = useState<{ item: ProjectDifference; action: SuggestionChoice['action']; group?: ProjectDifference[]; grouping?: SuggestionChoice['grouping'] }>()
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const submit = async () => {
    if (!choice || saving) return
    const { item, action } = choice
    setSaving(true)
    try {
      await StudioChaptersService.decideSuggestion({
        projectId: item.project_id!, chapterId: item.chapter_id!, requestBody: {
          token: item.token!, action, reason, grouping: choice.grouping,
          additional: choice.group?.slice(1).map(row => ({ chapter_id: row.chapter_id!, token: row.token! })),
        },
      })
      await refresh()
      choose(undefined)
    } catch { setError(true) }
    finally { setSaving(false) }
  }
  const changes = items.filter(changed)
  const groups = sameAliases(changes)
  const same = items.filter(item => !changed(item) && !resolved(item))
  const done = items.filter(resolved)
  const labels: Record<string, string> = { role: '故事角色', aliases: '称谓', kind: '主类型', identity: '身份', relation: '关系' }
  const title = (item: ProjectDifference) => [item.name, t(item.kind),
    t(catalog.fields[item.field as keyof typeof catalog.fields]?.label ?? labels[item.field] ?? item.field)].join(' · ')
  const render = (item: ProjectDifference) => <article key={JSON.stringify(item)} style={{ overflowWrap: 'anywhere' }}>
    {groups.has(item) && <fieldset>
      <legend>{t('多章同一称谓')} · {item.name} · {item.value} · {Object.values(item.conditions ?? {}).join('、')}</legend>
      {groups.get(item)?.map(row => <p key={row.token}>{t('第 {{index}} 章', { index: row.chapter_index })} · {t('支持')} · {row.sentence}</p>)}
      <Space wrap>{(['各章独立支持', '各章须合读'] as const).map(grouping =>
        <Button key={grouping} onClick={() => {
          choose({ item, action: '采用称谓', grouping, group: groups.get(item) }); setReason(''); setError(false)
        }}>{t(grouping)}</Button>)}</Space>
    </fieldset>}
    <TextComparison title={title(item)} subject={t(item.reason)} beforeLabel={t('已有值')} afterLabel={t('本章发现')}
      state={{ before: item.before.join('、'), after: item.value }} />
    <p>{t('第 {{index}} 章', { index: item.chapter_index })} · {t('本章出处')} · #{item.start + 1}「{item.excerpt}」</p>
    {item.chapter_id && item.project_id && item.excerpt && <ChapterSourceLink
      chapterId={item.chapter_id} projectId={item.project_id} onUnavailable={onUnavailable} start={item.start} excerpt={item.excerpt}
      judgment={[item.name, item.value, ...Object.values(item.conditions ?? {})].join(' · ')}
      verify={async () => {
        const { data } = await StudioChaptersService.chapterProjectDifferences({ chapterId: item.chapter_id! })
        return !!data?.some(row => row.token === item.token && row.owner === item.owner && row.start === item.start)
      }} />}
    <p>{t('适用条件')} · {Object.values(item.conditions ?? {}).join('、') || t('未注明')}</p>
    {item.role && <p>{t('阶段特征')} · {item.role.traits.join('、') || t('暂无')}</p>}
    <p>{t('项目依据')} · {item.support?.join('、') || t('暂无')}</p>
    <p>{t('反证')} · {item.against?.join('、') || t('暂无')}</p>
    <p>{t('影响')} · {t(item.impact)}</p>
    {item.kind === '冲突' && item.field === 'relation' && item.project_id && item.conditions?.relation &&
      <StoryEvidence subject={{ project_id: item.project_id, id: item.conditions.relation }} />}
    {item.kind === '冲突' && <details>
      <summary>{t('区分变化与反证')}</summary>
      <dl>
        <dt>{t('剧情变化')}</dt><dd>{t('前后时期分别成立，请核对起止时间。')}</dd>
        <dt>{t('后文揭示')}</dt><dd>{t('对照新证据与当时视点，保留人物原有认知。')}</dd>
        <dt>{t('分析错判')}</dt><dd>{t('回原章核对所指、对白和误认，修正错误判断。')}</dd>
        <dt>{t('主动改设定')}</dt><dd>{t('请在项目中明确修订，保留原决定和理由。')}</dd>
        <dt>{t('来源失效')}</dt><dd>{t('核对剩余支持。无权或暂时读不到原句不会撤回出处。')}</dd>
      </dl>
    </details>}
    {item.decision && <p>{t(published(item) ? '已正式更新' : item.decision)} · {item.decision_reason} · {t(item.decision === '明确排除' ? '整个项目' : item.decision === '仅保留本章' ? '本章同一依据' : '本章本轮')}</p>}
    <Space wrap>{actions(item).map(action => <Button key={action} onClick={() => {
      choose({ item, action }); setReason(''); setError(false)
    }}>{t(action)}</Button>)}</Space>
  </article>
  return <Space direction="vertical" style={{ width: '100%' }}>
    <p>{t('仅核对正式保存的章稿。需要新的语义判断时，请主动发起分析。')}</p>
    <strong>{t('待处理')} · {changes.length}</strong>
    <StoryReviewItems key={changes.length} items={changes} title={title} summary={changes.map(title).join('、')}>{render}</StoryReviewItems>
    {same.length > 0 && <details open={!changes.length}><summary>{t('一致项')}</summary>{same.map(render)}</details>}
    {done.length > 0 && <details open={!changes.length}><summary>{t('已处理')} · {done.length}</summary>{done.map(render)}</details>}
    <Modal open={!!choice} title={choice && t(choice.action)} onCancel={() => !saving && choose(undefined)}
      onOk={() => void submit()} confirmLoading={saving} okButtonProps={{ disabled: !reason.trim() }} okText={t('确认决定')}>
      <p>{choice?.item.name} · {choice?.item.value} · {choice && t(consequences[choice.action])}</p>
      {choice && (choice.action === '追加出处' || choice.item.field === 'relation') &&
        <p>{t('适用条件')} · {Object.entries(choice.item.conditions ?? {}).map(([key, value]) =>
          [t(fields[key] ?? key), value].join(' · ')).join('、') || t('未注明')}</p>}
      {choice?.action === '追加出处' && <>
        <p>{t('第 {{index}} 章', { index: choice.item.chapter_index })} · {choice.item.sentence}</p>
        <strong>{t('请排除项目回传、大纲复述和循环转引')}</strong>
      </>}
      {choice?.item.role && <>
        <p>{t('已有值')} · {choice.item.before.join('、')}</p>
        <p>{t('适用条件')} · {choice.item.conditions?.scope} · {choice.item.role.traits.join('、')}</p>
        <p>{t('本章出处')} · {choice.item.excerpt}</p>
        <strong>{t('可读章节关联（保持原状）')}</strong>
        {choice.item.role.links.map(link => <p key={link}>{link}</p>)}
      </>}
      {choice?.group && <>
        <strong>{t(choice.grouping!)} · {t('请排除项目回传、大纲复述和循环转引')}</strong>
        {choice.group.map(row => <p key={row.token}>{t('第 {{index}} 章', { index: row.chapter_index })} · {row.sentence}</p>)}
      </>}
      <Input.TextArea aria-label={t('决定理由')} placeholder={t('决定理由')} maxLength={255} value={reason}
        disabled={saving} onChange={event => setReason(event.target.value)} />
      {error && <Alert type="error" message={t('未能确认结果，请重新核对当前建议与权限')} />}
    </Modal>
  </Space>
}

type ReviewScope = { chapterId: string; projectId?: never; confirmChapter?: () => void } | { chapterId?: never; projectId: string; confirmChapter?: never }

export function ChapterProjectDifferences({ chapterId, projectId, confirmChapter }: ReviewScope) {
  const t = useUiText()
  const [items, setItems] = useState<ProjectDifference[]>([])
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!chapterId) return
    let active = true
    const request = StudioChaptersService.chapterProjectDifferences({ chapterId })
    request.then(({ data }) => { if (active) setItems(data ?? []) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false; request.cancel() }
  }, [chapterId])
  const [busy, setBusy] = useState(false)
  const review = async () => {
    setBusy(true)
    try {
      const { data } = await (chapterId !== undefined
        ? StudioChaptersService.chapterProjectDifferences({ chapterId })
        : StudioChaptersService.projectSuggestions({ projectId }))
      setItems(data ?? [])
      setOpen(true)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  if (failed) return <Button loading={busy} onClick={() => { setFailed(false); void review() }}>{t('重试核对项目资料')}</Button>
  if (chapterId && !items.length) return null
  const count = items.filter(changed).length
  const chapterLabel = count ? t('查看差异') + ' · ' + count
    : items.some(resolved) ? t('查看已处理') : t('查看一致项')
  return <>
    {confirmChapter && <Button title={t('保存本章，保留未处理的项目建议')} onClick={confirmChapter}>{t('仅确认本章')}</Button>}
    <Button loading={busy} onClick={() => void review()}>{projectId ? t('章节建议') : chapterLabel}</Button>
    <Modal destroyOnHidden title={t('项目资料核对')} open={open} width={760} footer={null} onCancel={() => setOpen(false)}>
      {open && (items.length ? <ProjectDifferenceReview items={items} refresh={review} onUnavailable={() => { setItems([]); void review() }} /> : t('暂无章节建议'))}
    </Modal>
  </>
}
