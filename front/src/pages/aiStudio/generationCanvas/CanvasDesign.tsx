import { createContext, useState } from 'react'
import { Flex, Input, Select } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import type { CanvasDocument, CanvasSnapshot, ImageModelCard, TextModelCard, VideoModelCard, PromptInstruction, PromptDocument, CanvasStoryboardScene, ShotDesignCard } from '../../../services/generated'
import { positionTitle } from './ShotProductions'
import { RunInputReferences } from './RunPreview'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { describe, parts, statuses } from '../shotDesignText'
import { useUiText } from '../../../uiText'

export const OpenShotDesign = createContext<((cardId: string) => void) | undefined>(undefined)

export const departments = {
  cinematography: '摄影', direction: '导演', performance: '表演', staging: '调度', continuity: '连续性', prompt: '提示词',
}
type Scope = {
  key: string
  title: string
  owner: CanvasDocument | CanvasStoryboardScene | ShotDesignCard
  exception?: boolean
}
const values = (scope: Scope) => scope.exception ? (scope.owner as ShotDesignCard).design_exceptions : scope.owner.design_requirements
const shots = (doc: CanvasDocument) => (doc.cards || []).filter((c): c is ShotDesignCard => c.type === 'direction.shot')
const sceneShots = (doc: CanvasDocument, scene: CanvasStoryboardScene, shot: ShotDesignCard) =>
  scene.shot_ids.includes(doc.storyboard?.shots.find(s => s.card_id === shot.id)?.shot_id ?? shot.shot_id ?? shot.id)

/** 同专业的共同要求、场次补充和本镜安排叠加。本镜例外替换该专业的整个组合。 */
export function effective(doc: CanvasDocument, shot: ShotDesignCard, role: string, t: ReturnType<typeof useUiText>) {
  const exception = shot.design_exceptions?.[role]
  if (exception) return [[t('局部例外'), exception]]
  return [
    [t('画布共同要求'), doc.design_requirements?.[role]],
    ...(doc.storyboard?.scenes || []).filter(scene => sceneShots(doc, scene, shot)).map(scene => [scene.title, scene.design_requirements?.[role]]),
    [t('本镜安排'), shot.design_requirements?.[role]],
  ].filter(row => row[1])
}

function apply(doc: CanvasDocument, scope: Scope, role: string, text: string): CanvasDocument {
  const fields = { ...values(scope) }
  if (text) fields[role] = text
  else delete fields[role]
  const patch = { [scope.exception ? 'design_exceptions' : 'design_requirements']: Object.keys(fields).length ? fields : undefined }
  if (scope.owner === doc) return { ...doc, ...patch }
  if ('scene_id' in scope.owner && doc.storyboard) return { ...doc, storyboard: {
    ...doc.storyboard, scenes: doc.storyboard.scenes?.map(scene => scene === scope.owner ? { ...scene, ...patch } : scene),
  } }
  return { ...doc, cards: doc.cards?.map(card => card === scope.owner ? { ...card, ...patch } : card) }
}

function Summary({ doc, shot, heading }: { doc: CanvasDocument; shot: ShotDesignCard; heading?: string }) {
  const t = useUiText()
  const entries = Object.entries(departments).flatMap(([role, name]) => effective(doc, shot, role, t).map(([source, text], i) =>
    <div key={role + i}>{[t(name), source, text].join(' · ')}</div>))
  if (!entries.length) return null
  return <div style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
    {heading && <strong>{heading}</strong>}
    {entries}
  </div>
}

/** 场次卡和制作归属只用于定位，不将设计文字隐式写入模型输入。 */
export function CardDesign({ doc, id }: { doc: CanvasDocument; id: string }) {
  const t = useUiText()
  const scene = doc.storyboard?.scenes?.find(item => item.card_id === id)
  const related = shots(doc).filter(shot => shot.id === id || shot.productions?.some(p => p.model_card_id === id) ||
    (scene && sceneShots(doc, scene, shot)))
  if (!related.length || (!doc.design_requirements && !doc.storyboard?.scenes?.some(s => s.design_requirements) &&
    !related.some(shot => shot.design_requirements || shot.design_exceptions))) return null
  return <div style={{ maxHeight: '20vh', overflowY: 'auto', flexShrink: 0 }}>{related.map(shot => <Summary key={shot.id} doc={doc} shot={shot}
    heading={shot.id === id ? undefined : shot.name || t('镜头')} />)}</div>
}

type Decision = '更新' | '保留原文' | '解除引用' | '暂缓核对'

function uses(segment: NonNullable<PromptDocument['segments']>[number], doc: CanvasDocument, role: string): segment is PromptInstruction {
  return segment.kind === 'instruction' && segment.command === '画布共同要求' && !segment.references?.length &&
    segment.parameters?.canvas_id === doc.id && segment.parameters.role === role
}

// 暂缓只标注复核，显式引用仍按共同要求展开。保留则把当前位置固定为普通文字。
function decide(doc: CanvasDocument, role: string, initial: string, decisions: Map<PromptInstruction, Decision>): CanvasDocument {
  return { ...doc, cards: doc.cards?.map(card => {
    if (!('prompt' in card) || !card.prompt?.segments) return card
    const segments = card.prompt.segments.flatMap<NonNullable<PromptDocument['segments']>[number]>(segment => {
      if (!uses(segment, doc, role)) return [segment]
      const choice = decisions.get(segment)
      if (!choice) return [segment]
      if (choice === '解除引用') return []
      if (choice === '保留原文') return [{ kind: 'text', id: segment.id, text: initial }]
      const parameters = { ...segment.parameters }
      if (choice === '暂缓核对') parameters.review_from = parameters.review_from ?? initial
      else delete parameters.review_from
      return [{ ...segment, parameters }]
    })
    return { ...card, prompt: { segments } }
  }) }
}

/** 仅按已交镜头的固定引用查阅，不按同名场地推断范围。 */
function SharedBasis({ doc, cardId }: { doc: CanvasDocument; cardId?: string }) {
  const t = useUiText()
  const [selected, choose] = useState('')
  const fixed = doc.fixed_source
  if (!fixed?.shared_designs?.length) return null
  const entries = shots(doc).flatMap(card => {
    const basis = fixed.shot_basis?.[card.id]
    if (!basis || (cardId && cardId !== card.id)) return []
    return (basis.cross_scenes ?? [{ ...basis.scene, scene_number: basis.scene_number, item_ids: basis.shot.item_ids }])
      .map(scene => ({ scene, basis, card }))
  })
  const names = new Map(entries.map(({ scene }) => [scene.id, t('第 {{count}} 场', { count: scene.scene_number })]))
  return <section style={{ overflowWrap: 'anywhere', maxHeight: '25vh', overflowY: 'auto' }}>
    <strong>{t('交付依据')}</strong>
    {!cardId && <Flex wrap gap="small">
      {[['', t('全部场次')], ...names].map(([id, label]) => <Button key={id} variant="quiet" aria-pressed={selected === id}
        onClick={() => choose(id)}>{label}</Button>)}
    </Flex>}
    {entries.filter(({ scene }) => !selected || scene.id === selected).map(({ scene, basis, card }) =>
      <div key={JSON.stringify([scene.id, card.id])}>
        <b>{names.get(scene.id)} · {card.name}</b>
        {basis.delivery_batch && <> · {t('第 {{number}} 批', { number: basis.delivery_batch })}</>}
        {basis.designs.filter(row => row.target === scene.id || scene.item_ids.includes(row.target)).map(row => {
          const shared = fixed.shared_designs?.[basis.shared_refs?.[row.source] ?? -1]
          return <div key={row.source}>{[shared && t('共同设计'), t(parts[row.part]), describe(shared?.content ?? row.content),
            row.status && t(statuses[row.status]), row.note].filter(Boolean).join(' · ')}</div>
        })}
        {scene.item_ids.map(id => <div key={id}>{basis.items[id]} {describe(basis.shot.source_ranges?.[id])}</div>)}
        {Object.entries(card.design_exceptions ?? {}).map(([key, value]) => <div key={key}>
          {t('局部例外优先生效')} · {t(departments[key as keyof typeof departments])} · {value}
        </div>)}
      </div>)}
  </section>
}

export function CanvasDesign({ doc, disabled, onChange, snapshot, start, dismiss }: {
  start: string; dismiss: () => void
  snapshot?: CanvasSnapshot
  doc: CanvasDocument; disabled: boolean; onChange: (doc: CanvasDocument) => void
}) {
  const t = useUiText()
  const [key, select] = useState(start)
  const [role, setRole] = useState('cinematography')
  const [draft, setDraft] = useState<string>()
  const [preview, setPreview] = useState(false)
  const [choices, choose] = useState(new Map<PromptInstruction, Decision>())
  const [promoting, promote] = useState(false)
  const reset = () => { choose(new Map()); promote(false); setDraft(undefined); setPreview(false) }
  const all = shots(doc)
  const title = (shot: ShotDesignCard) => shot.name || t('镜头') + ' ' + (all.indexOf(shot) + 1)
  const scopes: Scope[] = [
    { key: 'canvas', title: t('画布共同要求'), owner: doc },
    ...(doc.storyboard?.scenes || []).map(owner => ({ key: 'scene:' + owner.scene_id, title: t('场次') + ' · ' + owner.title, owner })),
    ...all.flatMap(owner => [
      { key: 'shot:' + owner.id, title: title(owner) + ' · ' + t('本镜安排'), owner },
      { key: 'exception:' + owner.id, title: title(owner) + ' · ' + t('局部例外'), owner, exception: true },
    ]),
  ]
  const scope = scopes.find(s => s.key === key) || scopes[0]
  const initial = values(scope)?.[role] || ''
  const text = draft ?? initial
  const common = scope.owner === doc
  const next = preview ? apply(doc, scope, role, text.trim()) : doc
  const models = (doc.cards || []).filter((card): card is ImageModelCard | TextModelCard | VideoModelCard => 'prompt' in card)
  const name = (id: string) => doc.display_titles?.['card:' + id] || id
  const pinned = new Map<string, string>()
  for (const owner of all) {
    const id = doc.fixed_source?.shot_basis?.[owner.id]?.shot.id
    const local = id && id === owner.shot_id && doc.dynamic_requirements?.[id]?.[role]
    if (local) for (const link of owner.productions ?? []) pinned.set(link.model_card_id, local)
  }
  const references = common ? models.flatMap(card => (card.prompt?.segments || []).flatMap((segment, i) =>
    uses(segment, doc, role) ? [{ card, segment, index: i + 1 }] : [])) : []
  const dynamic = references.filter(({ card }) => !pinned.has(card.id))
  const decisions = new Map(dynamic.map(({ segment }) => [segment, choices.get(segment) || '更新' as Decision]))
  const lines = common && promoting ? models.flatMap(card => (card.prompt?.segments || []).flatMap(segment =>
    segment.kind === 'text' ? (segment.text || '').split(/(?<=[。！？!?])|\n/).map(line => line.trim()).filter(Boolean)
      .map(line => ({ card, line })) : [])) : []
  const changedShots = preview ? shots(next).flatMap((shot, i) =>
    JSON.stringify(effective(doc, all[i], role, t)) !== JSON.stringify(effective(next, shot, role, t)) ? [all[i]] : []) : []
  const basis = models.filter(card => card.prompt_basis?.some(entry => changedShots.some(shot =>
    entry.card_id === shot.id)))
  // 归属只用于定位。动态输入由显式引用决定，历史输入按产物批次读取。
  const affected = new Set(dynamic.filter(({ segment }) => decisions.get(segment) !== '保留原文').map(({ card }) => card.id))
  const locations = (id: string) => all.flatMap(owner => (owner.productions || []).filter(link => link.model_card_id === id)
    .map(link => [title(owner), positionTitle(t, owner, link.position_id)].filter(Boolean).join(' · ')))
  const results = (id: string) => snapshot?.current_outputs[id]?.map(output => {
    if (!output.file_id || !output.result_set_id) return null
    const node = snapshot.runs.flatMap(run => run.nodes).find(row => row.card_id === id && row.result_set_id === output.result_set_id)
    const input = node?.basis?.input
    const current = snapshot.production_inputs_current?.[output.result_set_id]
    return <div key={output.source.position} style={{ overflowWrap: 'anywhere' }}>
      {t('关联成果')} · {output.file_id}
      {!affected.has(id) && current !== undefined && <> · {t(current ? '生成输入未变化' : '生成输入已变化')}</>}
      {input && <details>
        <summary>{t('产出时输入')}</summary>
        {input.text && <CanvasTextPreview label={t('历史输入')} text={input.text} />}
        <RunInputReferences input={input} />
        {Object.entries(node.basis.model?.params || {}).map(([key, value]) =>
          value !== null && <div key={key}>{key} · {String(value)}</div>)}
      </details>}
    </div>
  })
  const shot = !scope.exception && 'shot_id' in scope.owner ? scope.owner : undefined
  const delivered = shot && role === 'cinematography' && doc.fixed_source?.shot_basis?.[shot.id]
  const camera = delivered && delivered.designs.find(row => row.part === 'camera' && row.target === delivered.scene.id)
  const technique = delivered && [camera && (!camera.status || camera.status === 'here') && camera.content.text,
    delivered.shot.technique].filter(Boolean).join('\n')
  return (
    <WorkbenchModal open title={t(doc.fixed_source?.shooting_plan_id ? '当前画布设计' : '专业设计')}
      onCancel={dismiss} footer={<Button onClick={dismiss}>{t('完成')}</Button>}>
      <Flex vertical gap="small">
        <Flex gap="small" wrap>
          {scopes.map(s => <Button key={s.key} aria-pressed={s === scope} variant={s === scope ? 'secondary' : 'quiet'}
            onClick={() => { reset(); select(s.key) }}>{s.title}</Button>)}
        </Flex>
        <SharedBasis key={scope.key} doc={doc} cardId={'id' in scope.owner && !common ? scope.owner.id : undefined} />
        <Select aria-label={t('专业')} value={role} options={Object.entries(departments).map(([value, label]) => ({ value, label: t(label) }))}
          onChange={value => { reset(); setRole(value) }} />
        {common && !disabled && !preview && <>
          <Button aria-pressed={promoting} onClick={() => promote(!promoting)}>{t('提为共同要求')}</Button>
          {promoting && <Flex vertical style={{ maxHeight: '22vh', overflowY: 'auto' }}>
            {lines.length ? lines.map(({ card, line }, i) => <Flex key={i} align="center" gap="small">
              {name(card.id)}
              <Button variant="quiet" onClick={() => { setDraft(line); promote(false) }}>{line}</Button>
            </Flex>) : t('暂无可提取的正文')}
          </Flex>}
        </>}
        {doc.fixed_source?.shooting_plan_id && <strong>{scope.title} · {t('仅保存到当前画布')}</strong>}
        {technique && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          <div>{t('交付拍法')} · {technique}</div>
          <div>{t('当前拍法')} · {initial || t('无')}</div>
          {shot?.design_exceptions?.[role] && <div>{t('局部例外优先生效')} · {shot.design_exceptions[role]}</div>}
          {!disabled && !preview && technique !== initial && <Button disabled={text !== initial}
            onClick={() => { setDraft(technique); setPreview(true) }}>{t('取回交付拍法')}</Button>}
        </div>}
        {references.filter(({ card }) => pinned.has(card.id)).map(({ card, segment }) =>
          <div key={JSON.stringify([card.id, segment.id])} style={{ overflowWrap: 'anywhere' }}>
            {name(card.id)} · {t('动态输入')} · {t('局部例外')} · {pinned.get(card.id)}
          </div>)}
        <Input.TextArea aria-label={t('设计要求')} rows={3} value={text} readOnly={disabled || preview}
          placeholder={t('清空后采用可解除此项要求')} onChange={e => setDraft(e.target.value)} />
        {!disabled && (preview ? <>
          <div>{t(affected.size ? '仅动态引用随共同要求更新，暂缓核对仍跟随更新' :
            changedShots.length ? '创作依据变化，不修改生成输入' : '有效设计未变化')}</div>
          {!!affected.size && <section aria-label={t('实际生成输入变化')} style={{ overflowWrap: 'anywhere' }}>
            <strong>{t('实际生成输入变化')}</strong>
            {[...affected].map(id => <div key={id}>{[...locations(id), name(id)].join(' · ')}{results(id)}</div>)}
          </section>}
          {basis.map(card => <div key={card.id}>{t('创作依据')} · {name(card.id)}</div>)}
          {dynamic.map(({ card, segment, index }) => <Flex vertical key={JSON.stringify([card.id, segment.id])} style={{ overflowWrap: 'anywhere' }}>
            <strong>{name(card.id)} · {index} · {t('动态输入')}</strong>
            <span>{initial || t('来源缺失')} → {decisions.get(segment) === '保留原文' ? initial :
              decisions.get(segment) === '解除引用' ? t('解除引用') : text.trim() || t('来源缺失')}</span>
            <Flex wrap gap="small">
              {(['更新', '保留原文', '解除引用', '暂缓核对'] as const).map(action =>
                <Button key={action} aria-pressed={decisions.get(segment) === action}
                  variant={decisions.get(segment) === action ? 'secondary' : 'quiet'}
                  disabled={action === '保留原文' && !initial}
                  onClick={() => choose(new Map(choices).set(segment, action))}>{t(action)}</Button>)}
            </Flex>
          </Flex>)}
          <div aria-label={t('影响镜头')}>{changedShots.map(title).join('、') || t('无')}</div>
          <Flex gap="small">
            <Button onClick={reset}>{t('取消预览')}</Button>
            <Button variant="primary" onClick={() => { onChange(dynamic.length ? decide(next, role, initial, decisions) : next); reset() }}>{t('采用设计')}</Button>
          </Flex>
        </> : <Button disabled={text.trim() === initial.trim()} onClick={() => setPreview(true)}>{t('预览影响')}</Button>)}
        {(!preview || !dynamic.length) && (preview ? changedShots : shot ? [shot] : []).map(owner =>
          owner.productions?.map(({ model_card_id: id, position_id }) => snapshot?.current_outputs[id]?.some(row => row.file_id) &&
            <div key={id} style={{ overflowWrap: 'anywhere' }}>
              {[title(owner), positionTitle(t, owner, position_id), name(id)].filter(Boolean).join(' · ')}
              {results(id)}
            </div>))}
        {!preview && dynamic.map(({ card, segment, index }) => {
          const from = segment.parameters?.review_from
          if (typeof from !== 'string' || from === initial) return null
          return <Flex key={JSON.stringify([card.id, segment.id])} gap="small" wrap>
            {t('暂缓核对')} · {name(card.id)} · {index} · {from} → {initial || t('来源缺失')}
            <Button disabled={disabled} onClick={() => onChange(decide(doc, role, initial, new Map([[segment, '更新']])))}>{t('确认更新')}</Button>
          </Flex>
        })}
        <strong>{preview ? t('采用后有效设计') : t('有效设计')}</strong>
        {shots(next).map((shot, i) => <div key={shot.id}>{title(all[i])}<Summary doc={next} shot={shot} /></div>)}
      </Flex>
    </WorkbenchModal>
  )
}
