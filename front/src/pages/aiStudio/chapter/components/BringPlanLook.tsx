import { Checkbox, Input, Space } from 'antd'
import type { BringLook, CharacterLookRead, SharedLookRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export type LookContext = {
  objectId: string
  candidates: SharedLookRead[]
  positions: (id: string) => string[]
}

/** undefined 仅选图，null 表示已要求带入但还没选定形象。 */
export function BringPlanLook({ context, source, value, change, disabled }: {
  context: LookContext; source: CharacterLookRead; value?: BringLook | null
  change: (value?: BringLook | null) => void; disabled: boolean
}) {
  const t = useUiText()
  const { candidates, objectId, positions } = context
  const current = candidates.find(row => row.id === value?.id)
  const choose = (row?: SharedLookRead) => change({
    id: row?.id ?? crypto.randomUUID(), object_id: objectId, create: !row,
    name: row?.name ?? source.name, description: row?.description ?? source.description ?? '',
    source_name: source.name, source_description: source.description ?? null,
  })
  const affected = current ? positions(current.id) : []
  return <Space direction="vertical" className="w-full break-words">
    <Checkbox disabled={disabled} checked={value !== undefined} onChange={e => {
      if (!e.target.checked) change()
      else if (candidates.length > 1) change(null)
      else choose(candidates[0])
    }}>{t('带入方案形象')}</Checkbox>
    {value !== undefined && <>
      <small>{t('本次使用所选图片，套别与方案文字不会自动同步。')}</small>
      {candidates.length > 0 && <label>{t('复用形象')}
        <select disabled={disabled} className="w-full" value={value?.create ? 'new' : value?.id ?? ''} onChange={e => {
          if (e.target.value === 'new') return choose()
          const match = candidates.find(row => row.id === e.target.value)
          if (match) choose(match)
        }}>
          <option value="" disabled>{t('请选择方案形象')}</option>
          {candidates.map((row, index) => <option key={row.id} value={row.id}>{index + 1} · {row.name} · {row.description}</option>)}
          <option value="new">{t('造型不同，另建形象')}</option>
        </select>
      </label>}
      {value && !current && <>
        <label>{t('形象名称')}<Input disabled={disabled} value={value.name} maxLength={128}
          onChange={e => change({ ...value, name: e.target.value })} /></label>
        <label>{t('共同描述')}<Input.TextArea disabled={disabled} value={value.description} maxLength={2000}
          onChange={e => change({ ...value, description: e.target.value })} /></label>
      </>}
      {value && current && <>
        {current.imported_from?.look_id !== source.id &&
          <small>{t('若造型差异明显，建议另建形象。仅换参考图可继续复用。')}</small>}
        <div>{affected.length ? [t('修改共享文字会影响本次出镜及以下使用位置'), ...affected].join(' · ') : t('当前仅本次出镜使用这一形象')}</div>
        {(['name', 'description'] as const).map(field => {
          const incoming = source[field]
          return <div key={field}>
            <div>{field === 'name' ? t('原名称') : t('原共同描述')} · {current[field]}</div>
            {incoming && incoming !== current[field] && <Checkbox disabled={disabled || incoming.length > (field === 'name' ? 128 : 2000)}
              checked={value[field] === incoming} onChange={e => change({ ...value, [field]: e.target.checked ? incoming : current[field] })}>
              {field === 'name' ? t('采用套别名称') : t('采用套别描述')} · {incoming}
            </Checkbox>}
          </div>
        })}
      </>}
    </>}
  </Space>
}
