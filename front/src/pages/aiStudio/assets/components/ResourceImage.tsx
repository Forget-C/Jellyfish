import { useUiText } from '../../../../uiText'
import { useRef, useState } from 'react'
import { Button, Image, Space } from 'antd'

/** 图片加载成功后提供键盘放大入口；失败重试不改变对象图片选择。 */
export function ResourceImage({ src, alt, caption }: { caption?: string; src: string; alt: string }) {
  const uiText = useUiText()
  const trigger = useRef<HTMLButtonElement>(null)
  const changePreview = (next: boolean) => { setPreview(next); if (!next) requestAnimationFrame(() => trigger.current?.focus()) }
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState(false)
  return <div data-image-failed={failed} onKeyDownCapture={event => { if (event.key === 'Escape' && preview) { event.stopPropagation(); changePreview(false) } }}>
    {failed ? <Space wrap><span className="resource-load-error">{uiText("图片加载失败")}</span><Button onClick={() => { setAttempt(value => value + 1); setFailed(false) }}>{uiText("重试图片")}</Button></Space>
      : <Image key={attempt} src={attempt ? `${src}${src.includes('?') ? '&' : '?'}retry=${attempt}` : src} alt={alt}
        onLoad={() => setReady(true)} onError={() => { setReady(false); setFailed(true) }}
        preview={ready ? { open: preview, onOpenChange: changePreview,
          actionsRender: caption ? actions => <><span className="actor-zoom-caption">{caption}</span>{actions}</> : undefined } : false} />}
    {!failed && <Button ref={trigger} aria-label={uiText("放大{{alt}}", { alt })} disabled={!ready} onClick={() => setPreview(true)}>{uiText("放大")}</Button>}
  </div>
}
