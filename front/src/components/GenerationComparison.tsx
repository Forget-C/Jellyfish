import { Input } from 'antd'
import { useUiText } from '../uiText'
import { TextComparison } from './TextComparison'

type Props = {
  targetId: string
  subject: string
  basis: string | null
  current: string
  result: string
  restriction?: string
}

/** A late result stays collapsed until requested. Only null means the basis is unavailable. */
export function GenerationComparison({ targetId, subject, basis, current, result, restriction }: Props) {
  const t = useUiText()
  const title = t('生成核对')
  return <details key={targetId}>
    <summary>{t('查看生成核对')} · {subject}</summary>
    <section aria-label={subject + ' · ' + title}>
      {restriction && <p role="status">{restriction}</p>}
      {basis === null
        ? <p>{t('缺少生成时依据，仅可比较当前手改与新结果，无法据此确认结果有效。')}</p>
        : <div className="text-comparison">
          <label>{t('生成时依据')}<Input.TextArea readOnly value={basis} /></label>
        </div>}
      <TextComparison title={title} beforeLabel={t('当前手改')} afterLabel={t('新结果')}
        state={{ before: current, after: result }} />
    </section>
  </details>
}
