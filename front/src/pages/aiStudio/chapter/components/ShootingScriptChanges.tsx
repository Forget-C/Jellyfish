import { Alert, Button, Modal, Space } from 'antd'
import { memo, useState, type ReactNode } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioChaptersService, type PlanRead, type PlanSyncResult, type AdoptedScript, type ScriptHeader } from '../../../../services/generated'
import { useUiText, uiText as t } from '../../../../uiText'
import { withPieces } from './scriptCuts'
import { headerFields, itemFields, modes, pendingScriptTargets, roles, scriptKinds } from './scriptItems'

const clean = (value?: string) => value?.trim().replace(/\s+/g, ' ') ?? ''
const header = (scene: ScriptHeader) => Object.values(headerFields(scene)).map(clean).filter(Boolean).join(' · ')
type Row = { position: string; text: string; scene?: string; references?: string; restricted?: boolean }

// 原文另行核对。只投影采用内容与实际引用，排除保存时间、任务编号和编辑回执。
function rows(script: AdoptedScript) {
  const result = new Map<string, Row>()
  const pending = pendingScriptTargets(script)
  const proof = withPieces(script).conversion
  const people = new Map(script.identity_basis?.assignments.map(row => [row.owner, row.name]))
  const objects = new Map(script.objects?.map(row => [row.id, row.name]))
  result.set('chapter', { position: t('全章明确要求'), text: [clean(script.requirements), clean(script.notes)].join('\n') })
  script.scenes.forEach((scene, index) => {
    const position = t('第 {{count}} 场', { count: index + 1 })
    const members = new Map(scene.participants?.map(p => {
      const target = (p.object_id && objects.get(p.object_id)) || people.get(p.identity_id) || t('待核对')
      return [p.id, { text: [clean(p.name), clean(p.position), target !== p.name && target].filter(Boolean).join(' · '),
        ref: [p.id, p.identity_id, p.object_id, p.role_id] }]
    }))
    const participants = [...members.values()]
    result.set('scene:' + scene.id, { position, scene: scene.id,
      references: JSON.stringify(participants.map(p => p.ref)),
      text: [header(scene), ...participants.map(p => t('参与者') + ' · ' + p.text)].filter(Boolean).join('\n') })
    scene.items.forEach((item, i) => {
      const fields = itemFields(item.kind)
      const ids = item.participant_ids ?? []
      const events = proof?.events?.flatMap(({ targets, fact }, eventIndex) => {
        if (!targets.includes(item.id)) return []
        const edit = script.recipient_edits?.find(row => row.event_index === eventIndex)
        if (!fact.transfer) return [fact.outcome?.excerpt]
        if (fact.outcome && !proof?.links.some(link => link.target === item.id && link.field === item.kind &&
          link.start < fact.outcome.end && fact.outcome.end <= link.end)) return []
        return [[people.get(fact.transfer.item), (people.get(fact.transfer.ended) ?? t('待核对')) + t('结束持有'),
          (people.get(edit?.started ?? fact.transfer.started) ?? t('待核对')) + t('开始持有')].join(' · ')]
      })
      const edges = proof?.continuity?.filter(edge => edge.target === item.id)
      const missing = proof && item.kind === 'action' && !events?.length && !edges?.length
      const text = [
        ...item.joined?.map(row => t('合场') + ' · ' + header(row)) ?? [],
        t(scriptKinds[item.kind]), clean(item.text),
        ...ids.map(id => {
          const usage = item.participation?.[id]
          return [members.get(id)?.text ?? t('待核对'), ...usage?.roles?.map(r => t(roles[r])) ?? [],
            ...usage?.modes?.map(m => t(modes[m])) ?? [], members.get(usage?.medium_id ?? '')?.text].filter(Boolean).join(' ')
        }),
        ...Object.entries(item.attributes ?? {}).sort().map(([key, value]) => clean(value) && t(fields[key]) + ' ' + clean(value)),
        ...events ?? [], ...edges?.map(edge => [t(edge.kind), edge.subject, script.recipient_edits?.some(edit => proof?.events?.[edit.event_index]?.targets.includes(edge.source)) ? t('原判仅作出处') : edge.excerpt].join(' · ')) ?? [],
        ...proof?.fact_waits?.filter(row => row.targets.includes(item.id)).map(row => row.fact.reason) ?? [],
        script.recipient_edits?.some(edit => edit.pending.includes(item.id)) ? t('交接未决') : pending.has(item.id) && t('待核对'), missing && t('缺少事件判断'),
      ]
      result.set('item:' + item.id, { position: position + ' · ' + (i + 1), scene: scene.id,
        restricted: pending.has(item.id) || !!missing, text: text.filter(Boolean).join(' · '),
        references: JSON.stringify([ids.map(id => [members.get(id)?.ref, item.participation?.[id]?.medium_id]),
          edges?.map(edge => edge.source), item.joined?.map(row => row.id)]) })
    })
  })
  return result
}

export const ShootingScriptChanges = memo(function ShootingScriptChanges({ previous, current, fixed, children }: { fixed: boolean; children?: ReactNode; previous: AdoptedScript; current?: AdoptedScript | null }) {
  const t = useUiText()
  const before = rows(previous)
  const after = current && rows(current)
  if (!after || !current) return <p>{t('尚未采用正式剧本')}</p>
  const changes = [...new Set([...before.keys(), ...after.keys()])].flatMap(key => {
    const a = before.get(key)
    const b = after.get(key)
    const scene = key.startsWith('scene:')
    const moved = a && b && a.scene !== b.scene
    const reference = a?.references !== b?.references
    if (!moved && !reference && a?.position === b?.position && a?.text === b?.text) return []
    // 两侧均有稳定项时才判断跨场去向。单侧场头即使同名也不自动对应。
    const title = !a ? scene ? t('新增场次') : t('新增')
      : !b ? scene ? t('移除场次') : t('移除')
        : moved && !before.has('scene:' + b.scene) && after.has('scene:' + a.scene) ? t('拆场')
          : moved && !after.has('scene:' + a.scene) && before.has('scene:' + b.scene) ? t('合场')
            : moved || a.position !== b.position ? t('顺序变化') : t('内容变化')
    const uncertain = !a || !b || (reference && a.text === b.text)
    return [<div key={key}>
      <strong>{title} · {a?.position ?? b?.position}{a && b && a.position !== b.position && ' → ' + b.position}
        {uncertain && ' · ' + t('待核对')}</strong>
      <TextComparison compact title={title} beforeLabel={t('方案留存稿')} afterLabel={t('当前正式剧本')}
        state={{ before: a?.text ?? '', after: b?.text ?? '' }} />
    </div>]
  })
  const basis = current.identity_basis
  if (!changes.length && basis?.status === previous.identity_basis?.status) return null
  const limits = [...after.values()].filter(row => row.restricted)
  return <details>
    <summary style={{ lineHeight: '40px', cursor: 'pointer' }}>{t('核对剧本差异')}</summary>
    <section aria-label={t('剧本变化')}>
      <p>{t('当前正式剧本')} · {basis?.status === 'confirmed'
        ? basis.assignments.length ? t('剧本身份已确认') : t('已确认空清单，可准备空镜')
        : basis?.status === 'pending' ? t('剧本身份待确认') : t('剧本缺少有效的全文身份依据')}</p>
      {!!limits.length && <p>{t('待核对')} · {limits.map(row => row.position).join(' / ')}</p>}
      <p>{fixed ? t('本方案沿用首次交付时固定的剧本和身份依据。要使用当前正式剧本，请返回画布列表另建拍摄方案。')
        : t('确认同步前，方案继续使用留存稿及其身份依据。')}</p>
      <details>
        <summary style={{ lineHeight: '40px', cursor: 'pointer' }}>{t('查看当前正式剧本')}</summary>
        {[...after].map(([key, row]) => row.text.trim() &&
          <p key={key}><strong>{row.position}</strong> · {row.text}</p>)}
      </details>
      {changes}
      {children}
    </section>
  </details>
})

type SyncProps = {
  plan: PlanRead
  chapterVersion: string
  editToken: string
  disabled: boolean
  finish: () => void
}

/** 预览只读。提交时复用打开预览时的两端版本和编辑凭据。 */
export function ScriptSync({ plan, chapterVersion, editToken, disabled, finish }: SyncProps) {
  const t = useUiText()
  const [review, setReview] = useState<{ result: PlanSyncResult; request: ReturnType<typeof input> }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = () => ({ edit_token: editToken, chapter_version: chapterVersion, revision: plan.revision, basis_version: plan.basis_version })
  const submit = async () => {
    const request = review?.request ?? input()
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.syncShootingPlan({
        chapterId: plan.chapter_id, planId: plan.id, requestBody: { ...request, confirm: !!review },
      })
      if (!data) throw new Error(t('请重新打开方案核对保存结果'))
      if (review) finish()
      else setReview({ result: data, request })
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const cancel = () => {
    if (busy) return
    setReview(undefined)
    setError('')
  }
  const feedback = error && <Alert role="alert" type="error" message={error} />
  return <>
    <Button loading={busy && !review} disabled={disabled} onClick={submit}>{t('预览同步')}</Button>
    {!review && feedback}
    <Modal open={!!review} title={t('同步正式剧本')} onCancel={cancel} closable={!busy}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      footer={<Space wrap>
        <Button disabled={busy} onClick={cancel}>{t('取消同步')}</Button>
        <Button type="primary" disabled={disabled || !!error} loading={busy} onClick={submit}>{t('确认整套同步')}</Button>
      </Space>}>
      {feedback}
      {review && <>
        <strong>{plan.name} · {t('整套方案切换到当前正式剧本，未能对应的决定仅留作核对。')}</strong>
        <p>{t('拍摄范围')} · {t('保留仍可对应的拍摄顺序，新增场次暂不纳入。')}</p>
        <p>{t('后场状态与揭示位置按新稿顺序核对。已有任务保留原依据，不转用授权，不生成分镜或新增费用。')}
          {t('在途任务')} · {review.result.active_tasks}</p>
        {!!review.result.task_impacts?.length && <section>
          <strong>{t('本人任务与耗费')}</strong>
          <p>{t('已受理任务不取消。换稿后未用授权不沿用，续办须核实回执、剩余额度并重新授权。')}</p>
          {review.result.task_impacts.map(row => <p key={row}>{row}</p>)}
        </section>}
        {(['review', 'unavailable', 'retained'] as const).map((key, i) => <section key={key}>
          <strong>{t(['需决定', '不可用', '可靠对应'][i])} · {review.result[key]?.length ?? 0}</strong>
          {review.result[key]?.map((row, index) => <p key={index}>{row}</p>)}
        </section>)}
      </>}
    </Modal>
  </>
}
