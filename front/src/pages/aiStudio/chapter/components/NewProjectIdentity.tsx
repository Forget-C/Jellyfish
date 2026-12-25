import { Alert, Button, Checkbox, Modal, Radio, Space } from 'antd'
import { useState } from 'react'
import { StudioChaptersService, type IdentityProposal } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import catalog from '../../storyFields.json'

/** 新建始终从已保存身份开始，不接收编辑器中的临时值。 */
export function NewProjectIdentity({ chapterId, projectId, disabled, refresh }: {
  chapterId: string; projectId: string; disabled: boolean; refresh: () => Promise<void>
}) {
  const t = useUiText()
  const [rows, setRows] = useState<IdentityProposal[]>()
  const [index, setIndex] = useState(0)
  const [selected, select] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [created, setCreated] = useState<string>()
  const item = rows?.[index]
  const open = async () => {
    setBusy(true)
    setError(false)
    setCreated(undefined)
    try {
      const { data } = await StudioChaptersService.identityProposals({ chapterId })
      setIndex(0)
      select([])
      setRows(data ?? [])
    } catch { setError(true); setRows([]) }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (!item || busy || disabled || created) return
    setBusy(true)
    try {
      const { data } = await StudioChaptersService.createProjectIdentity({
        chapterId, projectId, requestBody: { token: item.token, selected },
      })
      setCreated(data ?? '')
      await refresh()
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  return <>
    <Button loading={busy} disabled={disabled} onClick={() => void open()}>{t('新建项目身份')}</Button>
    <Modal title={t('新建项目身份')} open={!!rows} onCancel={() => !busy && setRows(undefined)}
      okText={t('确认新建并关联')} onOk={() => void submit()} confirmLoading={busy}
      okButtonProps={{ disabled: !item || disabled || error || !!created }}>
      {error && <Alert type="error" message={t('未能确认结果，请重新核对当前建议与权限')} />}
      {created ? <Alert type="success" message={t('已新建并关联') + ' · ' + item?.name + ' · ' + created} /> : item ? <>
        <p>{t('只使用正式章稿，姓名和主类型随身份建立，其他内容请逐项选择。同名也会另建。')}</p>
        <Radio.Group value={index} disabled={busy} onChange={event => { setIndex(event.target.value); select([]) }}>
          <Space direction="vertical">
            {rows?.map((row, i) => <Radio key={row.token} value={i}>
              {row.name} · {t(catalog.kinds[row.kind as keyof typeof catalog.kinds] ?? '待定')} {row.category} · #{row.start + 1}「{row.excerpt}」
            </Radio>)}
          </Space>
        </Radio.Group>
        <hr />
        <Checkbox.Group<number> value={selected} disabled={busy} onChange={select}>
          <Space direction="vertical">
            {item.options.map((option, i) => <Checkbox key={i} value={i}>
              {t(catalog.fields[option.field as keyof typeof catalog.fields]?.label ?? '称谓')} · {option.value} {Object.values(option.conditions ?? {}).join('、')}
            </Checkbox>)}
          </Space>
        </Checkbox.Group>
      </> : !error && t('暂无可新建的正式身份')}
    </Modal>
  </>
}
