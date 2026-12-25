import { analysisGaps } from './AnalysisScope'
import { useState } from 'react'
import { Button, Space } from 'antd'
import type { SourceClassification, SourceExplanation, SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'
import { SOURCE_POLICY_VERSION } from './SourceExplanationsEditor'
import { sourceSlice } from '../../directing/sourceSelection'

type Props = {
  raw: string
  version: string
  suggestion: string
  once: string
  selection?: SourceSpan
  notes: SourceExplanation[]
  classifications: SourceClassification[]
  identities: SourceIdentity[]
  reading?: AutomaticReading | null
  changed: boolean
  pending: boolean
  disabled: boolean
  error?: string
  reason?: string
  analyze: (options: { scope: 'identity_reading' | 'references' | 'script'; spans?: SourceSpan[] }) => void
  cancel: () => void
  locate: (span: SourceSpan) => void
}

/** 只预览正式依据。用户逐项授权已有专项任务，待保存的分析结果仅供核对。 */
export function ScriptPreparation({ once, raw, version, suggestion, selection, notes, classifications, identities, reading,
  changed, pending, disabled, error, reason, analyze, cancel, locate }: Props) {
  const t = useUiText()
  const [partial, setPartial] = useState(false)
  const text = Array.from(raw)
  const range = partial && selection ? selection : { start: 0, end: text.length }
  const excerpt = sourceSlice(raw, range)
  const overlaps = (row: SourceSpan) => row.start < range.end && row.end > range.start
  const validNotes = notes.filter(note => version && note.source_version === version
    && note.policy_version === SOURCE_POLICY_VERSION && note.kind !== 'normal')
  const identity = reading?.identity_reading
  const people = identity?.identities?.filter(row => !row.needs_review) ?? []
  const facts = reading?.events?.filter(row => overlaps(row) && !row.needs_review && !row.reference_issue
    && !('pending_review' in row && row.pending_review) && sourceSlice(raw, row) === row.excerpt) ?? []
  const empty = identity?.complete && !identity.identities.length && !identities.length && !identity.questions?.length
  const refs = [...identities.flatMap(row => row.references ?? []), ...reading?.references ?? []].filter(overlaps)
  const gaps = refs.filter(row => row.needs_review || !['已确定', '有意留白'].includes(row.certainty ?? '已确定'))
  const missing = reading?.reference_progress?.issues?.flatMap(({ start, end, excerpt }) =>
    typeof start === 'number' && typeof end === 'number' && excerpt && overlaps({ start, end }) && sourceSlice(raw, { start, end }) === excerpt &&
      !refs.some(ref => ref.start === start && ref.end === end) ? [{ start, end, excerpt }] : []) ?? []
  // 单元编号忽略空行，按 Unicode 码点累计位置。只提示当前授权区间内的缺口。
  const unchecked = new Set(reading?.reference_progress?.unchecked_units)
  const unresolved = new Set(reading?.mention_issues?.map(issue => issue.unit))
  if (unchecked.size || unresolved.size) {
    let unit = 0
    let start = 0
    for (const line of raw.split(/[\r\n\u2028\u2029]/)) {
      const end = start + Array.from(line).length
      if (line.trim()) {
        unit++
        if (overlaps({ start, end })) {
          if (unresolved.has(unit)) missing.push({ start, end, excerpt: line })
          if (unchecked.has(unit)) {
            const match = line.match(/^(?:动作[：:]\s*)?([他她它]们?)/)
            if (match) {
              const at = start + match[0].length - match[1].length
              if (!refs.some(row => row.start <= at && row.end > at) && !missing.some(row => row.start <= at && row.end > at)) {
                missing.push({ start: at, end: at + match[1].length, excerpt: match[1] })
              }
            }
          }
        }
      }
      start = end + 1
    }
  }
  const retry = !!missing.length && !empty
  const classified = classifications.filter(row => overlaps(row) && !row.needs_review)
  const setting = classified.length > 0 && classified.every(row => row.category === '背景设定'
    && !row.keep?.includes('场次划分')) && !analysisGaps(text, classified).some(overlaps)
  const needIdentity = !identity?.complete || !!identity.identities.some(row => row.needs_review)
  const needRefs = !needIdentity && !empty && !!(people.length || identities.length) && !refs.length
  const covered = (row: SourceSpan) => range.start <= row.start && row.end <= range.end
  const outside = (needRefs || retry) && partial && !identities.some(covered)
    && !people.some(row => covered(row) && (row.evidence ?? []).every(covered))
  return <section aria-label={t('剧本生成准备')} className="chapter-source-card">
    <strong>{t('剧本生成准备')}</strong>
    {changed ? <p>{t('请先保存或放弃本机修改，再按正式原文准备剧本。')}</p> : <>
      <label>{t('转换范围')}
        <select value={partial && selection ? 'selection' : 'all'} onChange={e => setPartial(e.target.value === 'selection')}>
          <option value="all">{t('全文')}</option>
          <option value="selection" disabled={!selection}>{t('原文选段')}</option>
        </select>
      </label>
      <blockquote style={{ whiteSpace: 'pre-wrap', maxHeight: '15vh', overflowY: 'auto' }}>{excerpt}</blockquote>
      <p>{t('有效解释')} {validNotes.length}</p>
      {validNotes.map(note => <p key={note.id}>{note.excerpt} · {note.text}</p>)}
      <p>{t('全文身份')} · {needIdentity ? identity ? t('阅读截断或未完成') : t('待分析')
        : empty ? t('已核实没有适用身份') : people.length}</p>
      <p>{t('逐处指代')} · {empty ? t('无需补查') : retry ? t('待核对') : refs.length || reading?.reference_progress?.complete
        ? t('已分析指代') + ' ' + refs.length : t('待核对')}</p>
      <p>{t('有效剧情事实')} {facts.length}</p>
      {reading?.outline?.needs_review && <p>{t('原大纲待核对，不用于转换。独立剧情仍可使用。')}</p>}
      {pending && <p>{t('理解尚未保存')}</p>}
      {[...gaps, ...missing].map(row => <Button key={row.start + '-' + row.end} onClick={() => locate(row)}>{t('待核对')} · {row.excerpt}</Button>)}
      {error && <p role="alert">{error}</p>}
      {reason && <p>{t(reason)}</p>}
      {setting ? <p>{t('仅有背景设定，请补写剧情或返回剧本手动编写。')}</p>
        : outside ? <p>{t('选段未授权查阅必要身份的出处，请扩大选段或改选全文。')}</p>
        : (needIdentity || needRefs || retry) && <>
          {suggestion.trim() && <p>{t('分析建议')} · {suggestion}</p>}
          <p>{t('仅授权本次补查。预计费用未知，每项最多 3 次模型请求，取消不外发。')}</p>
          <p>{needIdentity ? t('读取全文和有效解释，更新全文身份。') : t('只补查转换范围内的指代。')}</p>
          <Button disabled={disabled || reason !== ''} onClick={() => analyze(needIdentity
            ? { scope: 'identity_reading' } : { scope: 'references', spans: [range] })}>
            {needIdentity ? t('授权补查全文身份') : t('授权补查指代')}
          </Button>
        </>}
      {!setting && (!outside || !needRefs) && !needIdentity && !needRefs && !pending && <>
        {once.trim() && <p>{t('本次剧本建议')} · {once}</p>}
        <p>{t('小说分场可能向模型发送所选原文和适用解释，预计费用未知。已有明确结构可直接提取。')}</p>
        <Button type="primary" disabled={disabled} onClick={() => analyze({ scope: 'script', spans: [range] })}>
          {t('按原稿生成候选')}
        </Button>
      </>}
    </>}
    <Space wrap>
      <Button onClick={() => locate(range)}>{t('返回原文核对')}</Button>
      <Button onClick={cancel}>{t('取消补查')}</Button>
    </Space>
  </section>
}
