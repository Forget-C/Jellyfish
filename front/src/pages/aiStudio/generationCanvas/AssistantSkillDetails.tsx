import type { CanvasAssistantExchange, CanvasAssistantSkillUse } from '../../../services/generated'
import { useUiText } from '../../../uiText'

type SkillHistory = Pick<CanvasAssistantExchange, 'skill_loads' | 'skills' | 'subtasks'>
type SkillDetails = CanvasAssistantSkillUse & { durationMs?: number }

export function assistantSkillDetails(turn: SkillHistory) {
  const byVersion = new Map<string, SkillDetails>()
  for (const load of turn.skill_loads ?? []) {
    if (load.state !== 'completed' || !load.version) continue
    const key = JSON.stringify([load.id, load.version])
    if (!byVersion.has(key)) byVersion.set(key, { ...load, version: load.version, durationMs: load.duration_ms })
  }
  const legacy = [...(turn.skills ?? []), ...(turn.subtasks ?? []).flatMap(task => task.skills)]
  for (const skill of legacy) {
    const key = JSON.stringify([skill.id, skill.version])
    if (!byVersion.has(key)) byVersion.set(key, skill)
  }
  return [...byVersion.values()]
}

export function AssistantSkillDetails({ turn }: { turn: SkillHistory }) {
  const uiText = useUiText()
  const skills = assistantSkillDetails(turn)
  if (!skills.length) return null
  return <section className="canvas-assistant-call-details-group">
    <h4>{uiText('本轮使用的技能')}</h4>
    <ul>{skills.map(skill => <li key={JSON.stringify([skill.id, skill.version])}>
      <span>{skill.name}</span> <small>{skill.version}</small>
      {skill.durationMs !== undefined && <small>{uiText('加载耗时 {{duration}} ms', { duration: skill.durationMs })}</small>}
    </li>)}</ul>
  </section>
}
