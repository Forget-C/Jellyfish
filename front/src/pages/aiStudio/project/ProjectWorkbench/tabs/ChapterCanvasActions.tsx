import { MoreOutlined } from '@ant-design/icons'
import { Alert, Button, Dropdown, Input, Modal, Popconfirm } from 'antd'
import { useState } from 'react'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService, type Abandonment } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

type Props = {
  projectId: string
  chapterId: string
  item: { id: string; name: string; revision: number }
  draft?: boolean
  paired?: () => void
  onChanged: (deleted: boolean) => void
}

/** 固定打开菜单时的修订，防止后台刷新后误删新成果。 */
export function ChapterCanvasActions({ projectId, chapterId, item, draft, paired, onChanged }: Props) {
  const uiText = useUiText()
  const [action, setAction] = useState<{ key: string; revision: number; name: string }>()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [impact, setImpact] = useState<Abandonment>()
  const scope = { projectId, chapterId, draftId: item.id }
  const inspect = async () => {
    setSaving(true)
    try {
      const { data } = await StudioChaptersService.storyboardAbandonment(scope)
      if (data) setImpact(data)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const abandoning = action?.key === 'abandon'
  const nearby = abandoning && impact && !impact.active && !impact.has_results
  const deleting = action?.key === 'delete'
  const submit = async () => {
    if (!action || saving || (abandoning ? !impact : !deleting && !name.trim())) return
    setSaving(true)
    setError('')
    try {
      const requestBody = { expected_revision: action.revision, name: name.trim() }
      if (abandoning && impact) {
        await StudioChaptersService.abandonStoryboard({ ...scope, requestBody: impact })
      } else if (deleting) {
        await StudioChaptersService.chapterCanvasDelete({ ...scope, canvasId: item.id, expectedRevision: action.revision })
      } else if (draft) {
        await StudioChaptersService.storyboardDraftRename({ ...scope, draftId: item.id, requestBody })
      } else {
        await StudioChaptersService.chapterCanvasRename({ ...scope, canvasId: item.id, requestBody })
      }
      setAction(undefined)
      onChanged(deleting || abandoning)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setSaving(false) }
  }
  const close = () => { if (!saving) setAction(undefined) }
  const cancel = uiText("继续创作")
  const abandon = uiText("放弃创建")
  const menu = <Dropdown trigger={['click']} menu={{
      items: [{ key: 'rename', label: uiText("重命名") },
        ...paired ? [{ key: 'pair', danger: true, label: uiText("删除画布与方案") }] : [draft ? { key: 'abandon', danger: true, label: abandon } : { key: 'delete', danger: true, label: uiText("删除画布") }]],
      onClick: ({ key }) => {
        if (key === 'pair') return paired?.()
        setError('')
        setImpact(undefined)
        if (key === 'abandon') void inspect()
        setName(item.name)
        setAction({ key, name: item.name, revision: item.revision })
      },
    }}>
      <Button type="text" icon={<MoreOutlined />} aria-label={uiText("更多 · {{name}}", { name: item.name })} />
    </Dropdown>
  return <>
    <Popconfirm open={!!nearby} title={uiText("放弃后不可撤销。")} zIndex={2000}
      description={error || undefined} okText={abandon} cancelText={cancel}
      okButtonProps={{ danger: true, loading: saving }} onConfirm={() => void submit()} onCancel={close}>
      <span>{menu}</span>
    </Popconfirm>
    <Modal open={abandoning && !nearby && (!!impact || !!error)} title={abandon} zIndex={2000}
      okText={abandon} cancelText={cancel} okButtonProps={{ danger: true, disabled: !impact }}
      confirmLoading={saving} onOk={() => void submit()} onCancel={close}>
      {impact && <>
        <p>{uiText("将删除「{{name}}」的划分、配置和分镜成果，此操作不可撤销。", { name: action?.name ?? '' })}</p>
        <p>{uiText("已完成 {{count}} 场，在途任务 {{active}} 个。", { count: impact.completed, active: impact.active })}</p>
        <p>{uiText("将请求取消在途任务，已发生的调用费用可能无法撤回。")}</p>
      </>}
      {error && <Alert type="error" message={error} />}
    </Modal>
    <Modal open={!!action && !abandoning} title={deleting ? uiText("删除画布") : uiText("重命名")} zIndex={2000}
      okText={deleting ? uiText("确认删除") : uiText("保存名称")} cancelText={uiText("取消")}
      okButtonProps={{ danger: deleting, disabled: !deleting && !name.trim() }}
      onOk={() => void submit()} confirmLoading={saving} onCancel={close}>
      {deleting ? <p>{uiText("将删除「{{name}}」及其运行记录，此操作不可撤销。", { name: action?.name ?? '' })}</p>
        : <Input aria-label={uiText("新名称")} value={name} maxLength={paired ? 128 : 255} disabled={saving}
          onChange={event => setName(event.target.value)} onPressEnter={() => void submit()} />}
      {error && <Alert type="error" message={error} />}
    </Modal>
  </>
}
