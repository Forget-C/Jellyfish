import type { TaskOutputRead, TaskResultRead } from '../../../services/generated'
import { useUiText } from '../../../uiText'

/** 每个请求位置独立核对。任务终态不能证明外部执行、归档或原目标交付均已成功。 */
export function CandidateProgress({ result, output }: { result: TaskResultRead; output?: TaskOutputRead }) {
  const t = useUiText()
  const basis = result.metadata?.appearance_candidate
  if (!basis) return null
  const generated = output || result.stage === 'saving' || basis.external_status === 'succeeded'
  const unknown = t('无法核实')
  const pending = t('未进入')
  const external = generated ? t('已受理并生成')
    : result.status === 'queued' ? pending
    : basis.external_status === 'failed' ? t('已受理，生成失败')
    : basis.external_status === 'accepted' ? t('已受理，生成结果待核实')
    : t('受理与产出无法核实')
  const archive = output ? (output.deleted ? t('已归档，原件不可用') : t('已归档'))
    : generated ? (result.status === 'failed' ? t('失败') : result.status === 'running' ? t('归档中') : unknown)
    : result.status === 'queued' || result.status === 'running' || basis.external_status === 'failed' ? pending : unknown
  const delivery = !basis.portrait_actor_id ? t('无需写入')
    : !output ? pending
    : output.delivery_status === 'published' ? t('已补入原演员档案')
    : output.delivery_status === 'conflicted' ? t('写入冲突') : unknown
  return <div className="text-sm [overflow-wrap:anywhere]">
    <p className="flex flex-wrap gap-x-3"><span>{t('外部执行')} · {external}</span><span>{t('文件归档')} · {archive}</span></p>
    {output && <p>{t('输出')} #{output.ordinal + 1} · {output.file_id}</p>}
    <p>{t('原目标')} · <span>{delivery}</span></p>
    {output && !output.deleted && basis.portrait_actor_id && output.delivery_status !== 'published' &&
      <p>{t('已归档，尚未补入原演员档案')}</p>}
    {(!output || output.deleted) && <p>{t('后续采用')} · {output ? unknown : pending}</p>}
  </div>
}
