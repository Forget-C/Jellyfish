import { Button, Modal } from 'antd'
import { useState } from 'react'
import { useUiText } from '../../../../uiText'
import type { SourceSpan } from '../../../../services/generated'
import catalog from '../../storyFields.json'

type Basis = SourceSpan & { needs_review?: boolean; unit: number; excerpt: string; reason: string }
export type IdentityReading = {
  complete: boolean
  identities: (Basis & { id: string; evidence?: Basis[]; name: string; attributes: { kind: keyof typeof catalog.kinds | null } })[]
  empty?: Basis[]
  questions?: Basis[]
}

/** 自动判断单独查阅，不能当成人工确认。 */
export function IdentityRoster({ reading, locate }: { reading: IdentityReading; locate: (span: SourceSpan) => void }) {
  const [open, setOpen] = useState(false)
  const t = useUiText()
  const [target, setTarget] = useState<Basis>()
  const citation = (row: Basis) => <>
    #{row.unit}「{row.excerpt}」 · {row.reason}
    <Button type="link" disabled={!!row.needs_review}
      onClick={() => { setTarget(row); setOpen(false) }}>{t('定位原文')}</Button>
  </>
  return <>
    <Button onClick={() => setOpen(true)}>{t('自动身份')} {reading.identities.length}</Button>
    <Modal afterClose={() => {
      if (target) locate(target)
      setTarget(undefined)
    }} open={open} title={t('全文身份初判')} onCancel={() => setOpen(false)}
      footer={<Button onClick={() => setOpen(false)}>{t('关闭清单')}</Button>}>
      <p>{t(reading.complete ? '自动判断，未经人工确认' : '待更新')}</p>
      {reading.identities.map(row => <div key={row.id}>
        <p>{row.name} · {t(row.attributes.kind ? catalog.kinds[row.attributes.kind] : '待定')} · {citation(row)}</p>
        {row.evidence?.map((item, index) => <p key={index}>{citation(item)}</p>)}
      </div>)}
      {reading.questions?.map((row, index) => <p key={index}>{t('待核对')} · {citation(row)}</p>)}
      {reading.empty?.map(row => <p key={row.unit}>{citation(row)}</p>)}
    </Modal>
  </>
}
