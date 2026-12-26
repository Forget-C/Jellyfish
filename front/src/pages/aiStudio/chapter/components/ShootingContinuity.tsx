import type { PlanRead, ScriptConversion } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 只沿采用稿中的明确引用核对。拍摄顺序只筛选受影响位置，来源可以在范围外。 */
export function ShootingContinuity({ script, proof, order, waits, positions }: {
  script: PlanRead['structured_script']
  proof: ScriptConversion
  order: string[]
  waits?: Set<string>
  positions: Map<string, string>
}) {
  const t = useUiText()
  const items = new Map(script.scenes.flatMap(scene => scene.items.map(item => [item.id, { scene, item }] as const)))
  const included = (id: string) => order.includes(items.get(id)?.scene.id ?? '')
  const edges = proof.continuity?.filter(edge => included(edge.target)) ?? []
  const describe = (id: string) => {
    const entry = items.get(id)
    if (!entry) return t('来源已移出')
    const { scene, item } = entry
    return [positions.get(id), scene.story_time, scene.narrative_form, item.text].filter(Boolean).join(' · ')
  }
  const roles = new Map([['owns', t('物主')], ['keeps', t('受托者')], ['uses', t('使用者')]])
  const names = new Map(script.scenes.flatMap(scene =>
    scene.participants?.map(p => [p.identity_id, p.name] as const) ?? []))
  const relations = proof.relations?.filter(({ fact, targets }) => roles.has(fact.code) && targets.some(included)) ?? []
  if (!edges.length && !relations.length) return null
  return <details>
    <summary style={{ lineHeight: '40px', cursor: 'pointer' }}>{t('场记核对')}</summary>
    <section aria-label={t('剧本承接')}>
      <strong>{t('剧本承接')} · {edges.length + relations.length}</strong>
      <p>{t('按剧本引用查阅，不需要等待实拍。')}</p>
      {edges.map(({ kind, subject, source, target }, index) => <p key={index}>
        <strong>{t(kind)} · {subject}</strong>
        {(!items.has(source) || waits?.has(source) || waits?.has(target)) && <> · {t('待核对')}</>}
        <br />{describe(source)} → {describe(target)}
        {kind === '持有' && <><br />{t('仅凭持有，物主未知、受托者未知、使用者未知。')}</>}
      </p>)}
      {relations.map(({ fact, targets }, index) => <p key={index}>
        <strong>{roles.get(fact.code)}</strong> · {names.get(fact.source) ?? t('未知')} · {names.get(fact.target) ?? t('未知')}
        <br />{targets.filter(included).map(describe).join(' / ')}
      </p>)}
    </section>
  </details>
}
