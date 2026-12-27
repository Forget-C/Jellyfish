import { useState } from 'react'
import type { PlanShot, PositionPromptImage, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

function same(a: PositionPromptImage, b: PositionPromptImage) {
  return a.participant_id === b.participant_id && a.span_id === b.span_id && a.file_id === b.file_id
    && a.object_id === b.object_id && a.source === b.source && a.purpose === b.purpose
}

/** 只选已经确认的本镜原件。勾选次序属于本位置，显示号跟随当前镜头。 */
export function usePromptImages(shot: PlanShot, saved?: PositionPromptImage[], video?: VideoPosition) {
  const t = useUiText()
  const [edit, setEdit] = useState<PositionPromptImage[]>()
  const references = edit ?? saved ?? []
  const choices: { code: string; image: PositionPromptImage }[] = []
  shot.staging?.players?.forEach((player, index) => {
    function add(ref: typeof player.reference, code: string, span_id?: string) {
      if (!ref || typeof ref === 'string') return
      const { file_id, purpose, source, object_id } = ref
      choices.push({ code, image: { participant_id: player.participant_id, span_id, file_id, purpose, source, object_id } })
    }
    add(player.reference, String(index + 1))
    player.spans?.forEach((span, i) => {
      if (!video || (span.start_seconds < video.end_seconds && span.end_seconds > video.start_seconds)) {
        add(span.reference, `${index + 1}.${i + 1}`, span.id)
      }
    })
  })
  const stale = references.filter(ref => !choices.some(c => same(ref, c.image)))
  const options = [...choices, ...stale.map(image => ({ code: '', image }))]
  const picker = options.length > 0 && <fieldset style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <legend>{t('正文素材 · 按勾选顺序引用')}</legend>
    {options.map(({ code, image }) => {
      const order = references.findIndex(ref => same(ref, image))
      return <label key={JSON.stringify(image)} style={{ display: 'block' }}>
        <input type="checkbox" checked={order >= 0} onChange={e => setEdit(e.target.checked
          ? [...references, image] : references.filter((_, i) => i !== order))} />
        {code ? t('图{{number}}', { number: code }) : t('来源已变化，请取消并重选')}
        {' · '}{image.participant_id} · {image.object_id} · {t(image.source === 'scene' ? '本场' : '本镜')}
        {' · '}{image.purpose} · {image.file_id}{order >= 0 && ` · ${t('输入顺序')} ${order + 1}`}
      </label>
    })}
    {video && !video.references?.includes('image') && <div>{t('当前模式无图片输入，仅作正文依据')}</div>}
  </fieldset>
  return { references, picker, invalid: !!stale.length, changed: !!edit, reset: () => setEdit(undefined) }
}
