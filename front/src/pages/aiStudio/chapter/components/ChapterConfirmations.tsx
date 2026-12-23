import { Alert, Button, Checkbox, Modal, Radio, Space } from 'antd'
import { useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import type { IdentityImpact, RoleChanges } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { RoleDraft } from './StoryRoles'

type Option = {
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
  project_ids?: string[]
}

/** 只有服务端依据本章当前资料返回的选择键可随草稿保存。 */
export function ChapterConfirmations({ disabled, draft, stage, preview }: {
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
  const [busy, setBusy] = useState(false)
  const pending = draft?.changes.selections
  const review = async (submit: boolean) => {
    setBusy(true)
    setOpen(true)
    setError('')
    if (!submit) setRows([])
    try {
      const changes = { edits: {}, selections: submit ? selected : [], retain_in_chapter: submit && retain }
      const result = await preview(changes)
      if (submit) {
        if (!result.confirmation) throw new Error(t('预览失败'))
        stage({ changes: { ...changes, confirmation: result.confirmation }, groups: {} })
        setOpen(false)
      } else {
        setRows(result.evidence as Option[])
        setRetain(draft?.changes.retain_in_chapter ?? false)
        setSelected(pending ?? [])
      }
    } catch (cause) {
      setError(apiErrorMessage(cause) || t('预览失败'))
    } finally { setBusy(false) }
  }
  const labels = { identity: t('身份'), role: t('角色'), stage: t('保留阶段未定'), reference: t('保留未决') }
  return <>
    <Button disabled={disabled || (!!draft && !pending)} onClick={() => void review(false)}>{t('确认本章')}</Button>
    {pending && <Button disabled={disabled} onClick={() => stage()}>{t('撤销待保存确认')} ({pending.length})</Button>}
    <Modal open={open} title={t('确认本章')} width={720} closable={!busy} keyboard={!busy} maskClosable={!busy}
      onCancel={() => setOpen(false)} styles={{ body: { maxHeight: '55dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      footer={<Space wrap>
        <span>{t('已选')} {selected.length}</span>
        <Button disabled={busy} onClick={() => setOpen(false)}>{t('取消')}</Button>
        <Button type="primary" loading={busy} disabled={disabled || !selected.length}
          onClick={() => void review(true)}>{t('确认所选到草稿')}</Button>
      </Space>}>
      <p>{t('仅确认所选归属，保存章节后生效。身份与阶段分别确认，未选项保持原状。')}</p>
      <p>{t('已提交的候选通过核验并采用后才在本章生效。保留未决不确定所指或阶段，只限制依赖该判断的工作。')}</p>
      <Radio.Group value={retain} disabled={busy || disabled} onChange={event => setRetain(event.target.value)}>
        <Radio value={false}>{t('仅确认本章')}</Radio>
        <Radio value={true}>{t('仅保留本章')}</Radio>
      </Radio.Group>
      <p>{retain ? t('相同依据不入图、不追加出处。正式保存后仍可按授权查阅。') : t('仅限本次提交，不关联或更新项目，也不撤销已有选择。')}</p>
      {error && <Alert type="error" message={error} />}
      {!busy && !error && !rows.length && <p>{t('暂无可确认的有效依据')}</p>}
      {rows.map(row => <article key={row.key}>
        <Checkbox checked={row.confirmed || selected.includes(row.key)} disabled={row.confirmed || busy || disabled}
          onChange={event => setSelected(event.target.checked ? [...selected, row.key] : selected.filter(key => key !== row.key))}>
          {[labels[row.kind], row.identity, row.kind === 'reference' ? t(row.name) : row.name, row.scope,
            row.traits?.join('、'), row.effective ? t('已核验 · 章内生效') : t('已提交 · 核验通过 · 待保存'),
            row.confirmed && t('人工确认')].filter(Boolean).join(' · ')}
        </Checkbox>
        {row.project_ids && <p>{t('项目对应')} · {row.project_ids.join('、') || t('未关联')}</p>}
        {row.retained && <p>{t('仅保留本章')}</p>}
        <p>#{row.start + 1}「{row.excerpt}」 {row.reason} {row.evidence.map(cite => '「' + cite.excerpt + '」').join(' ')}</p>
      </article>)}
    </Modal>
  </>
}
