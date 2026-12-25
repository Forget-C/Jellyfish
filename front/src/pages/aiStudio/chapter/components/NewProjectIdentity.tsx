import { Alert, Button, Checkbox, Modal, Space } from 'antd'
import { useState } from 'react'
import { StudioChaptersService, type DependentProposal, type IdentityProposal } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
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
  const [created, setCreated] = useState<string>()
  const picked = rows?.filter(row => selected[row.token]) ?? []
  const open = async () => {
    setBusy(true)
    setError(false)
    setCreated(undefined)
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
      choose(dependent.filter(token => !options.some(item => item.token === token && item.requires.includes(row.owner))))
      setRemoved(row.name)
    }
    select(next)
  }
  const submit = async () => {
    if (!picked.length || busy || disabled || created) return
    setBusy(true)
    try {
      const identities = picked.map(({ token }) => ({ token, selected: selected[token] }))
      const { data } = await StudioChaptersService.createIdentityGroup({
        chapterId, projectId, requestBody: { identities, dependent },
      })
      setCreated(picked.map(row => row.name + ' · ' + data?.[row.owner]).join('、'))
      await refresh()
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  return <>
    <Button loading={busy} disabled={disabled} onClick={() => void open()}>{t('新建项目身份')}</Button>
    <Modal title={t('新建项目身份')} open={!!rows} onCancel={() => !busy && setRows(undefined)}
      okText={t('确认新建并关联')} onOk={() => void submit()} confirmLoading={busy}
      okButtonProps={{ disabled: !picked.length || picked.length > 10 || disabled || error || !!created }}>
      {error && <Alert type="error" message={t('未能确认结果，请重新核对当前建议与权限')} />}
      {created ? <Alert type="success" message={t('已新建并关联') + ' · ' + created} /> : rows?.length ? <>
        <p>{t('只使用正式章稿，每组最多十个身份，姓名和主类型随身份建立，其他内容请逐项选择。同名也会另建。')}</p>
        {removed && <Alert type="info" message={removed + t('已取消，依赖该身份的称谓、属性、角色和关系一并移出')} />}
        <Space direction="vertical">
          {rows.map(row => <div key={row.token}>
            <Checkbox disabled={busy} checked={!!selected[row.token]} onChange={event => toggle(row, event.target.checked)}>
              {t('新建身份')} · {row.name} · {t(catalog.kinds[row.kind as keyof typeof catalog.kinds] ?? '待定')} {row.category} · #{row.start + 1}「{row.excerpt}」
            </Checkbox>
            {selected[row.token] && <Checkbox.Group<number> value={selected[row.token]} disabled={busy}
              onChange={values => select({ ...selected, [row.token]: values })}>
              <Space direction="vertical">
                {row.options.map((option, i) => <Checkbox key={i} value={i}>
                  {t(catalog.fields[option.field as keyof typeof catalog.fields]?.label ?? '称谓')} · {option.value} {Object.values(option.conditions ?? {}).join('、')} · #{option.start + 1}「{option.excerpt}」
                </Checkbox>)}
              </Space>
            </Checkbox.Group>}
          </div>)}
        </Space>
        {!!options.length && <>
          <p>{t('先选择所需身份。只勾选可跨章使用的资料，整组一起提交。')}</p>
          <Checkbox.Group<string> disabled={busy} value={dependent} onChange={choose}>
            <Space direction="vertical">
              {options.map(item => <Checkbox key={item.token} value={item.token}
                disabled={busy || item.requires.some(key => !picked.some(row => row.owner === key))}>
                {t(item.action === '采用关系' ? '关系' : '故事角色')} · {item.label} · {Object.values(item.conditions).join('、')} · #{item.start + 1}「{item.excerpt}」
              </Checkbox>)}
            </Space>
          </Checkbox.Group>
        </>}
      </> : !error && t('暂无可新建的正式身份')}
    </Modal>
  </>
}
