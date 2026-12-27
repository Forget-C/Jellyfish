import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { StudioCharacterLooksService, type AssetImagePromptRenderBody, type AssetViewAngle, type CharacterLookRead } from '../../../../services/generated'
import { readWorkDraft, removeWorkDraft, workDraftKeys, writeWorkDraft } from '../../../../store/workDraft'
import { useUiText } from '../../../../uiText'
import { personDraftScope } from './personDraft'

type Settings = {
  config: AssetImagePromptRenderBody
  appearance: string
  roleNote: string
  lookNote: string
  angles: AssetViewAngle[]
  model?: string
}
type Saved = Settings & { draftKey: string; updated: number }

/** 只恢复同一套、同一人选和原图的文字及设置。引用仍由当前制作入口提供。 */
export function useLookSettings(parent: string, projectId: string | undefined, look: CharacterLookRead | undefined,
  actor: string | null, source: CharacterLookRead['images'][number] | undefined, settings: Settings,
  onError: (value: string) => void) {
  const t = useUiText()
  const characterId = look?.character_id
  const target = parent && look ? parent + 'generation:' + JSON.stringify([look.id, actor, source?.id, source?.file_id]) + ':' : ''
  const [entries, setEntries] = useState<Saved[]>([])
  const active = useRef('')
  useLayoutEffect(() => {
    active.current = ''
    setEntries([])
    if (!target) return
    try { setEntries(workDraftKeys(target).map(readWorkDraft).filter(Boolean)) }
    catch { onError(t('暂时无法核实本机草稿，重新打开后可重试')) }
  }, [target, t, onError])

  const { references: _references, mode: _mode, ...config } = settings.config
  const content = JSON.stringify({ ...settings, config })
  const hasText = !!(settings.appearance || settings.roleNote || settings.lookNote ||
    Object.entries(config).some(([key, value]) => key !== 'style' && key !== 'visual_style' && value))
  const clear = useCallback(() => {
    try { if (active.current) removeWorkDraft(active.current) }
    catch { onError(t('无法暂存到本机，请及时保存')) }
    active.current = ''
  }, [onError, t])
  useLayoutEffect(() => {
    if (!target) return
    if (!hasText) { clear(); return }
    try {
      active.current ||= target + crypto.randomUUID()
      writeWorkDraft(active.current, { ...JSON.parse(content), updated: Date.now() })
    } catch { onError(t('无法暂存到本机，请及时保存')) }
  }, [clear, target, content, hasText, onError, t])

  const currentContent = useRef(content)
  currentContent.current = target + content
  const restore = async (entry: Saved) => {
    try {
      if (!target || !entry.draftKey.startsWith(target) || !look || !projectId || !characterId || hasText) return
      const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId, includePending: true })
      const latest = data?.find(row => row.id === look.id)
      if (!latest || (source && !latest.images.some(image => image.id === source.id && image.file_id === source.file_id
        && image.view_angle === source.view_angle && (image.actual_actor?.id ?? null) === actor))) throw new Error()
      if (await personDraftScope('character', projectId, characterId) !== parent) throw new Error()
      const saved: Saved = readWorkDraft(entry.draftKey)
      if (!saved || saved.updated !== entry.updated || target + content !== currentContent.current) throw new Error()
      active.current = entry.draftKey
      setEntries(previous => previous.filter(item => item !== entry))
      return saved
    } catch { onError(t('暂时无法恢复本机草稿，请重新打开核实')) }
  }
  return { clear, restore, entries: !hasText ? entries : [] }
}
