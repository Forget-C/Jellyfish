import { Checkbox } from 'antd'
import { useState } from 'react'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { StudioFilesService, type CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'

type Source = '全部来源' | '内容卡' | '镜头结果'
type List = { source: Source; canvas: CanvasDocument; ids?: string[]; selected: string[]; reviewed?: boolean }

/** 清单仅在本次展开期间有效，核对时仅重查明确所选。 */
export function AssistantFileList({ fileList, canvas, results, read, onPrepare }: {
  fileList: React.Ref<HTMLElement>
  canvas: CanvasDocument; results: Set<string>; read: Set<string>; onPrepare: () => void
}) {
  const t = useUiText()
  const [state, setState] = useState<List>()
  const list = state?.canvas === canvas ? state : undefined
  const contents = new Set(canvas.cards?.flatMap(card =>
    read.has(card.id) && 'file_id' in card && card.file_id ? [card.file_id] : []))
  const sources = { 全部来源: new Set([...results, ...contents]), 内容卡: contents, 镜头结果: results }
  const load = async (source: Source, selection?: string[]) => {
    onPrepare()
    const targets = selection ?? sources[source]
    const pending: List = { source, canvas, selected: [] }
    setState(pending)
    const checked = await Promise.all(Array.from(targets, async fileId => {
      try {
        const { data } = await StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
        return data?.id === fileId && !data.deleted ? fileId : null
      } catch {
        return null
      }
    }))
    const ids = checked.filter((id): id is string => id !== null)
    setState(current => current === pending ? { ...pending, ids, reviewed: !!selection } : current)
  }
  if (!list) return <Button size="small" onClick={() => load('全部来源')}>{t('准备文件清单')}</Button>
  return <section ref={fileList} tabIndex={-1} aria-label={t('核对原件')}>
    <strong>{t('核对原件')}</strong>
    <div>{(Object.keys(sources) as Source[]).map(source =>
      <Button key={source} size="small" variant="quiet" aria-pressed={list.source === source}
        onClick={() => load(source)}>{t(source)}</Button>)}</div>
    {!list.ids ? t('正在读取文件…') : !list.ids.length ? <div role="alert">{t('无法读取文件详情')}</div> :
      list.ids.map(id => <div key={id}>
        {list.reviewed ? <a target="_blank" rel="noopener noreferrer" href={'/files?file=' + encodeURIComponent(id)}>
          {t('前往文件管理')} · {id}
        </a> : <Checkbox checked={list.selected.includes(id)} onChange={event => setState({ ...list,
          selected: event.target.checked ? [...list.selected, id] : list.selected.filter(item => item !== id),
        })}>{id}</Checkbox>}
      </div>)}
    {list.reviewed && !!list.ids?.length && <a target="_blank" rel="noopener noreferrer"
      href={'/files?' + new URLSearchParams(list.ids.map(id => ['review', id]))}>
      {t('前往文件管理核对清单')}
    </a>}
    {!list.reviewed && <Button size="small" disabled={!list.selected.length}
      onClick={() => load(list.source, list.selected)}>{t('核对所选文件')}</Button>}
    <Button size="small" variant="quiet" onClick={() => setState(undefined)}>{t('取消清单')}</Button>
  </section>
}
