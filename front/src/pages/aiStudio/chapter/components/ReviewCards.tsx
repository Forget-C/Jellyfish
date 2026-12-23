import { Button, Space } from 'antd'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useUiText } from '../../../../uiText'

/** 切换视图只改变明细的展示。选择与提交仍由整批共用的父组件管理。 */
export function ReviewCards({ cards }: {
  cards: { key: string; title: string; summary: ReactNode; detail: ReactNode }[]
}) {
  const t = useUiText()
  const [current, setCurrent] = useState<number>()
  const entry = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const returning = useRef(false)
  const active = current === undefined ? undefined : cards[current]
  const activeKey = active?.key
  useLayoutEffect(() => {
    if (activeKey) heading.current?.focus()
    else if (returning.current) {
      entry.current?.focus()
      returning.current = false
    }
  }, [current, activeKey])
  if (active && current !== undefined) return <article>
    <h4 tabIndex={-1} ref={heading}>{active.title} · {current + 1} / {cards.length}</h4>
    <Space wrap>
      <Button disabled={!current} onClick={() => setCurrent(current - 1)}>{t('上一项')}</Button>
      <Button disabled={current === cards.length - 1} onClick={() => setCurrent(current + 1)}>{t('下一项')}</Button>
      <Button onClick={() => { returning.current = true; setCurrent(undefined) }}>{t('返回总览')}</Button>
    </Space>
    <div>{active.summary}</div>
    {active.detail}
  </article>
  return <>
    {cards.length > 1 && <Button ref={entry} onClick={() => setCurrent(0)}>{t('逐项核对')}</Button>}
    {cards.map(card => <article key={card.key}>
      <div style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
        {card.summary}
      </div>
      {cards.length > 1
        ? <details><summary>{t('查看明细')}</summary>{card.detail}</details>
        : card.detail}
    </article>)}
  </>
}
