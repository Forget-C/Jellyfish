import { Alert, Button, Space } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StudioChaptersService, type DraftRead, type TemporaryInputs_Input as TemporaryInputs } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'

const empty: TemporaryInputs = { version: 0, opinions: {}, descriptions: {} }

/** 只保存人工输入，串行发送快照。请求期间继续键入的新文本留到下一次提交。 */
export function useStoryboardTemporary(projectId: string, chapterId: string, draft: DraftRead | undefined,
  readOnly: boolean, update: (value: DraftRead) => void) {
  const uiText = useUiText()
  const [pending, setPending] = useState<TemporaryInputs>()
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [failure, setFailure] = useState('')
  const current = useRef(draft)
  current.current = draft
  const inputs = pending ?? draft?.temporary_edits ?? empty
  const discard = () => { setPending(undefined); setSaved(false); setFailure('') }
  useEffect(discard, [draft?.id])
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), 2000)
    return () => clearTimeout(timer)
  }, [saved])
  const change = (patch: Partial<Omit<TemporaryInputs, 'version'>>) => {
    if (readOnly) return
    setSaved(false)
    setPending({ ...inputs, ...patch })
  }
  const save = async () => {
    if (!draft || !pending || readOnly || saving) return false
    setSaving(true)
    try {
      const { data } = await StudioChaptersService.saveStoryboardTemporaryEdits({
        projectId, chapterId, draftId: draft.id, xStoryboardWindow,
        requestBody: { revision: draft.revision, inputs: pending },
      })
      if (!data) throw new Error(uiText("临时编辑保存失败"))
      if (current.current?.id !== draft.id) return false
      update({ ...current.current, temporary_edits: data, outdated_edits: false })
      setPending(value => !value || value === pending ? undefined : { ...value, version: data.version })
      setFailure('')
      setSaved(true)
      return true
    } catch (cause) {
      setFailure(apiErrorMessage(cause))
      return false
    } finally { setSaving(false) }
  }
  const saveRef = useRef(save)
  useLayoutEffect(() => { saveRef.current = save })
  useEffect(() => {
    if (pending && readOnly && !failure) setFailure(uiText("重新取得编辑权后，请先核对临时编辑。"))
    if (!pending || readOnly || saving || failure) return
    const timer = setTimeout(() => void saveRef.current(), 300)
    return () => clearTimeout(timer)
  }, [pending, readOnly, saving, failure, draft?.id, draft?.revision, uiText])
  useWorkspaceDraft({ name: uiText("分镜临时编辑"), busy: saving, dirty: !!pending, discard,
    save: readOnly ? undefined : save, saveWarning: failure })
  const status = failure ? uiText("临时编辑保存失败")
    : pending ? readOnly ? uiText("临时编辑未保存") : uiText("正在保存临时编辑…")
      : saved ? uiText("临时编辑已保存") : draft?.outdated_edits ? uiText("请重新核对") : undefined
  const feedback = (failure || draft?.outdated_edits) && <>
    {draft?.outdated_edits && <Alert type="warning" message={uiText("部分临时编辑的依据已变化，请重新核对。")} />}
    {failure && <Alert type="error" message={failure} action={<Space wrap>
      {!readOnly && <Button disabled={saving} onClick={() => void save()}>{uiText("重试保存")}</Button>}
      <Button disabled={saving} onClick={discard}>{uiText("放弃临时修改")}</Button>
    </Space>} />}
  </>
  return { inputs, change, pending: !!pending, status, feedback }
}
