import { Alert, Button, Modal, Space } from 'antd'
import { useEffect, useState } from 'react'
import { FilmService, StudioChaptersService, type ChapterRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { headerFields, itemFields, modes, pendingScriptTargets, roles, scriptKinds, scriptRows } from './scriptItems'
import { BasisComparison } from './ScriptBasis'
import { withPieces } from './scriptCuts'

export function NewShootingPlan({ chapterId, edit }: { chapterId: string; edit: (panel: 'script' | 'story') => void }) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [chapter, setChapter] = useState<ChapterRead>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    const request = StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
    void request.then(({ data }) => {
      if (request.isCancelled) return
      if (data) setChapter(data)
      else setError(t('读取章节失败'))
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [chapterId, open, t])
  const close = () => { setOpen(false); setChapter(undefined); setError('') }
  return <>
    <Button onClick={() => setOpen(true)}>{t('新建拍摄方案')}</Button>
    {open && (chapter ? <ShootingPreparation chapter={chapter} close={close} edit={edit} />
      : <Modal open title={t('拍摄准备')} onCancel={close} footer={null}>
        {error ? <Alert type="error" message={error} /> : t('加载中…')}
      </Modal>)}
  </>
}

// 任务状态只用于解释缺项，资格只取正式剧本留存的身份依据。
function MissingBasis({ chapter }: { chapter: ChapterRead }) {
  const t = useUiText()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const request = FilmService.listTasksApiV1FilmTasksGet({
      projectId: chapter.project_id, targetType: 'chapter_analysis', targetId: chapter.id, limit: 1,
    })
    void request.then(({ data }) => {
      if (!request.isCancelled) setFailed(data?.items[0]?.status === 'failed')
    }).catch(() => undefined)
    return () => request.cancel()
  }, [chapter])
  return <>{t('剧本缺少有效的全文身份依据')}{failed && <p>{t('最近一次章节分析失败，请前往故事理解核对。')}</p>}</>
}

export function ShootingPreparation({ chapter, close, edit, open = true }: {
  open?: boolean
  chapter: ChapterRead
  close: () => void
  edit?: (panel: 'script' | 'story') => void
}) {
  const t = useUiText()
  const script = chapter.structured_script
  const basis = script?.identity_basis
  const ready = basis?.status === 'confirmed'
  const missing = script && (!basis || basis.status === 'missing')
  const waits = script && pendingScriptTargets(script)
  const continuity = script && withPieces(script).conversion?.continuity
  const positions = new Map(script?.scenes.flatMap((scene, n) =>
    scene.items.map((item, i) => [item.id, t('第 {{count}} 场', { count: n + 1 }) + ' · ' + (i + 1)] as const)))
  return <Modal open={open} title={t('拍摄准备')} width={720} onCancel={close}
    styles={{ body: { maxHeight: '65dvh', overflowY: 'auto', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' } }}
    footer={<Space wrap>
      {edit && <Button onClick={close}>{t('返回画布列表')}</Button>}
      <Button onClick={() => edit ? edit(missing ? 'story' : 'script') : close()}>
        {missing ? t('前往故事理解补齐身份') : edit && !ready ? t('前往剧本') : t('返回剧本')}
      </Button>
    </Space>}>
    <Alert type={ready ? 'success' : 'warning'} showIcon
      message={!script ? t('尚未采用正式剧本') : missing ? <MissingBasis chapter={chapter} />
        : !ready ? t('剧本身份待确认') : basis.assignments.length ? t('剧本身份已确认') : t('已确认空清单，可准备空镜')}
      description={ready ? t('可准备专业设计和文字分镜。尚未创建拍摄方案。') : t('请先补齐依据，再准备专业设计或自动生成文字分镜。')} />
    {script && <>
      {missing ? <p>{t('请在故事理解中补齐全文身份，再主动更新剧本。')}</p>
        : script.source_text !== chapter.raw_text && <>
          <p>{ready ? t('当前原文已变化，可继续使用正式剧本已确认的身份依据。')
            : t('当前原文已变化，请按正式剧本留存的依据确认身份。')}</p>
          <details>
            <summary>{t('核对正式剧本与当前原文的身份依据')}</summary>
            <BasisComparison chapter={chapter} />
          </details>
        </>}
      <strong>{chapter.title} · {t('正式剧本')}</strong>
      {script.notes && <p>{script.notes}</p>}
      {script.requirements && <p>{t('拍摄要求')} · {script.requirements}</p>}
      {script.scenes.map((scene, index) => <section key={scene.id}>
        <h4>{t('第 {{count}} 场', { count: index + 1 })} · {scene.heading || scene.title}</h4>
        {!!scene.participants?.length && <p>{t('参与者')} · {scene.participants.map(p => [p.name, p.position].filter(Boolean).join(' ')).join(' / ')}</p>}
        {scriptRows(scene).map(row => {
          if (!('kind' in row)) {
            const fields = headerFields(row)
            const text = [row === scene ? '' : row.heading, row === scene && !scene.heading ? '' : row.title,
              fields.scene_number, fields.location, fields.interior_exterior, fields.time_of_day, fields.story_time,
              fields.narrative_form, fields.notes, row.requirements && t('拍摄要求') + ' ' + row.requirements].filter(Boolean).join(' · ')
            return text && <p key={row.id}>{text}</p>
          }
          return <div key={row.id}>
            <strong>{positions.get(row.id)} · {t(scriptKinds[row.kind])}</strong>
            {scene.participants?.filter(p => row.participant_ids?.includes(p.id)).map(p =>
              <span key={p.id}> · {[p.name, ...row.participation?.[p.id]?.roles?.map(r => t(roles[r])) ?? [],
                ...row.participation?.[p.id]?.modes?.map(m => t(modes[m])) ?? []].join(' ')}</span>)}
            <p>{row.text}</p>
            {Object.entries(row.attributes ?? {}).map(([key, value]) => value && <p key={key}>{t(itemFields(row.kind)[key])} · {value}</p>)}
            {continuity?.filter(edge => edge.target === row.id).map((edge, i) =>
              <p key={i}>{t('连续性')} · {positions.get(edge.source)} · {t(edge.kind)} · {edge.subject} · {edge.excerpt}</p>)}
            {waits?.has(row.id) && <p>{t('仅依赖未决判断的操作需等待')} · {row.text}</p>}
          </div>
        })}
      </section>)}
    </>}
  </Modal>
}
