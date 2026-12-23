import { Button, Modal } from 'antd'
import { useState } from 'react'
import { useUiText } from '../../../../uiText'
import catalog from '../../storyFields.json'

type Basis = { unit: number; excerpt: string; reason: string }
export type IdentityReading = {
  complete: boolean
  identities: (Basis & { id: string; name: string; attributes: { kind: keyof typeof catalog.kinds | null } })[]
  empty?: Basis[]
}

/** 自动判断单独查阅，不能当成人工确认。 */
export function IdentityRoster({ reading }: { reading: IdentityReading }) {
  const [open, setOpen] = useState(false)
  const t = useUiText()
  return <>
    <Button onClick={() => setOpen(true)}>{t('自动身份')} {reading.identities.length}</Button>
    <Modal open={open} title={t('全文身份初判')} onCancel={() => setOpen(false)}
      footer={<Button onClick={() => setOpen(false)}>{t('关闭清单')}</Button>}>
      <p>{t(reading.complete ? '自动判断，未经人工确认' : '待更新')}</p>
      {reading.identities.map(row => <p key={row.id}>
        {row.name} · {t(row.attributes.kind ? catalog.kinds[row.attributes.kind] : '待定')} ·
        #{row.unit}「{row.excerpt}」 · {row.reason}
      </p>)}
      {reading.empty?.map(row => <p key={row.unit}>#{row.unit}「{row.excerpt}」 · {row.reason}</p>)}
    </Modal>
  </>
}
