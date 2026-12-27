import { PromptWriting } from './PromptWriting'
import { Button, Space } from 'antd'
import { useState } from 'react'
import type { PositionPrompt } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { ShotChange } from './ShootingPlanName'
import type { usePromptImages } from './PromptImages'

/** 只撤销当前页面刚保存的一次修改。修订前进后不再用旧正文覆盖新安排。 */
export function PromptActions({ revision, prompt, saved, draft, editing, busy, blocked, images, save, reset }: {
  revision: number; prompt: PositionPrompt; saved?: PositionPrompt; draft?: string
  editing: boolean; busy: boolean; blocked?: boolean; images: ReturnType<typeof usePromptImages>
  save: (change: ShotChange) => Promise<boolean>; reset: () => void
}) {
  const t = useUiText()
  const [undo, setUndo] = useState<{ revision: number; previous: PositionPrompt }>()
  const video = prompt.purpose === 'segment' || prompt.purpose === 'video'
  const before = saved?.text ?? draft
  const dirty = editing || images.changed
  function cancel() {
    reset()
    images.reset()
  }
  async function submit() {
    if (!await save({ write_prompt: prompt })) return
    setUndo(before && before !== prompt.text ? {
      revision: revision + 1,
      previous: { ...prompt, text: before, references: saved?.references },
    } : undefined)
    cancel()
  }
  return <>
    <PromptWriting disabled={busy || images.invalid || !!blocked} draft={prompt} />
    {editing && before && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      <strong>{t('修改前全文')}</strong>{'\n'}{before}
    </div>}
    <Space wrap>
      <Button disabled={busy || blocked || !prompt.text.trim() || images.invalid || (!images.changed && prompt.text === saved?.text)}
        onClick={submit}>{t(video ? '保存视频正文' : '保存图片正文')}</Button>
      {dirty && <Button disabled={busy} onClick={cancel}>{t('取消编辑')}</Button>}
      {!dirty && undo?.revision === revision && <Button disabled={busy || blocked} onClick={async () => {
        if (await save({ write_prompt: undo.previous })) setUndo(undefined)
      }}>{t(video ? '撤销视频正文修改' : '撤销图片正文修改')}</Button>}
    </Space>
  </>
}
