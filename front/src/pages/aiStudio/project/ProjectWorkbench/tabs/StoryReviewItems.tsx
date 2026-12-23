import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { Button, Space } from 'antd'
import { useUiText } from '../../../../../uiText'

/** Selection stays with the batch owner across detail and step views. */
export function StoryReviewItems<T>({ items, title, children, summary }: {
  items: T[]; title: (item: T) => string; children: (item: T) => ReactNode; summary: string
}) {
  const t = useUiText()
  const [expanded, expand] = useState(false)
  const [index, step] = useState<number>()
  const heading = useRef<HTMLHeadingElement>(null)
  const entry = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  useLayoutEffect(() => {
    if (index !== undefined) heading.current?.focus()
    else if (returning.current) entry.current?.focus()
  }, [index])
  if (items.length <= 1) return <>{items.map(children)}</>
  if (index !== undefined) return <>
    <h3 tabIndex={-1} ref={heading}>{index + 1} / {items.length} · {title(items[index])}</h3>
    {children(items[index])}
    <Space wrap>
      <Button disabled={!index} onClick={() => step(index - 1)}>{t('上一项')}</Button>
      <Button disabled={index + 1 === items.length} onClick={() => step(index + 1)}>{t('下一项')}</Button>
      <Button onClick={() => { returning.current = true; step(undefined) }}>{t('返回总览')}</Button>
    </Space>
  </>
  return <>
    <strong style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
      {summary}
    </strong>
    <Space wrap>
      <Button aria-expanded={expanded} onClick={() => expand(!expanded)}>{t(expanded ? '收起明细' : '查看明细')}</Button>
      <Button ref={entry} onClick={() => step(0)}>{t('逐项核对')}</Button>
    </Space>
    {expanded && items.map(children)}
  </>
}
