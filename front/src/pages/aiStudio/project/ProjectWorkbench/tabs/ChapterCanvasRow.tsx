import { ClockCircleOutlined } from '@ant-design/icons'
import { Tooltip } from 'antd'
import type { ReactNode, Ref } from 'react'
import { Link } from 'react-router-dom'
import { CanvasCover } from '../../../generationCanvas/CanvasCover'

type Props = {
  name: string
  detail: ReactNode
  actions?: ReactNode
} & (
  | { to: string; origin: { canvasListSearch: string; dashboard: boolean; scriptReturn?: unknown }; cover?: string | null; linkRef?: Ref<HTMLAnchorElement> }
  | { id: string; label?: string; onClick: () => void }
)

export function ChapterCanvasRow(props: Props) {
  const { name, detail, actions } = props
  const content = <>
    <span className="chapter-canvas-thumbnail" aria-hidden="true">
      {'to' in props ? <CanvasCover key={props.cover} fileId={props.cover} /> : <ClockCircleOutlined />}
    </span>
    <span className="chapter-canvas-info">
      <strong>{name}</strong>
      <small>{detail}</small>
    </span>
  </>
  return <div className="chapter-canvas-row">
    <Tooltip title={name} trigger={['hover', 'focus']}>
      {'to' in props
        ? <Link className="chapter-canvas-open" aria-label={name} ref={props.linkRef} to={props.to} state={props.origin}>{content}</Link>
        : <button className="chapter-canvas-open" type="button" id={props.id} aria-label={props.label} onClick={props.onClick}>{content}</button>}
    </Tooltip>
    {actions}
  </div>
}
