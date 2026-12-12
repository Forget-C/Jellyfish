import { useUiText } from '../../../uiText'
import type { VisualPreset } from './visualPresets'

export function PresetIllustration({ preset }: { preset: VisualPreset }) {
  const uiText = useUiText()
  return <svg viewBox="0 0 480 300" role="img" aria-label={uiText("{{name}}过程示意", { name: uiText(preset.name) })} className="performance-preset-illustration">
    <rect width="480" height="300" rx="12" fill="var(--wb-inset)" />
    <g fill="none" stroke="currentColor" opacity=".5" strokeWidth="2">
      <path d="M80 150H400M400 150L387 138M400 150L387 162" />
    </g>
    {preset.steps.map((step, index) => <g key={step} transform={`translate(${80 + index * 160}, 150)`}>
      <circle cy="-38" r="13" fill="currentColor" opacity=".6" />
      <path d="M-19 0V-15Q0-32 19-15V0" fill="currentColor" opacity=".4" />
      <text y="60" textAnchor="middle" fill="currentColor" fontSize="15">{uiText(step)}</text>
      <text y="85" textAnchor="middle" fill="currentColor" opacity=".5" fontSize="12">{index + 1}</text>
    </g>)}
  </svg>
}
