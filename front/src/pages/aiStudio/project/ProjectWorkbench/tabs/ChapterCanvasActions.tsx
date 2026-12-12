import { MoreOutlined } from '@ant-design/icons'
import { Alert, Button, Dropdown, Input, Modal } from 'antd'
import { useState } from 'react'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

type Props = {
  projectId: string
  chapterId: string
  item: { id: string; name: string; revision: number }
  draft?: boolean
  onChanged: (deleted: boolean) => void
}

/** 固定打开菜单时的修订，防止后台刷新后误删新成果。 */
export function ChapterCanvasActions({ projectId, chapterId, item, draft, onChanged }: Props) {
  const uiText = useUiText()
  const [action, setAction] = useState<{ key: string; revision: number; name: string }>()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const deleting = action?.key === 'delete'
  const submit = async () => {
    if (!action || saving || (!deleting && !name.trim())) return
    setSaving(true)
    setError('')
    try {
      const scope = { projectId, chapterId }
      const requestBody = { expected_revision: action.revision, name: name.trim() }
      if (deleting) {
        await StudioChaptersService.chapterCanvasDelete({ ...scope, canvasId: item.id, expectedRevision: action.revision })
      } else if (draft) {
        await StudioChaptersService.storyboardDraftRename({ ...scope, draftId: item.id, requestBody })
      } else {
        await StudioChaptersService.chapterCanvasRename({ ...scope, canvasId: item.id, requestBody })
      }
      setAction(undefined)
      onChanged(deleting)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setSaving(false) }
  }
  return <>
    <Dropdown trigger={['click']} menu={{
      items: [{ key: 'rename', label: uiText("重命名") },
        ...(draft ? [] : [{ key: 'delete', danger: true, label: uiText("删除画布") }])],
      onClick: ({ key }) => {
        setError('')
        setName(item.name)
        setAction({ key, name: item.name, revision: item.revision })
      },
    }}>
      <Button type="text" icon={<MoreOutlined />} aria-label={uiText("更多 · {{name}}", { name: item.name })} />
    </Dropdown>
    <Modal open={!!action} title={deleting ? uiText("删除画布") : uiText("重命名")} zIndex={2000}
      okText={deleting ? uiText("确认删除") : uiText("保存名称")} cancelText={uiText("取消")}
      okButtonProps={{ danger: deleting, disabled: !deleting && !name.trim() }}
      onOk={() => void submit()} confirmLoading={saving} onCancel={() => { if (!saving) setAction(undefined) }}>
      {deleting ? <p>{uiText("将删除「{{name}}」及其运行记录，此操作不可撤销。", { name: action?.name ?? '' })}</p>
        : <Input aria-label={uiText("新名称")} value={name} maxLength={255} disabled={saving}
          onChange={event => setName(event.target.value)} onPressEnter={() => void submit()} />}
      {error && <Alert type="error" message={error} />}
    </Modal>
  </>
}
