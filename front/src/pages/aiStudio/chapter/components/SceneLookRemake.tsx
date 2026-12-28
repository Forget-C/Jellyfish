import { Alert, Button, Modal, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioCharacterLooksService, StudioEntitiesService, type CharacterLookRead, type DeriveLook, type PlanActor } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { DeriveLookForm } from '../../assets/components/DeriveLookForm'

/** 场内新人可与项目默认不同。核对原套后另存设计，旧图在生成预览中逐张选择。 */
export function SceneLookRemake({ look, actor, disabled, close, configure }: {
  look: CharacterLookRead; actor: PlanActor; disabled: boolean
  close: () => void; configure: (target: CharacterLookRead) => void
}) {
  const t = useUiText()
  const [draft, setDraft] = useState<DeriveLook>()
  const [role, setRole] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioEntitiesService.getEntityApiV1StudioEntitiesEntityTypeEntityIdGet({
      entityType: 'character', entityId: look.character_id,
    })
    request.then(({ data }) => {
      if (!data) throw new Error(t('角色不存在'))
      const { tasks: _tasks, derived_from: _origin, ...expected_source } = look
      setRole(data.name)
      setDraft({ request_id: crypto.randomUUID(), name: look.name + ' · ' + actor.name, images: [],
        expected_source, remake_actor_id: actor.id, expected_default_actor_id: data.default_actor_id ?? null })
    }).catch(e => { if (!request.isCancelled) setError(apiErrorMessage(e)) })
    return () => request.cancel()
  }, [look, actor.id, actor.name, t])
  const derive = async () => {
    if (!draft || disabled || saving) return
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.deriveCharacterLook({
        characterId: look.character_id, lookId: look.id, requestBody: { ...draft, name: draft.name.trim() },
      })
      if (!data || data.character_id !== look.character_id || data.derived_from?.remake_actor_id !== actor.id)
        throw new Error(t('结果不明，请用原请求重试'))
      configure(data)
    } catch (e) {
      setError(apiErrorMessage(e))
    } finally { setSaving(false) }
  }
  return <Modal open centered title={t('按新人重制')} onCancel={close} closable={!saving} maskClosable={false} keyboard={!saving}
    styles={{ body: { maxHeight: '55dvh', overflowY: 'auto' } }}
    footer={<Space wrap>
      <Button disabled={saving} onClick={close}>{t('取消')}</Button>
      <Button disabled={!draft || disabled || saving} onClick={() => configure({ ...look, references: draft?.references ?? [] })}>{t('在原套试做')}</Button>
      <Button type="primary" loading={saving} disabled={disabled || !draft?.name.trim()} onClick={() => void derive()}>{t('保存并配置生成')}</Button>
    </Space>}>
    <div className="break-all">
      {error && <Alert type="error" message={error} />}
      {draft && <>
        <div>{t('目标角色')} · {role} · {look.character_id}</div>
        <div>{t('项目默认演员')} · {draft.expected_default_actor_id ?? t('未选角')}</div>
        <div>{t('本次出镜演员')} · {actor.name} · {actor.id}</div>
        <p>{t('建议衍生新套。原套试做沿用原套文字，追加图片后会有多位演员。旧图需在下一步另选。')}</p>
        <DeriveLookForm source={look} value={draft} changedImages={[]} disabled={disabled || saving} onChange={setDraft} />
      </>}
    </div>
  </Modal>
}
