import { Button, Modal, Space } from 'antd'
import { useState } from 'react'
import type { ScriptDraft } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { withPieces } from './scriptCuts'

type Scene = ScriptDraft['scenes'][number]

/** 按实际项编号找下游，不能按场次顺序或相同文字推断承接。 */
export function ScriptRemoval({ draft, scene, disabled, edit }: {
  draft: ScriptDraft; scene: Scene; disabled: boolean; edit: (patch: Partial<ScriptDraft>) => void
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const button = <Button disabled={disabled} danger onClick={() => setOpen(true)}>{t('删除本场')}</Button>
  if (!open) return button
  const proof = withPieces(draft).conversion
  const scenes = draft.scenes.filter(row => row.id !== scene.id)
  const targets = new Set([scene.id, ...scene.items.flatMap(item => [item.id, ...item.joined?.map(row => row.id) ?? []])])
  const affected = proof?.links.filter(link => targets.has(link.target)) ?? []
  const remove = (intentional: boolean) => edit({ scenes, removals: [...draft.removals ?? [], { scene, intentional }] })
  return <>{button}
    <Modal open title={t('核对删场影响')} onCancel={() => setOpen(false)}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      footer={<Space wrap>
        <Button onClick={() => setOpen(false)}>{t('取消删场')}</Button>
        <Button disabled={disabled} danger onClick={() => remove(false)}>{t('移出本场')}</Button>
        <Button disabled={disabled} danger onClick={() => remove(true)}>{t('移出并记录主动删减')}</Button>
      </Space>}>
      <p>{t('仅移出当前剧本，保留原文和历史。不会自动改动其他场或补戏。')}</p>
      <strong>{t('第 {{count}} 场', { count: draft.scenes.indexOf(scene) + 1 })} · {scene.heading}</strong>
      <p>{scene.participants?.map(row => row.name).join(' / ')}</p>
      <p>{[draft.requirements, scene.requirements, scene.notes].filter(Boolean).join(' · ')}</p>
      {scene.items.map(item => <div key={item.id}>
        <p>{item.text}</p>
        <p>{[item.attributes?.requirement, ...item.joined?.map(header => header.requirements) ?? []].filter(Boolean).join(' · ')}</p>
      </div>)}
      {affected.map((link, i) =>
        <p key={i}>{t('原文')} [{link.start},{link.end}) · {link.excerpt}</p>)}
      {draft.scenes.map((other, n) => other !== scene && other.items.map(item => {
        const event = affected.find(link => link.field === 'event' && proof?.links.some(row =>
          row.target === item.id && row.field === 'event' && row.start === link.start && row.end === link.end
          && row.excerpt === item.attributes?.event))
        const facts = proof?.events?.filter(row => row.targets.includes(item.id) && row.targets.some(id => targets.has(id)))
        const shared = [event?.excerpt, ...facts?.map(row => row.fact.excerpt) ?? []].filter(Boolean)
        return shared.length > 0 && <p key={item.id}>{t('第 {{count}} 场', { count: n + 1 })} · {t('仍有表达')} · {shared.join(' / ')}</p>
      }))}
      {proof?.continuity?.filter(edge => targets.has(edge.target)).map((edge, i) =>
        <p key={i}>{t(edge.kind)} · {edge.subject} · {edge.excerpt}</p>)}
      {draft.scenes.map((other, n) => other !== scene && proof?.continuity?.filter(edge =>
        targets.has(edge.source) && other.items.some(item => item.id === edge.target)).map((edge, i) =>
        <p key={n + '-' + i}>{t('第 {{count}} 场', { count: n + 1 })} · {t(edge.kind)} · {edge.subject} · {edge.excerpt}</p>))}
    </Modal>
  </>
}
