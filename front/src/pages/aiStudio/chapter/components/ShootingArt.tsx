import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioEntitiesService, type PlanDirection, type PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Place = { id: string; name: string; description: string }

/** 直接引用项目场所，临时布置只随所选场次保存。 */
export function ShootingArt({ projectId, scenes, order, plan, busy, adopt, reportRisk }: {
  projectId: string
  scenes: PlanRead['structured_script']['scenes']
  order: string[]
  plan?: PlanRead | null
  busy: boolean
  adopt: (direction: PlanDirection, taskId?: string) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [target, setTarget] = useState('')
  const [places, setPlaces] = useState<Place[]>([])
  const [place, setPlace] = useState('')
  const [text, setText] = useState('')
  const [notice, setNotice] = useState('')
  const direction = plan?.direction
  const art = direction?.art ?? {}
  const current = Object.prototype.hasOwnProperty.call(art, target) ? art[target] : undefined
  const dirty = text !== (current?.text ?? '') || place !== (current?.place_id ?? '')
  const choose = (key: string) => {
    if (dirty && !window.confirm(t('放弃本场未采用的美术决定？'))) return
    setTarget(key)
    setNotice('')
    setPlace(art[key]?.place_id ?? '')
    setText(art[key]?.text ?? '')
    reportRisk(false)
  }
  const open = async () => {
    choose(order[0])
    const rows: Place[] = []
    try {
      for (let page = 1; ; page++) {
        const { data } = await StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
          projectId, entityType: 'scene', page, pageSize: 50,
        })
        if (!data) throw new Error(t('读取场所失败'))
        rows.push(...data.items.map(({ id, name, description }) => ({ id, name, description })))
        if (page >= data.pagination.max_page) break
      }
      setPlaces(rows)
    } catch (error) { setNotice(apiErrorMessage(error)) }
  }
  const selected = places.find(row => row.id === place)
  const submit = async () => {
    const next = { ...art, [target]: { place_id: place, text: text.trim() } }
    if (await adopt({ statement: '', decisions: {}, ...direction, art: next })) {
      reportRisk(false)
      setTarget('')
      setText('')
      setPlace('')
    }
  }
  const label = (index: number) => [t('第 {{count}} 场', { count: index + 1 }), scenes[index].location].filter(Boolean).join(' · ')
  return <section aria-label={t('美术与环境')} style={{ marginBlock: 16 }}>
    <Space wrap>
      <strong>{t('美术与环境')}</strong>
      {!target && <Button disabled={busy || !order.length} onClick={() => void open()}>{t('编辑美术与环境')}</Button>}
    </Space>
    {scenes.map(({ id }, index) => Object.prototype.hasOwnProperty.call(art, id) && <div key={id}>
      <strong>{order.includes(id) ? t('已采用') : t('范围外')} · {label(index)}</strong>
      {art[id].place_id && <> · {t('项目场所')} · {places.find(row => row.id === art[id].place_id)?.name ?? art[id].place_id}</>}
      <p>{art[id].text}</p>
    </div>)}
    {target && <Space direction="vertical" style={{ width: '100%', marginBlock: 8 }}>
      <label>{t('美术场次')}
        <select style={{ width: '100%', minHeight: 36 }} value={target} disabled={busy} onChange={e => choose(e.target.value)}>
          {scenes.map(({ id }, index) => order.includes(id) && <option key={id} value={id}>{label(index)}</option>)}
        </select>
      </label>
      <label>{t('项目场所')}
        <select style={{ width: '100%', minHeight: 36 }} value={place} disabled={busy}
          onChange={e => { setPlace(e.target.value); reportRisk(true) }}>
          <option value="">{t('仅用文字设计')}</option>
          {place && !selected && <option value={place}>{place} · {t('待核实')}</option>}
          {places.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      {selected?.description && <span>{selected.description}</span>}
      <Input.TextArea aria-label={t('本场美术决定')} value={text} autoSize={{ minRows: 3, maxRows: 10 }}
        placeholder={t('写下陈设、材质、光源位置、本场变化和待核实项')} disabled={busy}
        onChange={e => { setText(e.target.value); reportRisk(true) }} />
      {notice && <span role="status">{notice}</span>}
      <Space wrap>
        <Button disabled={busy} onClick={() => choose('')}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || !dirty || !text.trim() || !order.includes(target) || (!!place && !selected)}
          onClick={() => void submit()}>{t('采用美术决定')}</Button>
      </Space>
    </Space>}
  </section>
}
