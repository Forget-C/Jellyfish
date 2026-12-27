import { PromptComparison } from './PromptComparison'
import { PromptWriting } from './PromptWriting'
import { Button, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, PositionPrompt } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { ShotChange } from './ShootingPlanName'
import type { usePromptImages } from './PromptImages'

/** 只撤销当前页面刚保存的一次修改。修订前进后不再用旧正文覆盖新安排。 */
export function PromptActions({ plan, edit, prompt, saved, draft, editing, busy, blocked, images, save, reset }: {
  plan: PlanRead; edit: (value: string) => void; prompt: PositionPrompt; saved?: PositionPrompt; draft?: string
  editing: boolean; busy: boolean; blocked?: boolean; images: ReturnType<typeof usePromptImages>
  save: (change: ShotChange) => Promise<boolean>; reset: () => void
}) {
  const { revision } = plan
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
    {dirty && before && <PromptComparison plan={plan} before={before} prompt={prompt}
      reason={t(!editing ? '调整素材引用' : prompt.text === draft ? '按设计重新编写' : '手动编辑')}
      disabled={busy || !!blocked || images.invalid} done={cancel} />}
    <Space wrap>
      {saved && draft && !dirty && <Button disabled={busy || blocked} onClick={() => edit(draft)}>
        {t('按设计重新编写')}
      </Button>}
      <Button disabled={busy || blocked || !prompt.text.trim() || images.invalid || (!images.changed && prompt.text === saved?.text)}
        onClick={submit}>{t(video ? '保存视频正文' : '保存图片正文')}</Button>
      {dirty && <Button disabled={busy} onClick={cancel}>{t('取消编辑')}</Button>}
      {!dirty && undo?.revision === revision && <Button disabled={busy || blocked} onClick={async () => {
        if (await save({ write_prompt: undo.previous })) setUndo(undefined)
      }}>{t(video ? '撤销视频正文修改' : '撤销图片正文修改')}</Button>}
    </Space>
  </>
}
