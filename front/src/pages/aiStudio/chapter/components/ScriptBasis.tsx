import { Button } from 'antd'
import type { ChapterRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

/** 两份清单并列核对。同名或相同位置均不代表身份可跨稿沿用。 */
export function ScriptBasis({ chapter, disabled, confirm, story }: {
  chapter: ChapterRead
  disabled: boolean
  confirm: () => void
  story: () => void
}) {
  const t = useUiText()
  const script = chapter.structured_script
  if (!script) return null
  const basis = script.identity_basis
  return <section className="chapter-source-card" aria-label={t('拍摄身份依据')}>
    <strong>{basis?.status === 'confirmed' ? t('剧本身份已确认')
      : basis?.status === 'pending' ? t('剧本身份待确认') : t('剧本缺少有效的全文身份依据')}</strong>
    {basis?.status !== 'pending' && basis?.status !== 'confirmed' &&
      <Button onClick={story}>{t('前往故事理解补齐身份')}</Button>}
    <details>
      <summary>{t('核对正式剧本与当前原文的身份依据')}</summary>
      <BasisComparison chapter={chapter} />
      {basis?.status === 'pending' ? <>
        <p>{t('只确认此剧本的拍摄身份，不恢复旧原文，不修改当前理解。')}</p>
        <Button disabled={disabled} onClick={confirm}>{t('按剧本留存依据确认身份')}</Button>
      </> : basis?.status !== 'confirmed' && <p>{t('请在故事理解中补齐全文身份，再主动更新剧本。')}</p>}
    </details>
  </section>
}

export function BasisComparison({ chapter }: { chapter: ChapterRead }) {
  const t = useUiText()
  const script = chapter.structured_script
  if (!script) return null
  const basis = script.identity_basis
  const reading = chapter.understanding as AutomaticReading | null
  const people = [...chapter.source_identities ?? [], ...reading?.identity_reading?.identities ?? []]
  return <>
    <h4>{t('正式剧本依据')}</h4>
    <blockquote style={{ whiteSpace: 'pre-wrap', maxHeight: '15vh', overflowY: 'auto' }}>{script.source_text}</blockquote>
    {basis?.assignments.map(row => <p key={row.key}>{row.name} · [{row.start}, {row.end}) {row.excerpt} · {row.reason}</p>)}
    <h4>{t('当前原文')}</h4>
    <blockquote style={{ whiteSpace: 'pre-wrap', maxHeight: '15vh', overflowY: 'auto' }}>{chapter.raw_text}</blockquote>
    {people.map(row => <p key={row.id}>{row.name} · [{row.start}, {row.end}) {row.excerpt} {row.needs_review && t('待核对')}</p>)}
  </>
}
