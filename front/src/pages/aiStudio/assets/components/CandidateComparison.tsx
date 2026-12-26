import { useState } from 'react'
import { Button, Image } from 'antd'
import type { CandidateRound, TaskResultRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { CandidateDestinations } from '../../components/CandidateDestinations'
import { viewNames } from './CandidateViews'

export type Comparison = Partial<Record<'left' | 'right', string>>

/** 暂存、任务回跳都只恢复当前范围的同类任务。 */
export function matchesCandidateScope(item: TaskResultRead, projectId?: string, portraitActorId?: string) {
  const basis = item.metadata?.appearance_candidate
  return basis?.portrait_actor_id === portraitActorId && basis?.project_id === (projectId ?? null) && typeof basis.appearance === 'string'
}

/** 与下方照片键一起维护本机暂存格式，恢复后仍须核对完整键。 */
export function taskFromPhotoKey(key: string) {
  return key.split(':')[0]
}

/** 视角、批次序号仅用于显示。相同原件也按实际任务和输出位置区分。 */
export function candidatePhoto(item: TaskResultRead | undefined, rounds: CandidateRound[]) {
  const output = item?.outputs?.[0]
  if (!item || !output || output.deleted) return
  const index = rounds.findIndex(round => round.task_ids.includes(item.task_id))
  const view = item.metadata?.appearance_candidate?.view
  return {
    key: [item.task_id, output.ordinal, output.file_id].join(':'),
    taskId: item.task_id, ordinal: output.ordinal, fileId: output.file_id,
    batch: index < 0 ? undefined : rounds.length - index,
    position: view?.position ?? 1,
    viewAngle: Object.keys(viewNames).includes(view?.angle) ? String(view.angle) : 'UNKNOWN',
    angle: viewNames[view?.angle as keyof typeof viewNames] ?? '角度未定',
  }
}

export type Photo = NonNullable<ReturnType<typeof candidatePhoto>>

export function CandidateCaption({ photo }: { photo: Photo }) {
  const t = useUiText()
  return <span>{photo.batch && t('第 {{number}} 批', { number: photo.batch }) + ' · '}#{photo.position} · {t(photo.angle)}</span>
}

export function CandidateComparison({ photos, pair, onChange, selected, onSelect, onReference, onEdit }: {
  photos: Photo[]
  selected: string[]
  onSelect: (key: string) => void
  onEdit?: (photo: Photo) => void
  onReference?: (fileId: string) => void
  pair: Comparison
  onChange: (value: Comparison) => void
}) {
  const t = useUiText()
  const [preview, setPreview] = useState('')
  if (!pair.left && !pair.right) return null
  return <section className="space-y-2" aria-label={t('双图比较')}>
    <strong>{t('双图比较')}</strong>
    <div className="grid grid-cols-2 gap-2">
      {(['left', 'right'] as const).map(side => {
        const photo = photos.find(row => row.key === pair[side])
        const label = side === 'left' ? t('左侧') : t('右侧')
        return <div key={side} role="group" aria-label={label} className="min-w-0 rounded-lg border border-solid border-slate-200 p-2">
          <strong>{label}</strong>
          {photo ? <div className="grid grid-cols-1 gap-2" key={photo.key}>
            <Image width="100%" height="min(30vh, 240px)" className="object-contain"
              src={buildFileDownloadUrl(photo.fileId)} alt={t('对比照片')}
              preview={{ open: preview === side, onOpenChange: open => setPreview(open ? side : '') }} />
            <CandidateCaption photo={photo} />
            <Button aria-label={t('放大')} onClick={() => setPreview(side)}>{t('放大')}</Button>
            <Button className="!px-1" disabled={!onReference} onClick={() => onReference?.(photo.fileId)}>{t('用作参考')}</Button>
            <Button className="!px-1" disabled={!onEdit} onClick={() => onEdit?.(photo)}>{t('局部修改')}</Button>
            <CandidateDestinations fileId={photo.fileId}>
              {adopted => <Button className="!px-1" type={selected.includes(photo.key) ? 'primary' : 'default'} aria-pressed={selected.includes(photo.key)}
                onClick={() => onSelect(photo.key)}>{selected.includes(photo.key) ? t('取消选用') : adopted ? t('另行采用') : t('选用此图')}</Button>}
            </CandidateDestinations>
            <Button type="text" onClick={() => onChange({ ...pair, [side]: undefined })}>{t('移出对比')}</Button>
          </div> : <p>{t('从任一批次放入候选')}</p>}
        </div>
      })}
    </div>
  </section>
}
