import { useUiText } from '../../../../uiText'
import { portraitViewNames } from './CandidateViews'

type Changes = {
  unavailable?: boolean
  appearance: string | null
  defaults: string[]
  roles: { id: string; name: string; recast: boolean; current_actor: string | null; description: string | null }[]
}

/** 当前资料另列，不改动任务原件或提示词。 */
export function PortraitChanges({ changes }: { changes?: Changes }) {
  const t = useUiText()
  if (!changes) return null
  if (changes.unavailable) return <p>{t('原补图演员已不可用')}</p>
  if (changes.appearance === null && !changes.defaults.length && !changes.roles.length) return null
  return <section className="my-2 space-y-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
    <strong>{t('提交后变化，补图目标仍为原演员')}</strong>
    {changes.appearance !== null && <p>{t('演员外貌已变化')} · {changes.appearance || t('已清空')}</p>}
    {changes.defaults.map(choice => <p key={choice}>{choice === 'primary' ? t('主图已变化')
      : t(portraitViewNames[choice as keyof typeof portraitViewNames]) + ' · ' + t('视角默认图已变化')}</p>)}
    {changes.roles.map(role => <div key={role.id}>
      {role.recast && <p>{role.name} · {t('当前人选')} · {role.current_actor || t('未选用演员')}</p>}
      {role.description !== null && <p>{role.name} · {t('角色文字已变化')} · {role.description || t('已清空')}</p>}
    </div>)}
  </section>
}
