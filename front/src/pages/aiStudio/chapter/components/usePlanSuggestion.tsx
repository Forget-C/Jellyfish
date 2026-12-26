import { Button, Input } from 'antd'
import { useState } from 'react'
import { useUiText } from '../../../../uiText'
import { usePlanDraft } from './planDraft'

/** 每个专业使用独立的方案暂存键。修改建议开启新请求，网络重投沿用原请求。 */
export function usePlanSuggestion(draftKey: string | null, target: string, relevant: string[], disabled: boolean, onChange: () => void) {
  const t = useUiText()
  // 已受理的建议仅用于本机回看，重开后由用户选择是否再次发送。
  const history = usePlanDraft<Record<string, string>>(draftKey, input =>
    !!input && typeof input === 'object' && Object.values(input).every(text => typeof text === 'string' && text.length <= 2000))
  const [previous, setPrevious] = useState(history.restored ?? {})
  const [suggestions, setSuggestions] = useState<Record<string, string>>({})
  const suggestion = suggestions[target] ?? ''
  const changeSuggestion = (text: string) => {
    setSuggestions({ ...suggestions, [target]: text })
    onChange()
  }
  const text = suggestion.trim()
  const remember = () => {
    if (text || previous[target]) {
      const saved = { ...previous }
      if (text) saved[target] = text
      else delete saved[target]
      setPrevious(saved)
      history.persist(Object.keys(saved).length ? saved : undefined)
    }
  }
  const field = <>
    <label className="chapter-editor-field">{t('本次生成建议')}
      <Input.TextArea aria-label={t('本次生成建议')} placeholder={t('选填，仅指导本次生成')}
        autoSize={{ minRows: 1, maxRows: 4 }} maxLength={2000} disabled={disabled}
        value={suggestion} onChange={event => changeSuggestion(event.target.value)} />
    </label>
    {previous[target] && previous[target] !== suggestion && <p style={{ overflowWrap: 'anywhere' }}>
      {t('生成时建议')} · {previous[target]}{' '}
      <Button disabled={disabled} onClick={() => changeSuggestion(previous[target])}>{t('复用上次建议')}</Button>
    </p>}
    {text && relevant.length > 0 && <p role="status" style={{ overflowWrap: 'anywhere' }}>
      {t('请核对建议与已有决定，冲突时请先调整建议')} · {[...new Set(relevant)].join(' / ')}
    </p>}
  </>
  return { text, remember, field, reset: () => setSuggestions({}) }
}
