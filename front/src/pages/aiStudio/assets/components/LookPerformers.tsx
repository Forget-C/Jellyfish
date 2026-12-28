import { Tag } from 'antd'
import type { CharacterLookRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 仅按有效成员的实际演员 ID 去重，同名演员仍算多人。 */
export function LookPerformers({ images, compact }: Pick<CharacterLookRead, 'images'> & { compact?: boolean }) {
  const t = useUiText()
  const actors = new Map<string, string>()
  for (const { actual_actor: actor } of images) {
    if (actor) actors.set(actor.id, actor.name)
  }
  if (compact) {
    if (!images.length) return t('待制作')
    const names = [...actors.values()]
    if (images.some(image => !image.actual_actor)) names.push(t('人选未记录'))
    return names.join(' / ')
  }
  if (!images.length) return <Tag>{t('待制作')}</Tag>
  if (!actors.size) return <span>{t('整套演员未记录')}</span>
  return <span className="break-all">
    {t('整套演员 · {{name}}', { name: [...actors.values()].join(' / ') })}
    {actors.size > 1 && <Tag>{t('多人')}</Tag>}
    {images.some(image => !image.actual_actor) && <Tag>{t('部分未记录')}</Tag>}
  </span>
}
