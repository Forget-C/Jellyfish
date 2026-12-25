import { ChapterConfirmations } from './ChapterConfirmations'
import { Alert, Button, Input, Modal, Popconfirm, Select, Space } from 'antd'
import { useState } from 'react'
import { ListComparison } from '../../../../components/ListComparison'
import type { IdentityImpact, RoleChanges, RoleEdit } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'

type Owner = { id: string; name: string; excerpt: string; start: number; roles?: RoleEdit[]; needs_review?: boolean }
type Group = { roles: RoleEdit[]; links: { start: number; excerpt: string; role_id: string | null }[] }
type Groups = Record<string, Group>
export type RoleDraft = { changes: RoleChanges; groups: Groups }

function blank(owner: Owner): RoleEdit {
  return { id: crypto.randomUUID(), name: '', reason: '', scope: '', traits: [],
    start: owner.start, end: owner.start + Array.from(owner.excerpt).length, excerpt: owner.excerpt }
}

function positions(raw: string, quote: string) {
  const result: number[] = []
  if (!quote) return result
  let previous = 0
  let offset = 0
  for (let i = raw.indexOf(quote); i >= 0; i = raw.indexOf(quote, i + 1)) {
    offset += Array.from(raw.slice(previous, i)).length
    result.push(offset)
    previous = i
  }
  return result
}

/** 只向章节业务提交编辑项。角色关联和保存凭据来自同一次预览。 */
export function StoryRoles({ projectId, owners, groups, draft, stage, disabled, raw, preview, changed, restored }: {
  projectId?: string
  changed: boolean
  restored: boolean
  owners: Owner[]
  groups?: Groups
  draft?: RoleDraft
  stage: (draft?: RoleDraft) => void
  disabled: boolean
  raw: string
  preview: (changes: RoleChanges, expected?: string | null) => Promise<IdentityImpact>
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [owner, setOwner] = useState<Owner>()
  const [rows, setRows] = useState<RoleEdit[]>([])
  const [source, setSource] = useState<RoleEdit>()
  const [target, setTarget] = useState<Owner>()
  const [evidence, setEvidence] = useState<IdentityImpact['evidence']>([])
  const [result, setResult] = useState<RoleDraft>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = (item: Owner) => draft?.groups[item.id] ?? groups?.[item.id]
  const roles = (item: Owner) => current(item)?.roles ?? item.roles ?? []
  const cancel = () => { setSource(undefined); setTarget(undefined); setOwner(undefined); setResult(undefined); setError('') }
  const edit = (item: Owner, role?: RoleEdit) => {
    setOwner(item)
    setRows([role ?? blank(item)])
  }
  const compare = async (item: Owner) => {
    const previous = draft?.changes.edits ?? {}
    const retained = previous[item.id]?.filter(old => !rows.some(row => row.id === old.id)) ?? []
    const edits = { ...previous, [item.id]: [...retained, ...rows.map(({ id, start, end, excerpt, name, reason, scope, traits }) =>
      ({ id, start, end, excerpt, name, reason, scope, traits }))] }
    setBusy(true)
    setError('')
    try {
      const changes = { edits, reassignment: source?.id }
      const { confirmation, understanding, evidence } = await preview(changes)
      setEvidence(evidence)
      if (!confirmation) throw new Error(t('预览失败'))
      setResult({ changes: { ...changes, confirmation }, groups: understanding.story_roles })
    } catch (cause) {
      setError(apiErrorMessage(cause) || t('预览失败'))
    } finally { setBusy(false) }
  }
  async function confirm(draft: RoleDraft) {
    setBusy(true)
    setError('')
    try {
      const { confirmation, ...changes } = draft.changes
      await preview(changes, confirmation)
      stage(draft)
      cancel()
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const entries = (items: RoleEdit[], item: Owner) => items.length ? items.map(row => ({
    location: row.name + ' · ' + row.scope,
    content: [row.reason, row.traits?.join('、'), row.excerpt].filter(Boolean).join(' · '),
  })) : [{ location: t('隐含默认角色'), content: item.excerpt }]
  const links = (group: Group, before?: Group) => group.links.map((link, index) => {
    const old = before?.links.find(row => row.start === link.start && row.excerpt === link.excerpt)
    return <p key={index}>#{link.start + 1}「{link.excerpt}」 · {before &&
      (before.roles.find(role => role.id === old?.role_id)?.name ?? t(before.roles.length ? '待核对' : '隐含默认角色'))}
      {before && ' → '}{group.roles.find(role => role.id === link.role_id)?.name ?? t('待核对')}</p>
  })
  const original = owner && roles(owner).find(row => row.id === rows[0]?.id)
  const affected = target ? [owner!, target] : owner ? [owner] : []
  const locked = disabled || !!draft?.changes.reassignment
  if (!owners.length && !draft) return null
  return <>
    <ChapterConfirmations projectId={projectId} disabled={disabled} draft={draft} stage={stage} preview={preview} />
    <Button disabled={!!draft?.changes.selections || !!draft?.changes.project_matches} onClick={() => setOpen(true)}>{t('故事角色')}</Button>
    <Modal open={open} title={t('故事角色')} width={760} closable={!busy} maskClosable={!busy} keyboard={!busy}
      onCancel={() => { cancel(); setOpen(false) }} footer={owner ? <Space wrap>
        <Button disabled={busy} onClick={cancel}>{t('取消预览')}</Button>
        {result ? <Button key="confirm" type="primary" disabled={disabled} loading={busy} onClick={() => void confirm(result)}>{t('确认到草稿')}</Button>
          : <Button key="preview" type="primary" disabled={disabled || rows.some(row => row.start < 0 ||
            ![row.name, row.reason, row.scope, row.excerpt].every(value => value.trim()))}
            loading={busy} onClick={() => void compare(target ?? owner)}>{t('预览影响')}</Button>}
      </Space> : <Space wrap>
        {draft && (restored || changed ? <Popconfirm disabled={disabled}
          title={t(restored ? '放弃暂存的角色调整' : '正文或理解已修改')}
          description={t('撤销将还原原有归属和引用，保留后续手改。请重新核对变动处的出处。')}
          okText={t('仅撤销调整')} cancelText={t('保留调整')} onConfirm={() => stage()}>
          <Button disabled={disabled}>{t(restored ? '放弃暂存的角色调整' : '撤销角色调整')}</Button>
        </Popconfirm> : <Button disabled={disabled} onClick={() => stage()}>{t('撤销角色调整')}</Button>)}
        <Button onClick={() => setOpen(false)}>{t('关闭角色')}</Button>
      </Space>}>
      <p>{t('保存章节后生效，已有方案保持不变。')}</p>
      {error && <Alert type="error" message={error} />}
      {!owner ? owners.map(item => <article key={item.id}>
        <h4>{item.name} · #{item.start + 1}「{item.excerpt}」</h4>
        {!roles(item).length && <p>{t('隐含默认角色')}</p>}
        {roles(item).map(row => <p key={row.id}>
          {row.name} · {row.reason} · {row.scope} · {row.traits?.join('、')}「{row.excerpt}」
          {row.needs_review && t('待更新')}
          <Button disabled={locked || item.needs_review} onClick={() => edit(item, row)}>{t('编辑{{name}}', { name: row.name })}</Button>
        </p>)}
        {current(item) && links(current(item)!)}
        <Button disabled={locked || item.needs_review} onClick={() => edit(item)}>{t('细化{{name}}', { name: item.name })}</Button>
      </article>) : result ? <>
        <ListComparison scope={owner.name} beforeLabel={t('调整前')} afterLabel={t('调整后')} groups={affected.map(item => ({
          id: item.id, subject: item.name + ' · ' + rows.map(row => row.name).join('、'), change: t('故事角色'),
          before: entries(roles(item), item), after: entries(result.groups[item.id].roles, item),
        }))} />
        {affected.map(item => <section key={item.id}>
          <h4>{item.name} · #{item.start + 1}</h4>
          {links(result.groups[item.id], current(item) ?? { roles: roles(item), links: [] })}
          {evidence.filter(row => row.owner === item.id).map((row, i) => <p key={i}>{t(row.kind)}
            · #{row.start + 1}「{row.excerpt}」 {row.action ?? row.detail ?? row.project_identity_id}</p>)}
        </section>)}
        {evidence.filter(row => row.kind === '已有方案').map((row, i) =>
          <p key={i}>{[t('已有方案'), row.plan, row.scene, row.asset_id, row.image_file_id].filter(Boolean).join(' · ')}</p>)}
        <p>{t('仅调整本章阶段，项目对应、制作角色、定妆照与已有方案保持不变。')}</p>
      </> : <>
        <h4>{owner.name} · #{owner.start + 1}「{owner.excerpt}」{target && ' → ' + target.name}</h4>
        {original && !draft && !source && rows.length === 1 && !original.needs_review && <Space wrap>
          <Button disabled={busy} onClick={() => { setSource(original); setRows([...rows, blank(owner)]) }}>{t('拆分角色')}</Button>
          {roles(owner).filter(row => row !== original && !row.needs_review).map(row =>
            <Button key={row.id} disabled={busy} title={row.scope + ' · ' + row.excerpt}
              onClick={() => { setSource(original); setRows([row]) }}>{t('合并到{{name}}', { name: row.name })}</Button>)}
          <Select disabled={busy} style={{ minWidth: 200 }} aria-label={t('纠正所属身份')} placeholder={t('纠正所属身份')}
            options={owners.filter(item => item.id !== owner.id && !item.needs_review).map(item => ({
              value: item.id, label: t('改归{{name}}', { name: item.name }) + ' · #' + (item.start + 1) + '「' + item.excerpt + '」',
            }))} onChange={id => {
              setSource(original)
              setTarget(owners.find(item => item.id === id))
              setRows([original])
            }} />
        </Space>}
        {rows.map(row => {
          const patch = (value: Partial<RoleEdit>) => setRows(rows.map(item => item === row ? { ...item, ...value } : item))
          const starts = positions(raw, row.excerpt)
          const characters = starts.length > 1 ? Array.from(raw) : []
          return <fieldset key={row.id} disabled={busy || !!target}>
            {([['name', '角色名称'], ['reason', '阶段描述'], ['scope', '适用剧情范围']] as const).map(([key, label]) =>
              <label key={key}>{t(label)}<Input value={row[key]} onChange={e => patch({ [key]: e.target.value })} /></label>)}
            <label>{t('角色出处')}<Input.TextArea value={row.excerpt} onChange={e => {
              const excerpt = e.target.value
              const matches = positions(raw, excerpt)
              const start = matches.length === 1 ? matches[0] : -1
              patch({ excerpt, start, end: start + Array.from(excerpt).length })
            }} /></label>
            {!starts.length && <p>{t('请填写原文摘录')}</p>}
            {starts.length > 1 && <Select style={{ width: '100%' }} placeholder={t('选择原文位置')}
              value={row.start >= 0 ? row.start : undefined} options={starts.map(start => ({ value: start,
                label: '#' + (start + 1) + ' ' + characters.slice(Math.max(0, start - 8), start + 24).join('') }))}
              onChange={start => patch({ start, end: start + Array.from(row.excerpt).length })} />}
            <label>{t('阶段特征')}<Input value={row.traits?.join('、')} placeholder={t('填写出处中的原词，用顿号分隔')}
              onChange={e => patch({ traits: e.target.value ? e.target.value.split('、') : [] })} /></label>
            {rows.length > 1 && (!source || (row.id !== source.id && rows.length > 2)) && <Button onClick={() => setRows(rows.filter(item => item !== row))}>{t('移除')}</Button>}
          </fieldset>
        })}
        {(!source || rows.length > 1) && <Button disabled={busy} onClick={() => setRows([...rows, blank(owner)])}>{t('新增阶段')}</Button>}
      </>}
    </Modal>
  </>
}
