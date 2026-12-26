import { useUiText } from '../../../../uiText'
import type { Place } from './useProjectPlaces'

export function ProjectPlaceSelect({ places, place, disabled, onChange }: {
  places: Place[]
  place: string
  disabled: boolean
  onChange: (id: string) => void
}) {
  const t = useUiText()
  const selected = places.find(row => row.id === place)
  return <>
    <label>{t('项目场所')}
      <select style={{ width: '100%', minHeight: 36 }} value={place} disabled={disabled}
        onChange={e => onChange(e.target.value)}>
        <option value="">{t('仅用文字设计')}</option>
        {place && !selected && <option value={place}>{place} · {t('待核实')}</option>}
        {places.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </label>
    {selected?.description && <span>{selected.description}</span>}
  </>
}
