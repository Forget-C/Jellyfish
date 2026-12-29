import { frameOriginals } from './frameOriginals'
import { useState } from 'react'
import { Checkbox, Flex, Input } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { ApiError, StudioGenerationCanvasesService as Canvases, StudioFilesService as Files, type CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { arrangedPositions, officialPositions, positionLabels, positionText } from './ShotPositions'
import { presentationShots, shotScenes } from './shotPresentation'

function originals(canvas: CanvasDocument, t: ReturnType<typeof useUiText>) {
  return presentationShots(canvas).flatMap((shot, index) => {
    const scenes = shotScenes(canvas, shot, t)
    const number = String(index + 1).padStart(3, '0')
    const official = officialPositions(shot)
    const other = arrangedPositions(shot).filter(item => !official.some(row => row.position_id === item.position_id))
    return [...official, ...other].map((item, i) => {
      const formal = i < official.length
      const fileId = item.selection?.file_id
      const purpose = t(positionLabels[item.purpose])
      const key = JSON.stringify([shot.id, item.position_id, fileId])
      const label = [...scenes.map(scene => scene.title), number, shot.name || shot.id, t(formal ? '正式' : '备选'), positionText(t, item)].join(' · ')
      const stem = [number, purpose, String(i + 1).padStart(3, '0'), formal ? 'main' : 'alt', fileId?.slice(0, 8)].join('-')
      return { key, number, scenes, shot, item, purpose, label, stem, formal, fileId }
    })
  })
}

type ShotEntry = ReturnType<typeof originals>[number]
type FrameEntry = ReturnType<typeof frameOriginals>[number] & {
  formal: false
  scenes: never[]
  shot?: undefined
  item?: undefined
}
type Entry = ShotEntry | FrameEntry
type Reviewed = Entry & { sourceName?: string; filename?: string; seconds?: number; note?: string; received?: boolean; failure?: string }

// 只读已领取的原件，不把预计使用时长或生成参数当成实长。
function measuredSeconds(url: string): Promise<number | undefined> {
  return new Promise(resolve => {
    const video = document.createElement('video')
    const finish = () => {
      clearTimeout(timer)
      resolve(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined)
      video.removeAttribute('src')
      video.load()
    }
    const timer = window.setTimeout(finish, 4000)
    video.preload = 'metadata'
    video.onloadedmetadata = finish
    video.onerror = finish
    video.src = url
  })
}

function downloadSheet(rows: Reviewed[], t: ReturnType<typeof useUiText>) {
  const header = ['镜号', '类别', '用途及顺序', '文件名', '预计使用秒数', '原件实长（秒）', '对白与声音', '交接', '后期备注', '状态', '场次']
  const records = rows.map(({ number, scenes, shot, item, formal, label, filename, seconds, note, received, failure }) => {
    const sound = shot?.sound?.document
      ? shot.sound.document.segments?.map(part => part.kind === 'text' ? part.text : '').join('')
      : shot?.sound?.text
    return [number, t(item ? formal ? '正式' : '备选' : '独立取帧'), item ? positionText(t, item) : label, filename, item?.use_seconds,
      filename ? seconds : undefined, sound, item?.handoff, note, received ? t('已领取') : failure ?? (filename ? t('未领取') : t('缺项')), scenes.map(scene => scene.title).join(' · ')]
  })
  const cell = (value: unknown) => {
    const text = String(value ?? '')
    const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text
    return '"' + safe.replace(/"/g, '""') + '"'
  }
  const csv = [header.map(title => t(title)), ...records].map(row => row.map(cell).join(',')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  link.download = t('制作说明') + '.csv'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

/** 核对只查元数据。领取单件时由画布导出再次校验范围、文件身份和原件字节。 */
export function ShotOriginals({ canvas, projectId }: { canvas: CanvasDocument; projectId: string }) {
  const t = useUiText()
  const shots = originals(canvas, t)
  const frames: FrameEntry[] = frameOriginals(canvas, t).map(frame => ({ ...frame, formal: false, scenes: [] }))
  const rows: Entry[] = [...shots, ...frames]
  const [selected, setSelected] = useState(() => new Set(rows.filter(row => row.formal).map(row => row.key)))
  const [review, setReview] = useState<Reviewed[]>()
  const [busy, setBusy] = useState<string>()
  const [sheet, setSheet] = useState(false)
  const chosen = rows.filter(row => selected.has(row.key))
  const group = (label: string, items: Entry[]) => {
    const count = items.filter(row => selected.has(row.key)).length
    return <Checkbox checked={count === items.length} indeterminate={!!count && count < items.length} disabled={!!busy}
      onChange={event => {
        const next = new Set(selected)
        for (const row of items) {
          if (event.target.checked) next.add(row.key)
          else next.delete(row.key)
        }
        setSelected(next)
      }}>{label}</Checkbox>
  }
  const inspect = async (fileId: string) => {
    const unavailable = t('原件不可用或下载已失效，请返回选择并重新核对。')
    try {
      const { data } = await Files.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
      if (!data || data.deleted || data.deletion_status) return { failure: unavailable }
      return { sourceName: data.name, failure: undefined }
    } catch (error) {
      const status = error instanceof ApiError ? error.status : undefined
      if (status === 403) return { failure: t('无权下载，请恢复权限后返回选择并重新核对。') }
      return { failure: status === 404 || status === 409 ? unavailable : t('暂时无法核对原件，请重试。') }
    }
  }
  const prepare = async () => {
    setBusy('review')
    const results = new Map<string, Awaited<ReturnType<typeof inspect>>>()
    for (const fileId of new Set(chosen.map(row => row.fileId))) {
      if (fileId) results.set(fileId, await inspect(fileId))
    }
    setReview(chosen.map(row => {
      const result = row.fileId ? results.get(row.fileId) : undefined
      return { ...row, ...result, filename: result && !result.failure ? row.stem : undefined }
    }))
    setBusy(undefined)
  }
  const retry = async (fileId?: string) => {
    if (!fileId) return
    setBusy('review')
    const result = await inspect(fileId)
    setReview(list => list?.map(row => row.fileId !== fileId || row.received ? row
      : { ...row, ...result, filename: result.failure ? undefined : row.stem }))
    setBusy(undefined)
  }
  const download = async ({ fileId, filename, key, stem }: Reviewed) => {
    if (!fileId || !filename) return
    setBusy(key)
    try {
      const scope = { canvasId: canvas.id, projectId }
      const { data } = await Canvases.canvasFilesExport({ ...scope, requestBody: { file_ids: [fileId] } })
      const downloadId = data?.download_path.split('?')[0].split('/').pop()
      if (!downloadId) throw new Error('Missing download')
      const blob = await Canvases.canvasFilesDownload({ ...scope, downloadId })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      const suffix: Record<string, string> = {
        'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/x-matroska': '.mkv',
        'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif',
      }
      const actual = stem + (suffix[blob.type.split(';')[0]] ?? '')
      const seconds = blob.type.startsWith('video/') ? await measuredSeconds(link.href) : undefined
      setReview(list => list?.map(row => row.key === key ? { ...row, filename: actual, received: true, seconds, failure: undefined } : row))
      link.download = actual
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    } catch (error) {
      const status = error instanceof ApiError ? error.status : undefined
      const unavailable = status === 403 || status === 404 || status === 409
      const failure = status === 403 ? t('无权下载，请恢复权限后返回选择并重新核对。')
        : unavailable ? t('原件不可用或下载已失效，请返回选择并重新核对。') : t('下载中断，请重试下载原件。')
      setReview(list => list?.map(row => {
        if (row.key !== key && (!unavailable || row.fileId !== fileId || row.received)) return row
        return { ...row, filename: unavailable && !row.received ? undefined : row.filename, failure }
      }))
    } finally { setBusy(undefined) }
  }
  const formal = shots.filter(row => row.formal)
  const scenes = new Map(formal.flatMap(row => row.scenes.map(scene => [scene.scene_id, scene.title] as const)))
  return <Flex vertical gap="small" role="region" aria-label={t('原件交接')} style={{ overflowY: 'auto', overflowWrap: 'anywhere' }}>
    {review ? <section aria-label={t('核对原件')}>
      <Button disabled={!!busy} onClick={() => setReview(undefined)}>{t('返回选择')}</Button>
      <Button disabled={!!busy} aria-pressed={sheet} onClick={() => setSheet(!sheet)}>{t('附制作说明')}</Button>
      {sheet && <>
        <p>{t('下载原件后可核对实长，未知留空。后期备注仅用于本次清单，返回选择后清空。')}</p>
        <Button disabled={!!busy} onClick={() => downloadSheet(review, t)}>{t('下载制作说明 CSV')}</Button>
      </>}
      <p>{t('扩展名按下载时的原件格式确定。')}</p>
      {review.map(row => <article key={row.key}>
        <div>{row.label}</div>
        {sheet && <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} aria-label={t('后期备注')} placeholder={t('后期备注')} value={row.note ?? ''}
          onChange={event => {
            const note = event.target.value
            setReview(list => list?.map(entry => entry.key === row.key ? { ...entry, note } : entry))
          }} />}
        {row.sourceName && <div>{row.sourceName}
          {review.some(other => other.fileId !== row.fileId && other.sourceName === row.sourceName) && <strong> {t('重名')}</strong>}
        </div>}
        {row.fileId && review.filter(other => other.fileId === row.fileId).length > 1 && <strong>{t('重复使用')}</strong>}
        {row.received && <strong>{t('已领取')}</strong>}
        {row.failure && <div role="alert">{row.failure}</div>}
        {row.filename ? <Flex wrap align="center" gap="small">{row.filename}
          <Button size="small" disabled={!!busy} loading={busy === row.key} onClick={() => download(row)}>{t('下载原件')}</Button>
        </Flex> : row.fileId ? <Button size="small" disabled={!!busy} onClick={() => retry(row.fileId)}>{t('重试')}</Button>
          : <strong>{t('缺项')}</strong>}
      </article>)}
    </section> : <>
      <Button disabled={!chosen.length} loading={!!busy} onClick={prepare}>{t('核对原件')}</Button>
      {!!formal.length && group(t('全部正式原件'), formal)}
      {[...scenes].map(([id, title]) => {
        const items = formal.filter(row => row.scenes.some(item => item.scene_id === id))
        return <div key={id}>{group(title, items)}</div>
      })}
      <Flex wrap gap="small">{[...new Set(formal.map(row => row.purpose))].map(purpose =>
        <div key={purpose}>{group(purpose, formal.filter(row => row.purpose === purpose))}</div>)}</Flex>
      {[...new Set(shots.map(row => row.shot))].map(shot => <article key={shot.id}>
        {group(shot.name || shot.id, formal.filter(row => row.shot === shot))}
        {rows.filter(row => row.shot === shot).map(row => <div key={row.key}>
          {group(row.label, [row])} · {row.fileId?.slice(0, 8) || t('缺项')}
        </div>)}
      </article>)}
      {frames.map(row => <div key={row.key}>{group(row.label, [row])}</div>)}
    </>}
  </Flex>
}
