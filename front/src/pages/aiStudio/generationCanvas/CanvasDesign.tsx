import { useState } from 'react'
import { Flex, Input, Select } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import type { CanvasDocument, CanvasStoryboardScene, ShotDesignCard } from '../../../services/generated'
import { useUiText } from '../../../uiText'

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
function effective(doc: CanvasDocument, shot: ShotDesignCard, role: string, t: ReturnType<typeof useUiText>) {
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

export function CanvasDesign({ doc, disabled, onChange }: {
  doc: CanvasDocument; disabled: boolean; onChange: (doc: CanvasDocument) => void
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [key, select] = useState('canvas')
  const [role, setRole] = useState('cinematography')
  const [draft, setDraft] = useState<string>()
  const [preview, setPreview] = useState(false)
  const reset = () => { setDraft(undefined); setPreview(false) }
  const close = () => { reset(); setOpen(false) }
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
  const next = preview ? apply(doc, scope, role, text.trim()) : doc
  const changed = preview ? shots(next).flatMap((shot, i) =>
    JSON.stringify(effective(doc, all[i], role, t)) !== JSON.stringify(effective(next, shot, role, t)) ? [title(all[i])] : []) : []
  return <>
    <Button variant="quiet" data-menu-close onClick={() => setOpen(true)}>{t('专业设计')}</Button>
    <WorkbenchModal open={open} title={t('专业设计')} onCancel={close} footer={<Button onClick={close}>{t('完成')}</Button>}>
      <Flex vertical gap="small">
        <Flex gap="small" wrap>
          {scopes.map(s => <Button key={s.key} aria-pressed={s === scope} variant={s === scope ? 'secondary' : 'quiet'}
            onClick={() => { reset(); select(s.key) }}>{s.title}</Button>)}
        </Flex>
        <Select aria-label={t('专业')} value={role} options={Object.entries(departments).map(([value, label]) => ({ value, label: t(label) }))}
          onChange={value => { reset(); setRole(value) }} />
        <Input.TextArea aria-label={t('设计要求')} rows={3} value={text} readOnly={disabled || preview}
          placeholder={t('清空后采用可解除此项要求')} onChange={e => setDraft(e.target.value)} />
        {!disabled && (preview ? <>
          <div>{t('创作依据变化，不修改生成输入')}</div>
          <div aria-label={t('影响镜头')}>{changed.join('、') || t('无')}</div>
          <Flex gap="small">
            <Button onClick={reset}>{t('取消预览')}</Button>
            <Button variant="primary" onClick={() => { onChange(next); reset() }}>{t('采用设计')}</Button>
          </Flex>
        </> : <Button disabled={text.trim() === initial.trim()} onClick={() => setPreview(true)}>{t('预览影响')}</Button>)}
        <strong>{preview ? t('采用后有效设计') : t('有效设计')}</strong>
        {shots(next).map((shot, i) => <div key={shot.id}>{title(all[i])}<Summary doc={next} shot={shot} /></div>)}
      </Flex>
    </WorkbenchModal>
  </>
}
