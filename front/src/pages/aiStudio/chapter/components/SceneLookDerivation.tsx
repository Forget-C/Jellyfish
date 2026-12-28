import { Alert, Button, Space, Spin } from 'antd'
import { useEffect, useState } from 'react'
import { StudioCharacterLooksService, type CharacterLookRead, type DeriveLook } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { ProjectRolePicker } from '../../assets/components/BorrowLook'
import { DeriveLookForm } from '../../assets/components/DeriveLookForm'

/** 目标固定为当前出镜的制作角色，保存新套后仍须另行选图。 */
export function SceneLookDerivation({ projectId, characterId, name, disabled, onSaved, onClose, saving, setSaving }: {
  projectId: string; characterId: string; name?: string | null; disabled: boolean
  onSaved: (look: CharacterLookRead) => void; onClose: () => void
  saving: boolean; setSaving: (saving: boolean) => void
}) {
  const t = useUiText()
  const [role, setRole] = useState<{ id: string; name: string }>()
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [draft, setDraft] = useState<DeriveLook>()
  const [error, setError] = useState('')
  const source = looks?.find(look => look.id === draft?.expected_source?.id)
  useEffect(() => {
    if (!role) return
    const request = StudioCharacterLooksService.listCharacterLooks({ characterId: role.id })
    request.then(({ data }) => setLooks(data ?? []))
      .catch(e => { if (!request.isCancelled) setError(apiErrorMessage(e)) })
    return () => request.cancel()
  }, [role])
  const save = async () => {
    if (!draft || !source || disabled || saving) return
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.deriveCharacterLook({
        characterId: source.character_id, lookId: source.id, requestBody: { ...draft, name: draft.name.trim() },
      })
      if (!data || data.character_id !== characterId) throw new Error(t('结果不明，请用原请求重试'))
      onSaved(data)
      onClose()
    } catch (e) {
      setError(apiErrorMessage(e))
    } finally { setSaving(false) }
  }
  return <>
    <div className="max-h-[60dvh] overflow-y-auto [scrollbar-gutter:stable]">
      <Space direction="vertical" className="w-full break-all">
        <strong>{t('目标角色')} · {name} <small>{characterId}</small></strong>
        {!role ? <ProjectRolePicker projectId={projectId} characterId={characterId} disabled={disabled}
          placeholder={t('搜索来源角色')} onSelect={setRole} /> : <>
          <div>{t('来源角色')} · {role.name} <small>{role.id}</small>
            <Button disabled={saving} onClick={() => {
              setRole(undefined)
              setLooks(undefined)
              setDraft(undefined)
              setError('')
            }}>{t('更换来源角色')}</Button>
          </div>
          {!looks && !error && <Spin />}
          {looks?.length === 0 && t('暂无定妆照')}
          {draft && source ? <DeriveLookForm source={source} disabled={disabled || saving} value={draft} changedImages={[]}
            onChange={value => setDraft({ ...value, request_id: crypto.randomUUID() })} />
            : looks?.map(({ tasks: _tasks, derived_from: _origin, ...expected_source }) =>
              <Button key={expected_source.id} className="h-auto whitespace-normal break-all" disabled={disabled}
                onClick={() => setDraft({ request_id: crypto.randomUUID(), name: '', images: [], target_character_id: characterId, expected_source })}>
                {expected_source.name}
              </Button>)}
        </>}
        {error && <Alert type="error" message={error} />}
      </Space>
    </div>
    <Space wrap className="mt-3 flex justify-end">
      <Button style={{ minHeight: 36 }} disabled={saving} onClick={onClose}>{t('取消衍生')}</Button>
      <Button style={{ minHeight: 36 }} type="primary" loading={saving} disabled={disabled || !draft?.name.trim() || !draft.images.length} onClick={save}>{t('保存新套')}</Button>
    </Space>
  </>
}
