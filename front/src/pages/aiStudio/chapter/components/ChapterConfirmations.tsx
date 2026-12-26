import { LoadingOutlined } from '@ant-design/icons'
import { Alert, Button, Checkbox, Input, Modal, Radio, Space } from 'antd'
import { useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import type { IdentityImpact, RoleChanges, StoryIdentity } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import catalog from '../../storyFields.json'
import { ProjectIdentityLink } from './ProjectIdentityLink'
import { ReviewCards } from './ReviewCards'
import type { RoleDraft } from './StoryRoles'

type Review = NonNullable<RoleChanges['review']>
type Quote = { start: number; excerpt: string }
type Correction = {
  changes: RoleChanges
  person: StoryIdentity
  impact: {
    before: StoryIdentity['attributes']
    original: { project_revision: number; role_matches?: (Quote & { name: string })[] }
    revision: number
    aliases: (Quote & { conditions?: string | Record<string, string> })[]
    attributes: StoryIdentity['attributes']
    roles: (Quote & { name: string; scope: string })[]
    relations: (Quote & { forward: string; scope: string })[]
    sources: (Quote & { kind: string; history: number; groups: number[]; request: string })[]
  }
}
type Conflict = {
  key: string; name: string
  aliases: (Quote & { conditions?: Record<string, string> | string })[]
  candidate: { evidence: Quote; reason: string; uncertainty: string }
  mention: Quote & { question: { counterevidence: Quote[]; impact: string; suggestion: string }
    review?: Review & { paused: boolean } }
}
const actions: Review['action'][] = ['保留原值', '纠正', '补充解释', '重新开放', '暂缓']
const quote = (row: Quote) => '#' + (row.start + 1) + '「' + row.excerpt + '」'
type Field = Quote & {
  key: string; confirmed: boolean; kind: 'name' | 'type' | 'alias' | 'basis'
  value: string | Record<string, string>
  conflict?: { candidate: Field['value'] | null }
}
type Option = {
  fields?: Field[]
  key: string
  kind: 'identity' | 'role' | 'reference' | 'stage'
  name: string
  identity?: string
  scope?: string
  traits?: string[]
  excerpt: string
  start: number
  reason: string
  evidence: { excerpt: string }[]
  effective: boolean
  confirmed: boolean
  retained: boolean
  owner?: string
  project_ids?: string[]
  recommendation?: Pick<StoryIdentity, 'id' | 'revision'> & { name: string; basis: string }
  project_review?: string
  project_role_id?: string
  role_decision?: string
}

/** 只有服务端依据本章当前资料返回的选择键可随草稿保存。 */
export function ChapterConfirmations({ projectId, disabled, draft, stage, preview }: {
  projectId?: string
  disabled: boolean
  draft?: RoleDraft
  stage: (value?: RoleDraft) => void
  preview: (changes: RoleChanges) => Promise<IdentityImpact>
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<Option[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [error, setError] = useState('')
  const [retain, setRetain] = useState(false)
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [decisions, setDecisions] = useState<Review[]>([])
  const decide = (decision: Review) => setDecisions(items => [...items.filter(item => item.key !== decision.key), decision])
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = draft?.changes.selections
  const [links, setLinks] = useState<string[]>([])
  const suggestions = rows.flatMap(row => row.recommendation ? [{ ...row, target: row.recommendation }] : [])
  const [correction, setCorrection] = useState<Correction>()
  const link = async (targets: { key: string; id: string; revision: number }[], amend?: { from: string; person: StoryIdentity }) => {
    setBusy(true)
    setError('')
    try {
      const changes = { edits: {}, correct_from: amend?.from, project_matches: Object.fromEntries(targets.map(row => [row.key, row.id])) }
      const { evidence, confirmation } = await preview(changes)
      if (!confirmation || targets.some(row => !evidence.some(item =>
        item.key === row.key && item.project_revision === row.revision))) {
        throw new Error(t('项目身份已变化，请重新查找'))
      }
      if (amend) {
        if (!evidence[0]?.correction) throw new Error(t('预览失败'))
        setCorrection({ changes: { ...changes, confirmation }, person: amend.person, impact: evidence[0].correction })
        return
      }
      stage({ changes: { ...changes, confirmation }, groups: {} })
      setOpen(false)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const review = async (submit: boolean) => {
    setBusy(true)
    setOpen(true)
    setError('')
    if (!submit) {
      setRows([])
      setLinks([])
      setConflicts([])
      setReady(false)
      setSelected([])
      setRetain(false)
      setDecisions([])
    }
    try {
      const changes = { edits: {}, reviews: submit && decisions.length ? decisions : undefined, selections: submit ? selected : [], retain_in_chapter: submit && retain }
      const result = await preview(changes)
      if (submit) {
        if (!result.confirmation) throw new Error(t('预览失败'))
        stage({ changes: { ...changes, confirmation: result.confirmation }, groups: {} })
        setOpen(false)
      } else {
        setConflicts(result.conflicts as Conflict[])
        const previous = draft?.changes.reviews ?? (draft?.changes.review ? [draft.changes.review] : [])
        setDecisions(previous.filter(item => (result.conflicts as Conflict[]).some(row => row.key === item.key)))
        setReady(true)
        setRows(result.evidence as Option[])
        setRetain(draft?.changes.retain_in_chapter ?? false)
        const keys = (result.evidence as Option[]).flatMap(row => [row.key, ...(row.fields ?? []).map(field => field.key)])
        setSelected((pending ?? []).filter(key => keys.includes(key)))
      }
    } catch (cause) {
      setError(apiErrorMessage(cause) || t('预览失败'))
    } finally { setBusy(false) }
  }
  const fields = { name: t('姓名'), type: t('类型'), alias: t('称谓条件'), basis: t('依据') }
  const display = (kind: Field['kind'], value: Field['value'] | null) => {
    if (value === null) return t('待定')
    if (typeof value === 'string') return kind === 'type' ? t(catalog.kinds[value as keyof typeof catalog.kinds]) : value
    return kind === 'basis' ? value.reason : Object.values(value).join('、')
  }
  const labels = { identity: t('身份'), role: t('角色'), stage: t('保留阶段未定'), reference: t('保留未决') }
  return <>
    <Button disabled={disabled || (!!draft && !pending)} onClick={() => void review(false)}>{t('确认本章')}</Button>
    {draft?.changes.project_matches && <Button disabled={disabled} onClick={() => stage()}>{t('撤销待保存关联')}</Button>}
    {pending && <Button disabled={disabled} onClick={() => stage()}>{t('撤销待保存确认')} ({pending.length + (draft?.changes.reviews?.length ?? Number(!!draft?.changes.review))})</Button>}
    <Modal open={open} title={t('确认本章')} width={720} closable={!busy} keyboard={!busy} maskClosable={!busy}
      onCancel={() => setOpen(false)} styles={{ body: { maxHeight: '55dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      footer={<Space wrap>
        <span>{t('已选')} {selected.length + decisions.length}</span>
        <Button disabled={busy} onClick={() => setOpen(false)}>{t('取消')}</Button>
        {/* 快速失败时图标随请求直接卸载，避免退场动画残留并改变重试按钮名称。 */}
        <Button type="primary" aria-busy={busy} icon={busy ? <LoadingOutlined aria-hidden /> : undefined}
          disabled={busy || disabled || !ready || (!selected.length && !decisions.length)}
          onClick={() => void review(true)}>{t('确认所选到草稿')}</Button>
      </Space>}>
      <p>{t('仅确认所选归属，保存章节后生效。身份与阶段分别确认，未选项保持原状。')}</p>
      <p>{t('已提交的候选通过核验并采用后才在本章生效。保留未决不确定所指或阶段，只限制依赖该判断的工作。')}</p>
      {error && <Alert type="error" message={error} />}
      {!ready && !!error && <Button onClick={() => void review(false)}>{t('重试')}</Button>}
      {ready && <>
        {rows.filter(row => row.project_review).map(row => <p key={row.key}>{row.name} · {row.project_review}</p>)}
        {!!suggestions.length && <Space direction="vertical">
          <Button disabled={busy || disabled} onClick={() => setLinks(suggestions.map(row => row.key))}>{t('选择明确匹配')}</Button>
          {suggestions.map(({ key, name, excerpt, target }) => <Checkbox key={key} checked={links.includes(key)}
            disabled={busy || disabled} onChange={event => setLinks(event.target.checked ? [...links, key] : links.filter(id => id !== key))}>
            {t('推荐关联')} · {name}「{excerpt}」 → {target.name} · {t('称谓和辨识依据一致')} · {target.basis}
          </Checkbox>)}
          <Button disabled={busy || disabled || !links.length || !!selected.length || !!decisions.length}
            onClick={() => void link(suggestions.filter(row => links.includes(row.key)).map(row => ({
              key: row.key, id: row.target.id, revision: row.target.revision,
            })))}>{t('确认所选关联到草稿')}</Button>
          <span>{t('保存章节后关联生效，不同时确认本章或修改项目设定。')}</span>
        </Space>}
        <Radio.Group value={retain} disabled={busy || disabled} onChange={event => setRetain(event.target.value)}>
          <Radio value={false}>{t('仅确认本章')}</Radio>
          <Radio value={true}>{t('仅保留本章')}</Radio>
        </Radio.Group>
        <p>{retain ? t('相同依据不入图、不追加出处。正式保存后仍可按授权查阅。') : t('仅限本次提交，不关联或更新项目，也不撤销已有选择。')}</p>
        {!busy && !error && !rows.length && <p>{t('暂无可确认的有效依据')}</p>}
        <ReviewCards cards={[
          ...conflicts.map(({ key, name, aliases, candidate, mention }) => {
            const decision = decisions.find(item => item.key === key)
            return { key, title: name + ' · ' + quote(mention), summary: (
              <strong>{t('新反证')} · {name} · {quote(mention)} {decision && t(decision.action)}</strong>
            ), detail: <>
              <p>{t('依据')} {quote(candidate.evidence)} · {candidate.reason} · {candidate.uncertainty}</p>
              {aliases.map(alias => <p key={alias.start}>{t('称谓条件')} {quote(alias)} · {typeof alias.conditions === 'string' ? alias.conditions : Object.values(alias.conditions ?? {}).join('、')}</p>)}
              <p>{t('反证')} {mention.question.counterevidence.map(quote).join(' ')}</p>
              <p>{mention.question.impact} · {mention.question.suggestion}</p>
              <p>{mention.review && t(mention.review.action)} {mention.review?.explanation}
                {mention.review?.paused !== false && t('依赖此处判断的内容暂停使用，保留原值不会解除冲突。')}</p>
              <Radio.Group disabled={busy || disabled} value={decision?.action}
                onChange={event => decide({ key, action: event.target.value })}>
                {actions.map(action => <Radio key={action} value={action}>{t(action)}</Radio>)}
              </Radio.Group>
              {decision && <Button size="small" disabled={busy || disabled}
                onClick={() => setDecisions(items => items.filter(item => item.key !== key))}>{t('取消选择')}</Button>}
              {decision?.action === '纠正' && <p>{t('仅排除此处候选，其他候选仍需核对。')}</p>}
              {decision && ['纠正', '补充解释'].includes(decision.action) &&
                <Input.TextArea disabled={busy || disabled} placeholder={t('说明判断依据')} maxLength={1000} value={decision.explanation ?? ''}
                  onChange={event => decide({ ...decision, explanation: event.target.value })} />}
            </> }
          }),
          ...rows.map(row => ({ key: row.key, title: row.name, summary: (
            <Checkbox checked={row.confirmed || selected.includes(row.key)} disabled={row.confirmed || busy || disabled}
              onChange={event => setSelected(event.target.checked ? [...selected, row.key] : selected.filter(key => key !== row.key))}>
              {[labels[row.kind], row.identity, row.kind === 'reference' ? t(row.name) : row.name, row.scope,
                row.traits?.join('、'), row.effective ? t('已核验 · 章内生效') : t('已提交 · 核验通过 · 待保存'),
                row.confirmed && t('人工确认')].filter(Boolean).join(' · ')}
            </Checkbox>
          ), detail: <>
            {row.fields?.filter(field => field.conflict).map(field => <Alert key={field.key} type="warning"
              message={[t('人工确认'), fields[field.kind], quote(field), display(field.kind, field.value)].join(' · ')}
              description={[t('候选'), display(field.kind, field.conflict!.candidate), t('待核对')].join(' · ')} />)}
            {row.fields && <details>
              <summary>{t('分别确认')}</summary>
              {row.fields.map(field => <div key={field.key}>
                <Checkbox checked={field.confirmed || selected.includes(field.key)} disabled={field.confirmed || busy || disabled}
                  onChange={event => setSelected(event.target.checked ? [...selected, field.key] : selected.filter(key => key !== field.key))}>
                  {fields[field.kind]} · {quote(field)} · {display(field.kind, field.value)}
                </Checkbox>
              </div>)}
            </details>}
            {row.project_ids && <p>{t('项目对应')} · {row.project_ids.join('、') || t('未关联')}</p>}
            {row.project_ids && <>
              <p>{t('项目更新')} · {t(row.retained ? '仅保留本章' : row.project_ids.length ? '尚未提交更新' : '未关联')}</p>
              {projectId && <ProjectIdentityLink projectId={projectId} target={row.project_ids[0]}
                disabled={disabled || busy || !!draft || !!selected.length || !!decisions.length}
                hasRoles={rows.some(item => item.kind === 'role' && item.owner === row.owner)}
                stage={row.kind === 'role' ? { id: row.project_role_id, decision: row.role_decision } : undefined}
                confirm={(person, roleId) => link([{ key: row.key, id: roleId ?? person.id, revision: person.revision }],
                  !roleId && row.project_ids?.[0] ? { from: row.project_ids[0], person } : undefined)} />}
            </>}
            {row.retained && <p>{t('仅保留本章')}</p>}
            <p>#{row.start + 1}「{row.excerpt}」 {row.reason} {row.evidence.map(cite => '「' + cite.excerpt + '」').join(' ')}</p>
          </> })),
        ]} />
      </>}
    </Modal>
    {correction && <CorrectionReview {...correction} cancel={() => setCorrection(undefined)} accept={() => {
      stage({ changes: correction.changes, groups: {} })
      setCorrection(undefined)
      setOpen(false)
    }} />}
  </>
}

function CorrectionReview({ changes, person, impact, cancel, accept }: Correction & { cancel: () => void; accept: () => void }) {
  const t = useUiText()
  const describe = (attributes: StoryIdentity['attributes']) =>
    [attributes.display_name, attributes.identification].filter(Boolean).join(' · ')
  return <Modal open title={t('核对本章改派')} onCancel={cancel} onOk={accept} okText={t('确认改派到草稿')}
    cancelText={t('取消')} styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}>
    <p>{describe(impact.before)} · {changes.correct_from} → {describe(person.attributes)} · {person.id}</p>
    {impact.original.project_revision !== impact.revision && <Alert type="warning" message={t('原项目身份已有后续修改，保留独立编辑')} />}
    <p>{t('保存章节时仅改派本章，撤回以下出处。其他章和制作选图不变。')}</p>
    {impact.sources.map(row => <p key={row.request}>
      {t('撤回')} · {t(row.kind)} · {quote(row)} · {t('原版本')} {row.history} · {t('依据组')} {row.groups.map(n => n > 1 ? t('须合读') : t('独立')).join('、')}
    </p>)}
    {!impact.sources.length && <p>{t('没有需要撤回的本章出处')}</p>}
    {impact.original.role_matches?.map(row => <p key={row.start}>{t('解除角色关联')} · {row.name} · {quote(row)}</p>)}
    <p>{t('以下内容保留本章，保存后从章节建议逐项核对新归属。未确认前不迁入新身份。')}</p>
    {Object.values(impact.attributes).filter(Boolean).join(' · ')}
    {impact.aliases.map((row, i) => <p key={i}>{t('称谓')} · {quote(row)} · {typeof row.conditions === 'string' ? row.conditions : Object.values(row.conditions ?? {}).join('、')}</p>)}
    {impact.roles.map((row, i) => <p key={i}>{t('角色')} · {row.name} · {row.scope} · {quote(row)}</p>)}
    {impact.relations.map((row, i) => <p key={i}>{t('关系')} · {row.forward} · {row.scope} · {quote(row)}</p>)}
  </Modal>
}
