import { Input } from 'antd'
import { useUiText } from '../uiText'
import './TextComparison.css'

type Props = {
  title: string
  subject?: string
  beforeLabel: string
  afterLabel: string
  state: 'loading' | 'error' | 'empty'
    | { before: string; after: string }
}

/** Read-only comparison. Empty strings represent actual insertions or deletions. */
export function TextComparison({ title, subject, beforeLabel, afterLabel, state }: Props) {
  const t = useUiText()
  return <section aria-label={[subject, title].filter(Boolean).join(" · ")}>
    <h3>{title}</h3>
    {subject && <p style={{ overflowWrap: "anywhere" }}>{subject}</p>}
    {typeof state === 'string'
      ? <p role={state === 'error' ? 'alert' : 'status'}>{t({
        loading: '加载中', error: '加载失败', empty: '无可比较内容',
      }[state])}</p>
      : <>
        {state.before === state.after && <p role="status">{t('两侧内容相同')}</p>}
        <div className="text-comparison">
          <label>{beforeLabel}<Input.TextArea readOnly value={state.before} /></label>
          <label>{afterLabel}<Input.TextArea readOnly value={state.after} /></label>
        </div>
      </>}
  </section>
}
