import { Alert, Button, Checkbox, Modal, Space } from 'antd'
import { useState } from 'react'
import { StudioChaptersService, type DependentProposal, type UpdateReceipt, type IdentityProposal } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { publishUpdates } from './chapterProjectUpdates'
import { StoryReviewItems } from '../../project/ProjectWorkbench/tabs/StoryReviewItems'
import catalog from '../../storyFields.json'

/** 新建始终从已保存身份开始，不接收编辑器中的临时值。 */
export function NewProjectIdentity({ chapterId, projectId, disabled, refresh }: {
  chapterId: string; projectId: string; disabled: boolean; refresh: () => Promise<void>
}) {
  const t = useUiText()
  const [rows, setRows] = useState<IdentityProposal[]>()
  const [options, setOptions] = useState<DependentProposal[]>([])
  const [selected, select] = useState<Record<string, number[]>>({})
  const [dependent, choose] = useState<string[]>([])
  const [removed, setRemoved] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [independent, separate] = useState<string[]>([])
  const [receipt, setReceipt] = useState<UpdateReceipt>()
  const [pending, setPending] = useState('')
  const [labels, setLabels] = useState<string[]>([])
  const picked = rows?.filter(row => selected[row.token]) ?? []
  const open = async () => {
    setBusy(true)
    setError(false)
    setReceipt(undefined)
    separate([])
    setRemoved('')
    select({})
    choose([])
    setOptions([])
    try {
      const [people, related] = await Promise.all([
        StudioChaptersService.identityProposals({ chapterId }),
        StudioChaptersService.identityDependencies({ chapterId }),
      ])
      setOptions(related.data ?? [])
      setRows(people.data ?? [])
    } catch { setError(true); setRows([]) }
    finally { setBusy(false) }
  }
  const toggle = (row: IdentityProposal, checked: boolean) => {
    const next = { ...selected }
    if (checked) {
      next[row.token] = []
      setRemoved('')
    } else {
      delete next[row.token]
      separate(independent.filter(token => token !== row.token))
      choose(dependent.filter(token => !options.some(item => item.token === token && item.requires.includes(row.owner))))
      setRemoved(row.name)
    }
    select(next)
  }
  const confirm = async (result: UpdateReceipt) => {
    setPending('')
    setReceipt(result)
    setError(false)
    if (result.results.some(row => row.applied)) await refresh()
  }
  const verify = async () => {
    setBusy(true)
    try {
      const { data } = await StudioChaptersService.chapterUpdateReceipt({ chapterId, projectId, requestId: pending })
      if (data) await confirm(data)
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (!picked.length || busy || disabled || receipt || pending) return
    setBusy(true)
    const requestId = crypto.randomUUID()
    setPending(requestId)
    try {
      const single = picked.filter(row => independent.includes(row.token))
      const joined = picked.filter(row => !independent.includes(row.token))
      const parts = single.map(row => [row])
      if (joined.length) parts.push(joined)
      const groups = parts.map(part => ({
        identities: part.map(({ token }) => ({ token, selected: selected[token] })),
        dependent: part === joined ? dependent : [],
      }))
      setLabels(parts.map(part => part.map(row => row.name).join('、')))
      await confirm(await publishUpdates(chapterId, projectId, { request_id: requestId, groups }))
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  const complete = receipt?.results.every(result => result.applied)
  return <>
    <Button loading={busy} disabled={disabled} onClick={() => { if (pending) { setRows([]); void verify() } else void open() }}>{t('新建项目身份')}</Button>
    <Modal title={t('新建项目身份')} open={!!rows} onCancel={() => !busy && setRows(undefined)}
      okText={t('确认新建并关联')} onOk={() => void submit()} confirmLoading={busy}
      okButtonProps={{ disabled: !picked.length || picked.length > 10 || disabled || error || !!receipt || !!pending }}>
      {error && <Alert type="error" message={t('未能确认结果，请重新核对当前建议与权限')} />}
      {pending && !busy && <Button onClick={() => void verify()}>{t('核实原请求')} · {pending}</Button>}
      {receipt ? <>
        <p>{t('正式章史')} #{receipt.history_id} · {t('当前章史')} #{receipt.current_history_id}</p>
        {complete && <Alert type="success" message={t('已新建并关联')} />}
        {receipt.results.map((row, index) => <p key={index}>
          {labels[index]} · {row.applied ? t('已生效') : t('未生效') + ' · ' + t(row.reason ?? '')}
          {Object.entries(row.created ?? {}).map(([owner, target]) => <span key={owner}> · {target}
            {receipt.current_matches[owner] !== target && t('（当前关联已变化）')}</span>)}
        </p>)}
        {!complete && <Button onClick={() => void open()}>{t('重新核对未生效项')}</Button>}
      </> : rows?.length ? <>
        <p>{t('只使用正式章稿，每组最多十个身份，姓名和主类型随身份建立，其他内容请逐项选择。同名也会另建。')}</p>
        {removed && <Alert type="info" message={removed + t('已取消，依赖该身份的称谓、属性、角色和关系一并移出')} />}
        {!!options.length && <p>{t('先选择所需身份。只勾选可跨章使用的资料，整组一起提交。')}</p>}
        <StoryReviewItems items={[...rows, ...options]} title={item => 'name' in item ? item.name : item.label}
          summary={t('新建身份') + ' ' + picked.length + ' / ' + rows.length + ' · ' + t('故事角色') + ' / ' + t('关系') + ' ' + dependent.length + ' / ' + options.length}>
          {row => 'name' in row ? <div key={row.token}>
            <Checkbox disabled={busy} checked={!!selected[row.token]} onChange={event => toggle(row, event.target.checked)}>
              {t('新建身份')} · {row.name} · {t(catalog.kinds[row.kind as keyof typeof catalog.kinds] ?? '待定')} {row.category} · #{row.start + 1}「{row.excerpt}」
            </Checkbox>
            {selected[row.token] && <Checkbox checked={independent.includes(row.token)}
              disabled={busy || options.some(item => dependent.includes(item.token) && item.requires.includes(row.owner))}
              onChange={event => separate(event.target.checked ? [...independent, row.token] : independent.filter(token => token !== row.token))}>
              {t('独立提交')} · {row.name}
            </Checkbox>}
            {selected[row.token] && <Checkbox.Group<number> value={selected[row.token]} disabled={busy}
              onChange={values => select({ ...selected, [row.token]: values })}>
              <Space direction="vertical">
                {row.options.map((option, i) => <Checkbox key={i} value={i}>
                  {t(catalog.fields[option.field as keyof typeof catalog.fields]?.label ?? '称谓')} · {option.value} {Object.values(option.conditions ?? {}).join('、')} · #{option.start + 1}「{option.excerpt}」
                </Checkbox>)}
              </Space>
            </Checkbox.Group>}
          </div> : <div key={row.token}>
            <Checkbox checked={dependent.includes(row.token)}
              onChange={event => choose(event.target.checked ? [...dependent, row.token] : dependent.filter(token => token !== row.token))}
              disabled={busy || row.requires.some(key => !picked.some(person => person.owner === key && !independent.includes(person.token)))}>
              {t(row.action === '采用关系' ? '关系' : '故事角色')} · {row.label} · {Object.values(row.conditions).join('、')} · #{row.start + 1}「{row.excerpt}」
            </Checkbox>
          </div>}
        </StoryReviewItems>
      </> : !error && t('暂无可新建的正式身份')}
    </Modal>
  </>
}
