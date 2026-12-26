import { Alert, Button, Modal } from 'antd'
import { useLayoutEffect, useRef, useState } from 'react'
import { LinkedComparison } from '../../../../components/LinkedComparison'
import { StudioProjectsService, type PlanRead, type PlanRequirements } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { prefill, textFields } from './planRequirements'

const fields = [...textFields, ['visual_style', '视觉风格'], ['video_ratio', '画幅比例']] as const

export function RequirementsComparison({ plan, projectId, disabled, apply }: {
  plan: PlanRead; projectId: string; disabled: boolean
  apply: (value: PlanRequirements, latest: PlanRequirements) => Promise<boolean>
}) {
  const t = useUiText()
  const [latest, setLatest] = useState<PlanRequirements>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState<PlanRequirements>()
  const heading = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (preview) heading.current?.focus()
    else trigger.current?.focus()
  }, [preview])
  const open = async () => {
    setLoading(true)
    setError('')
    try {
      const { data } = await StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
      if (!data) throw new Error(t('读取项目失败'))
      setLatest(prefill(data, true))
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  const groups = fields.flatMap(([id, label]) => {
    const before = plan.requirements?.[id] ?? ''
    const after = latest?.[id] ?? ''
    return before === after ? [] : [{
      id, allowed: ['before', 'after', 'custom'] as const,
      items: [{ id, subject: t(label), before, after }],
    }]
  })
  const close = () => {
    if (disabled) return
    setError('')
    trigger.current = null
    setLatest(undefined)
    setPreview(undefined)
  }
  return <>
    <Button disabled={disabled} loading={loading} onClick={open}>{t('对照项目要求')}</Button>
    {!latest && error && <Alert type="error" message={error} />}
    {latest && <Modal open title={t('对照项目要求')} width={760} onCancel={close}
      styles={{ body: { maxHeight: '65dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      footer={<>
        <Button disabled={disabled} onClick={close}>{t('取消核对')}</Button>
        {preview && <>
          <Button disabled={disabled} onClick={() => setPreview(undefined)}>{t('返回核对')}</Button>
          <Button type="primary" loading={disabled} onClick={async () => {
            setError('')
            try {
              if (await apply(preview, latest)) close()
            } catch (cause) { setError(apiErrorMessage(cause)) }
          }}>{t('应用并保存')}</Button>
        </>}
      </>}>
      {error && <Alert type="error" message={error} />}
      <strong>{plan.name} · {plan.id.slice(0, 8)}</strong>
      {preview && <section tabIndex={-1} ref={heading} aria-label={t('方案要求预览')}>
        <p>{t('只更新本方案的要求，不会重新生成。')}</p>
        {fields.map(([id, label]) => <p key={id} style={{ whiteSpace: 'pre-wrap' }}>
          {t(label)} · {preview[id] || (plan.requirements?.[id] ? t('清空') : t('未设置'))}
        </p>)}
      </section>}
      <div hidden={!!preview}>
        {!!groups.length && <p>{t('未选择的要求保留本方案原值。')}</p>}
        {!groups.length ? <p>{t('两侧内容相同')}</p> :
          <LinkedComparison navigate groups={groups} onSubmit={({ decisions }) => {
            trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
            const next = { ...plan.requirements }
            for (const { id, values } of decisions) next[id as (typeof fields)[number][0]] = values[0].value
            setPreview(next)
          }}
          labels={{ before: t('本方案'), after: t('项目最新'), custom: t('自定义'), filter: t('筛选要求'),
            pending: t('未决定'), submit: t('预览方案要求'), change: t('要求差异'),
            keep: t('保留当前'), accept: t('采用项目') }} />}
      </div>
    </Modal>}
  </>
}
