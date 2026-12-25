import { Alert, Button, Spin } from 'antd'
import { useEffect, useState } from 'react'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { StudioEntitiesService, type CastRemoval } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from './utils'

const purposes = { style: '风格', design: '设计', identity: '身份', layout: '布局', prop: '道具', costume: '服装' }

/** 删除确认仅使用本次打开且与当前对象匹配的核对结果。 */
export function useCastRemoval(kind: string, target?: { id: string; name: string }) {
  const uiText = useUiText()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ kind: string; target: typeof target; data?: CastRemoval; error?: string }>()
  useEffect(() => {
    setState(undefined)
    if (!target || (kind !== 'character' && kind !== 'actor')) return
    let active = true
    StudioEntitiesService.inspectCastRemoval({ entityType: kind, entityId: target.id })
      .then(({ data }) => {
        if (active) setState({ kind, target, data: data ?? undefined })
      })
      .catch(reason => {
        if (active) setState({ kind, target, error: apiErrorMessage(reason) })
      })
    return () => { active = false }
  }, [kind, target, attempt])

  if (!target || (kind !== 'character' && kind !== 'actor')) return { blocked: false }
  if (!state || state.kind !== kind || state.target !== target) return { blocked: true, details: <Spin /> }
  const retry = <Button size="small" onClick={() => {
    setState(undefined)
    setAttempt(value => value + 1)
  }}>{uiText("重新核对删除范围")}</Button>
  const { data, error } = state
  if (!data || data.name !== target.name) return {
    blocked: true, details: <Alert action={retry} type="error" message={error || uiText("无法核对删除范围，请刷新后重试")} />,
  }
  const { roles, looks, blockers, default_actor: actor } = data
  const details = <div style={{ overflowWrap: 'anywhere', maxHeight: '40dvh', overflowY: 'auto' }}>
    {retry}
    <p>{uiText("将移除 {{count}} 项图片关联，保留原文件。", { count: data.image_count })}</p>
    {actor && <p>{uiText("将解除与 {{actor}} 的选角，演员资料保留。", { actor })}</p>}
    {!!data.references.length && <>
      <strong>{uiText("将解除以下长期参考，保留原文件。")}</strong>
      <ul>{data.references.map(({ file_id, role }, index) => <li key={index}>
        <img width={44} height={44} style={{ objectFit: 'contain' }} src={buildFileDownloadUrl(file_id)} alt="" />
        {uiText(purposes[role])} · {file_id}
      </li>)}</ul>
    </>}
    {!!data.performer_credits.length && <>
      <strong>{uiText("以下定妆照保留实际演员记录")}</strong>
      <ul>{data.performer_credits.map((credit, index) => <li key={index}>{credit}</li>)}</ul>
    </>}
    {!!roles.length && <>
      <strong>{uiText("请先为以下角色换选或解除默认演员")}</strong>
      <ul>{roles.map(name => <li key={name}>{name}</li>)}</ul>
    </>}
    {!!looks.length && <>
      <strong>{uiText("请先处理以下定妆照")}</strong>
      <ul>{looks.map(look => <li key={look.id}>{look.name}
        {!!look.borrowers.length && uiText("（借用角色 {{names}}）", { names: look.borrowers.join(', ') })}
      </li>)}</ul>
    </>}
    {blockers.map(reason => <Alert key={reason} type="warning" message={uiText(reason)} />)}
  </div>
  return { blocked: Boolean(roles.length || looks.length || blockers.length), review: data.review, details }
}
