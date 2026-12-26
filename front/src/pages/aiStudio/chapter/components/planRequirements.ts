import type { PlanRequirements, ProjectRead } from '../../../../services/generated'

export const textFields = [
  ['creative_direction', '共同方向'], ['directing_requirements', '导演要求'],
  ['cinematography_requirements', '摄影要求'], ['art_requirements', '美术要求'],
  ['performance_requirements', '表演要求'], ['sound_requirements', '声音要求'],
  ['editing_requirements', '剪辑要求'],
] as const

export function prefill(project?: ProjectRead, compare = false): PlanRequirements {
  const result: PlanRequirements = {
    visual_style: project && (compare || project.unify_style) ? project.visual_style : '',
    video_ratio: project?.default_video_ratio ?? '',
  }
  for (const [key] of textFields) result[key] = project?.[key] ?? ''
  return result
}
