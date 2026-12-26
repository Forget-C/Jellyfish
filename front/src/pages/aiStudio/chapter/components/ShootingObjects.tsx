import { Alert, Button, Input, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioChaptersService, type AdoptedScript, type ManualObject, type PlanRead, type ProductionObject } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { modes, roles } from './scriptItems'

const sources = { identity: '故事身份', script: '剧本新增', prop: '道具', location: '场所', manual: '手动添加' }

export function ShootingObjects({ chapterId, basisVersion, script, plan, busy, add }: {
  chapterId: string; basisVersion: string; script: AdoptedScript; plan?: PlanRead
  busy: boolean; add: (value: ManualObject) => Promise<boolean>
}) {
  const t = useUiText()
  const [preview, setPreview] = useState<ProductionObject[]>()
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [sceneId, setSceneId] = useState(script.scenes[0].id)
  const [mode, setMode] = useState<ManualObject['mode']>('present')
  const [id, setId] = useState(() => crypto.randomUUID())
  useEffect(() => {
    if (plan) return
    const request = StudioChaptersService.previewProductionObjects({ chapterId, basisVersion })
    void request.then(({ data }) => {
      if (!request.isCancelled) setPreview(data ?? [])
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [chapterId, basisVersion, plan])
  const submit = async () => {
    if (await add({ id, name: name.trim(), scene_id: sceneId, mode })) {
      setName('')
      setId(crypto.randomUUID())
    }
  }
  const objects = plan?.production_objects ?? preview
  const sceneLabel = (index: number) => t('第 {{count}} 场', { count: index + 1 })
  return <section aria-label={t('制作对象')}>
    <h4>{t('制作对象')}</h4>
    {!plan && error && <Alert type="error" message={error} />}
    {!objects && !error && t('加载中…')}
    {objects?.map(obj => <div key={obj.id}>
      <strong>{obj.name}</strong> · {obj.source !== 'manual' && t('系统列入') + ' · '}{t(sources[obj.source])}
      {obj.uses.map((use, index) => {
        const n = script.scenes.findIndex(scene => scene.id === use.scene_id)
        const scene = script.scenes[n]
        const i = scene.items.findIndex(item => item.id === use.item_id)
        const item = scene.items[i]
        const member = scene.participants?.find(p => p.id === use.participant_id)
        const detail = member && item?.participation?.[member.id]
        return <p key={index}>{[sceneLabel(n), i >= 0 && i + 1, member?.name, member?.position,
          ...detail?.roles?.map(role => t(roles[role])) ?? [], ...detail?.modes?.map(m => t(modes[m])) ?? [],
          use.manual_mode && t(modes[use.manual_mode]), item?.text].filter(Boolean).join(' · ')}</p>
      })}
    </div>)}
    <Space wrap style={{ marginBlockEnd: 12 }}>
      <Input aria-label={t('制作对象名称')} placeholder={t('制作对象名称')} value={name} disabled={busy}
        maxLength={128} onChange={e => setName(e.target.value)} />
      <select aria-label={t('适用场次')} value={sceneId} disabled={busy} onChange={e => setSceneId(e.target.value)}>
        {script.scenes.map((scene, n) => <option key={scene.id} value={scene.id}>{sceneLabel(n)}</option>)}
      </select>
      <select aria-label={t('表现方式')} value={mode} disabled={busy} onChange={e => setMode(e.target.value as ManualObject['mode'])}>
        {Object.entries(modes).filter(([key]) => key !== 'mentioned').map(([key, label]) =>
          <option key={key} value={key}>{t(label)}</option>)}
      </select>
      <Button disabled={busy || !name.trim()} onClick={() => void submit()}>{t('添加制作对象')}</Button>
    </Space>
  </section>
}
