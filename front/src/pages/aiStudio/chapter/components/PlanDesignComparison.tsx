import { useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import { Alert, Button, Checkbox } from 'antd'
import { StudioChaptersService, StudioGenerationCanvasesService,
  type DesignUpdateRequest, type CanvasRead, type PlanRead, type PlanShot, type ShotDesignCard, type ReferenceDesignField } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { effective } from '../../generationCanvas/CanvasDesign'

type Translate = ReturnType<typeof useUiText>
type Selected = DesignUpdateRequest['selected']
type Key = Selected[string][number]
type Snapshot = { plan: PlanRead; canvas: CanvasRead }

function fieldValue(field: ReferenceDesignField | undefined, t: Translate) {
  const value = field?.document?.segments?.map(segment => {
    if (segment.kind === 'text') return segment.text
    const source = segment.source
    return '【' + t('引用') + ' ' + [source.canvas_id, source.card_id, source.port_id, source.position, source.object_id].filter(v => v !== null && v !== undefined).join('/') + '】'
  }).join('') ?? field?.text ?? ''
  return [value, field?.source_locator && t('来源') + ' · ' + field.source_locator,
    field?.purpose === 'constraint' && t('约束'), field?.purpose === 'background' && t('背景'),
    field?.authorship === 'model' && t('模型提取')].filter(Boolean).join('\n')
}

function scope(shot: PlanShot, items: Map<string, string>) {
  return shot.item_ids.map(id => [items.get(id) || id,
    shot.source_ranges?.[id]?.scope, shot.source_ranges?.[id]?.handoff].filter(Boolean).join(' · ')).join('\n')
}

/** 仅对照交付写入的各项设计。配对按回执定位，移卡和修订号不参与内容判定。 */
function comparisons({ plan, canvas }: Snapshot, t: Translate) {
  const first = plan.first_delivery
  const doc = canvas.document
  const fixed = doc.fixed_source
  if (!first || first.canvas_id !== canvas.id || fixed?.shooting_plan_id !== plan.id) return []
  const items = new Map(plan.structured_script.scenes.flatMap(scene => scene.items.map(item => [item.id, item.text] as const)))
  return [first, ...(plan.additions ?? [])].flatMap(batch =>
    (batch.added?.length ? batch.added : [batch]).map(item => {
      const basis = fixed.shot_basis?.[item.card_id]
      const shot = plan.shots?.find(row => row.id === item.shot_id)
      const card = doc.cards?.find((row): row is ShotDesignCard => row.type === 'direction.shot' && row.id === item.card_id)
      const location = { id: item.card_id, revision: batch.revision, name: card?.name || item.shot_id }
      if (!basis || basis.shot.id !== item.shot_id || basis.scene.id !== item.scene_id ||
          !shot || card?.shot_id !== shot.id) return location

      // 首交与补镜各自固定加入时的值。已更新的字段按最近一次实际应用值核对。
      const applied = plan.applied_designs?.[item.card_id]
      const old = basis.shot
      const previous = basis.designs.find(row => row.part === 'camera' && row.target === item.scene_id)
      const current = plan.shot_designs?.[shot.id]?.find(row => row.part === 'camera' && row.target === item.scene_id)
      const camera = plan.direction?.camera?.[item.scene_id]
      const original = [previous && (!previous.status || previous.status === 'here') && previous.content.text, old.technique].filter(Boolean).join('\n')
      const proposed = [(!current?.status || current.status === 'here') && camera?.text, shot.technique].filter(Boolean).join('\n')
      const cameraLayers = effective(doc, card, 'cinematography', t)
      const live = cameraLayers
        .map(([name, value]) => name === t('本镜安排') ? value : name + ' · ' + value).join('\n')
      const moved = scope(old, items) !== scope(shot, items) || JSON.stringify(old.item_ids) !== JSON.stringify(shot.item_ids)
      const row = (key: Key | undefined, label: string, initial: string, next: string, actual: string, changed = false, local = false) => {
        const base = (key && applied?.[key]) ?? initial
        const samePlan = base === next && !changed
        const reason = samePlan
          ? !local && actual === base ? '' : t('仅画布改，保留画布调整')
          : !local && actual === base ? t('仅方案改，画布仍沿用原值')
            : !local && actual === next && !changed ? t('双方相同，无需重复写入') : t('双方不同，需要核对')
        return { label, base, next, actual, reason, initial,
          update: !moved && !local && !changed && !samePlan && actual === base ? key : undefined }
      }
      return { ...location, scene: basis.scene_number, rows: [
        row('camera', t('摄影与拍法'), original, proposed, live, previous?.source !== current?.source && original === proposed,
          !!card.design_exceptions?.cinematography || cameraLayers.length > (card.design_requirements?.cinematography ? 1 : 0)),
        row('intent', t('创作意图'), old.intent, shot.intent, fieldValue(card.narrative_role, t)),
        row('picture', t('画面'), old.picture ?? '', shot.picture ?? '', fieldValue(card.visible_result, t)),
        row('sound', t('声音'), old.sound ?? '', shot.sound ?? '', fieldValue(card.sound, t)),
        row('duration', t('预计时长'), old.duration + ' 秒', shot.duration + ' 秒', fieldValue(card.estimated_duration, t)),
        ...(moved ? [row(undefined, t('剧本范围'), scope(old, items), scope(shot, items), scope(old, items), true)] : []),
      ] }
    }))
}

export function PlanDesignComparison({ plan, projectId, editToken, disabled }: {
  plan: PlanRead; projectId: string; editToken: string; disabled: boolean
}) {
  const t = useUiText()
  const [result, setResult] = useState<Snapshot | 'loading' | 'failed'>()
  const [selected, setSelected] = useState<Selected>({})
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const load = async () => {
    setSelected({})
    setResult('loading')
    try {
      const [latest, canvas] = await Promise.all([
        StudioChaptersService.getShootingPlan({ planId: plan.id, chapterId: plan.chapter_id }),
        StudioGenerationCanvasesService.canvasGet({ canvasId: plan.first_delivery!.canvas_id, projectId }),
      ])
      setResult(latest.data && canvas.data ? { plan: latest.data, canvas: canvas.data } : 'failed')
    } catch {
      setResult('failed')
    }
  }
  const data = typeof result === 'object' && result
  const groups = data ? comparisons(data, t) : []
  const count = Object.values(selected).flat().length
  const submit = async () => {
    if (!data || !count || saving || disabled) return
    setSaving(true)
    setFeedback('')
    try {
      const { data: receipt } = await StudioChaptersService.applyPlanDesign({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: { edit_token: editToken, revision: data.plan.revision, basis_version: data.plan.basis_version,
          canvas_revision: data.canvas.revision, selected },
      })
      if (!receipt || receipt.canvas_id !== data.canvas.id) throw new Error()
      const labels = groups.flatMap(group => 'rows' in group ? group.rows.flatMap(row =>
        row.update && receipt.applied[group.id]?.includes(row.update) ? [group.name + ' · ' + row.label] : []) : [])
      setFeedback(labels.length ? t('已更新') + ' · ' + labels.join('、') : t('没有差异'))
      await load()
    } catch {
      setFeedback(t('未能确认更新结果，请重新查看设计差异'))
    } finally {
      setSaving(false)
    }
  }
  return <>
    {data ? <Button disabled={saving} onClick={() => { setResult(undefined); setFeedback('') }}>{t('收起设计差异')}</Button>
      : <Button disabled={result === 'loading'} onClick={load}>{t(result === 'loading' ? '正在读取设计' : '查看设计差异')}</Button>}
    {result === 'failed' && <Alert type="error" message={t('读取失败，请重新查看设计差异')} />}
    {data && <section aria-label={t('设计差异')} style={{ overflowWrap: 'anywhere' }}>
      <p>{t('首次交付')} · {data.plan.first_delivery?.revision} · {data.plan.first_delivery?.basis_version}</p>
      <p>{t('已保存方案')} · {data.plan.revision} · {t('当前画布')} · {data.canvas.revision}</p>
      {(!groups.length || groups.some(group => !('rows' in group))) ? <p>{t('无法核实部分镜头的交付对应')}</p>
        : groups.every(group => 'rows' in group && group.rows.every(row => !row.reason)) && <p>{t('没有差异')}</p>}
      {groups.map(group => <article key={group.id}>
        <strong>{group.name} · {t('加入时方案版本')} {group.revision}</strong>
        {'rows' in group ? <>
          <span> · {t('第 {{count}} 场', { count: group.scene })}</span>
          {group.rows.map(row => <details key={row.label} open={!!row.reason}>
            <summary>{row.label} · {row.reason || t('未改')}</summary>
            {row.initial !== row.base && <p style={{ whiteSpace: 'pre-wrap' }}>{t('加入时')} · {row.initial || t('空')}</p>}
            <TextComparison compact title={row.label} beforeLabel={t('上次实际应用')} afterLabel={t('当前方案')}
              state={{ before: row.base, after: row.next }} />
            <p style={{ whiteSpace: 'pre-wrap' }}>{t('当前画布')} · {row.actual || t('空')}</p>
            {row.update && <Checkbox disabled={disabled || saving} checked={selected[group.id]?.includes(row.update) ?? false}
              onChange={event => {
                const key = row.update!
                const fields = selected[group.id] ?? []
                const next = { ...selected, [group.id]: event.target.checked ? [...fields, key] : fields.filter(k => k !== key) }
                if (!next[group.id].length) delete next[group.id]
                setSelected(next)
              }}>{t('采用方案')} · {group.name} · {row.label}</Checkbox>}
          </details>)}
        </> : <p>{t('无法核实')}</p>}
      </article>)}
      {!!count && <Button disabled={disabled} loading={saving} onClick={submit}>{t('更新画布')}</Button>}
      {feedback && <p role="status">{feedback}</p>}
    </section>}
  </>
}
