import { useEffect, useState } from 'react'
import { Alert, Button } from 'antd'
import { ApiError, StudioEntitiesService, type ActorNameSuggestion } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { ActorNameConflict } from './ActorNameConflict'

/** 来源核对完成后才建议名称。只预填首次建议，手改或保存冲突后保留输入。 */
export function useActorCopyName(original: string | undefined, projectId?: string) {
  const t = useUiText()
  const [input, setInput] = useState<string>()
  const [revision, setRevision] = useState(0)
  const query = (input ?? original)?.trim()
  const [result, setResult] = useState<ActorNameSuggestion>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setResult(undefined)
    setFailed(false)
    if (!original || !query) return
    let active = true
    const timer = setTimeout(() => {
      void StudioEntitiesService.suggestActorName({ name: query, projectId }).then(({ data }) => {
        if (active) { setResult(data ?? undefined); setFailed(!data) }
      }).catch(() => { if (active) setFailed(true) })
    }, input === undefined ? 0 : 200)
    return () => { active = false; clearTimeout(timer) }
  }, [original, query, input, projectId, revision])
  const name = input ?? result?.suggestion ?? original ?? ''
  const retry = () => setRevision(n => n + 1)
  return {
    name, setName: setInput, edited: input !== undefined,
    blocked: !query || !result || (input !== undefined && !!result.conflict_id),
    recheck: (cause: unknown) => {
      if (cause instanceof ApiError && cause.status === 409) {
        setInput(name)
        retry()
      }
    },
    notice: failed ? <Alert type="warning" message={t('未能核对演员名称')}
      action={<Button onClick={retry}>{t('重试')}</Button>} />
      : result?.conflict_id && <Alert type="warning" className="break-all"
        message={t('已有演员使用「{{name}}」，建议使用「{{suggestion}}」。', { name: query, suggestion: result.suggestion })}
        description={<>
          {input !== undefined && <Button onClick={() => setInput(result.suggestion)}>{t('使用建议名称')}</Button>}
          <ActorNameConflict key={result.conflict_id} id={result.conflict_id} />
        </>} />,
  }
}
