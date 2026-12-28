import { QuickCharacter } from './QuickCharacter'
import { ProjectRoleCasting } from './ProjectRoleCasting'
import { SceneCharacterMapping } from './SceneCharacterMapping'
import { Alert, Button, Input, Modal, Pagination, Radio, Space, Spin } from 'antd'
import { useEffect, useState } from 'react'
import { StudioEntitiesService, type PlanRead, type ProductionUse, type SceneCharacter, type ScriptItem_Output } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { withPieces } from './scriptCuts'
import { useUiText } from '../../../../uiText'

type Character = { id: string; name: string; description?: string }

export function SceneCharacterPicker({ projectId, place, plan, use, participant, item, method, disabled, save }: {
  projectId: string; place: string; plan: PlanRead; use: ProductionUse; participant: string
  item?: ScriptItem_Output; method?: string; disabled: boolean; save: (value: SceneCharacter) => Promise<boolean>
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<Character>()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [choices, setChoices] = useState<Character[]>()
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string>()
  const [projectBusy, setProjectBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const script = plan.structured_script
  const blocked = use.review_reason || method === 'exclude' || method === 'defer' || !plan.shooting_order.includes(use.scene_id)
  const links = open && item ? (item.upstream?.links ?? withPieces(script).conversion?.links)
    ?.filter(row => row.target === item.id && row.field === item.kind) : undefined
  useEffect(() => {
    if (!open) return
    setChoices(undefined)
    setSelected(undefined)
    setError('')
    const request = StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
      entityType: 'character', projectId, q: query, page, pageSize: 8,
    })
    request.then(({ data }) => {
      if (request.isCancelled) return
      setChoices(data?.items as Character[] ?? [])
      setTotal(data?.pagination.total ?? 0)
    }).catch(reason => { if (!request.isCancelled) setError(apiErrorMessage(reason)) })
    return () => request.cancel()
  }, [open, projectId, query, page])
  const rows = created && choices ? [created, ...choices.filter(row => row.id !== created.id)] : choices
  const submit = async () => {
    if (!selected || disabled || blocked || saving || projectBusy) return
    setSaving(true)
    try {
      if (await save({ scene_id: use.scene_id, participant_id: participant, item_id: use.item_id, character_id: selected })) {
        setOpen(false)
      } else setError(created ? t('本场选用失败，已创建的项目角色仍保留。') : t('保存失败'))
    } finally { setSaving(false) }
  }
  return <>
    {use.character_name && <span>{t('本场制作角色 · {{name}}', { name: use.character_name })}</span>}
    <Button type="link" size="small" aria-label={t('选用制作角色{{place}}', { place })}
      disabled={disabled || !!blocked} onClick={() => { setCreated(undefined); setSelected(undefined); setChoices(undefined); setQuery(''); setPage(1); setOpen(true) }}>
      {t('选用制作角色')}</Button>
    {creating && <QuickCharacter plan={plan} use={use} participant={participant} projectId={projectId}
      onClose={() => setCreating(false)} onSaved={role => {
        setCreating(false)
        setCreated(role)
        setSelected(role.id)
        setError('')
      }} />}
    {open && <Modal open={!creating} title={place} centered onCancel={() => { if (!saving && !projectBusy) setOpen(false) }}
      styles={{ body: { maxHeight: '65dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      okText={t('本场选用')} confirmLoading={saving} onOk={submit} okButtonProps={{ disabled: disabled || !!blocked || projectBusy || !selected }}>
      <p>{plan.name} · {t(script.origin === 'manual' ? '手动剧本' : '转换剧本')} · {item?.text || use.position}</p>
      {links?.map((link, index) => <blockquote key={index}>{link.start}–{link.end} · {link.excerpt}</blockquote>)}
      <SceneCharacterMapping plan={plan} use={use} selected={selected} projectId={projectId} />
      <ProjectRoleCasting projectId={projectId} plan={plan} use={use} participant={participant}
        selected={rows?.find(row => row.id === selected)} disabled={disabled || !!blocked || saving} onBusy={setProjectBusy} />
      {use.character_name && <p>{t('本场制作角色 · {{name}}', { name: use.character_name })}</p>}
      <p>{t('仅用于本场该参与者的全部动作，不指定演员或图片。')}</p>
      <Button disabled={disabled || !!blocked || saving || projectBusy || !choices}
        onClick={() => setCreating(true)}>{t('快捷创建角色')}</Button>
      <p>{t('保存至项目角色后，回到这里确认本场选用。项目对应需另行确认。')}</p>
      {created && <Alert type="success" message={t('项目角色已创建') + ' · ' + created.name + ' · ' + created.id.slice(0, 8)} />}
      <Input allowClear aria-label={t('搜索制作角色')} placeholder={t('搜索制作角色')} value={query} disabled={saving || projectBusy}
        onChange={event => { setQuery(event.target.value); setPage(1) }} />
      {error && <Alert type="error" message={error} />}
      {!rows ? !error && <Spin /> : !rows.length ? t('暂无制作角色') :
        <Radio.Group value={selected} disabled={saving || projectBusy} onChange={event => setSelected(event.target.value)}>
          <Space direction="vertical">{rows.map(row =>
            <Radio key={row.id} value={row.id}>{row.name} · {row.id.slice(0, 8)}
              <div>{row.description}</div></Radio>)}</Space>
        </Radio.Group>}
      <Pagination hideOnSinglePage current={page} pageSize={8} showSizeChanger={false} total={total}
        disabled={saving || projectBusy} onChange={setPage} />
    </Modal>}
  </>
}
