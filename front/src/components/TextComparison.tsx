import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { textChanges } from "./textChanges"
import { Button, Input } from 'antd'
import { useUiText } from '../uiText'
import './TextComparison.css'

type Props = {
  selectedRanges?: { start: number; end: number }[]
  compact?: boolean
  navigate?: boolean
  title: string
  subject?: string
  beforeLabel: string
  afterLabel: string
  state: 'loading' | 'error' | 'empty'
    | { before: string; after: string }
}

/** Read-only comparison. Empty strings represent actual insertions or deletions. */
export function TextComparison({ selectedRanges, navigate, compact, title, subject, beforeLabel, afterLabel, state }: Props) {
  const t = useUiText()
  return <section aria-label={[subject, title].filter(Boolean).join(" · ")}>
    {!compact && <h3>{title}</h3>}
    {subject && <p style={{ overflowWrap: "anywhere" }}>{subject}</p>}
    {typeof state === 'string'
      ? <p role={state === 'error' ? 'alert' : 'status'}>{t({
        loading: '加载中', error: '加载失败', empty: '无可比较内容',
      }[state])}</p>
      : compact ? <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        <p>{beforeLabel} · {state.before || t("空值")}</p>
        <p>{afterLabel} · {state.after || t("清空")}</p>
      </div> : navigate && state.before !== state.after
        ? <Reading selectedRanges={selectedRanges} key={JSON.stringify(state)} {...state} beforeLabel={beforeLabel} afterLabel={afterLabel} /> : <>
        {state.before === state.after && <p role="status">{t('两侧内容相同')}</p>}
        <div className="text-comparison">
          <label>{beforeLabel}<Input.TextArea readOnly value={state.before} /></label>
          <label>{afterLabel}<Input.TextArea readOnly value={state.after} /></label>
        </div>
      </>}
  </section>
}

function Reading({ selectedRanges, before, after, beforeLabel, afterLabel }: {
  selectedRanges?: Props['selectedRanges']
  before: string; after: string; beforeLabel: string; afterLabel: string
}) {
  const t = useUiText()
  const runs = useMemo(() => textChanges(before, after, selectedRanges), [before, after, selectedRanges])
  const changes = runs?.flatMap(run => typeof run === 'string' ? [] : [run]) ?? []
  const [index, setIndex] = useState(0)
  const current = changes[index]
  const panes = useRef<HTMLDivElement>(null)
  function locate(target: number) {
    setIndex(target)
    panes.current?.querySelectorAll('.reading-pane').forEach(pane => {
      const mark = pane.querySelectorAll('mark')[target]
      pane.scrollTop += mark.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientHeight / 3
    })
  }
  useLayoutEffect(() => { if (runs) locate(0) }, [runs])
  return <>
    {current ? <div className="reading-controls">
      <Button onClick={() => locate((index + changes.length - 1) % changes.length)}>{t('上一处')}</Button>
      <Button onClick={() => locate((index + 1) % changes.length)}>{t('下一处')}</Button>
      <span role="status">{index + 1} / {changes.length} · {t(!current.before ? '新增文字' : !current.after ? '删去文字' : '替换文字')}
        {' · '}{beforeLabel} {t('段落')} {current.left} → {afterLabel} {t('段落')} {current.right}
        {selectedRanges && <> · {t(current.outside ? '越界：修改了未选中的内容' : '选中范围内')}</>}</span>
    </div> : <p role="status">{t(selectedRanges ? '无法可靠定位变化，请对照两侧全文' : '变化较多，请对照两侧全文')}</p>}
    <div className="text-comparison" ref={panes}>
      {(['before', 'after'] as const).map(side => {
        const label = side === 'before' ? beforeLabel : afterLabel
        return <div key={side}>{label}
          <div className="reading-pane" role="textbox" aria-readonly="true" aria-multiline="true"
            aria-label={label} tabIndex={0}>
            {runs ? runs.map((run, i) => typeof run === 'string' ? run :
              <mark key={i} aria-current={run === current} data-side={side}>{run[side]}</mark>)
              : side === 'before' ? before : after}
          </div>
        </div>
      })}
    </div>
  </>
}
