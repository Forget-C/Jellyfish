import { useEffect, useState } from 'react'
import { Alert, Button, Image, Input, Modal, Radio, Space, Spin, Tag } from 'antd'
import { useUiText } from '../../../../uiText'
import { StudioCharacterLooksService, type AssetViewAngle, type CharacterLookRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { buildFileDownloadUrl } from '../utils'

/** 定妆照单独提交，取消新建不会上传文件或改动角色设定。 */
export function CharacterLooks({ characterId, views }: {
  characterId: string
  views: ReadonlyArray<readonly [AssetViewAngle, string]>
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [file, setFile] = useState<File>()
  const [angle, setAngle] = useState<AssetViewAngle>('FRONT')
  const [requestId, setRequestId] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!open) return
    const request = StudioCharacterLooksService.listCharacterLooks({ characterId })
    request.then(({ data }) => setLooks(data ?? [])).catch(e => {
      if (!request.isCancelled) setError(apiErrorMessage(e))
    })
    return () => request.cancel()
  }, [open, characterId])
  const cancel = () => {
    if (saving) return
    setError('')
    if (creating) {
      setCreating(false)
      setName('')
      setFile(undefined)
      setAngle('FRONT')
    } else {
      setOpen(false)
      setLooks(undefined)
    }
  }
  const save = async () => {
    if (!name.trim()) return setError(t('请输入套名'))
    if (!file) return setError(t('请上传定妆照图片'))
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.createCharacterLook({
        characterId,
        formData: { request_id: requestId, file: file as unknown as string, name: name.trim(), view_angle: angle },
      })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      setLooks(previous => [data, ...(previous ?? []).filter(item => item.id !== data.id)])
      cancel()
    } catch (e) {
      setError(apiErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  return <>
    <Button onClick={() => setOpen(true)}>{t('定妆照')}</Button>
    <Modal title={t(creating ? '新建定妆照' : '定妆照')} open={open} onCancel={cancel}
      maskClosable={!creating} closable={!saving} keyboard={!saving}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      footer={creating ? <Space>
        <Button disabled={saving} onClick={cancel}>{t('取消新建')}</Button>
        <Button type="primary" loading={saving} onClick={save}>{t('保存定妆照')}</Button>
      </Space> : <Button type="primary" disabled={!looks} onClick={() => {
        setRequestId(crypto.randomUUID())
        setCreating(true)
      }}>{t('新建定妆照')}</Button>}>
      {error && <Alert type="error" message={error} />}
      {creating ? <Space direction="vertical" className="w-full">
        <label>{t('套名')}<Input value={name} disabled={saving} maxLength={255} onChange={e => setName(e.target.value)} /></label>
        <Radio.Group value={angle} disabled={saving} onChange={e => setAngle(e.target.value)}>
          {views.map(([value, label]) => <Radio key={value} value={value}>{t(label)}</Radio>)}
        </Radio.Group>
        <label>{t('上传图片')}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif"
          className="block max-w-full" disabled={saving} onChange={e => setFile(e.target.files?.[0])} /></label>
      </Space> : !looks ? !error && <Spin /> : !looks.length ? t('暂无定妆照') : looks.map(look =>
        <section key={look.id} className="mb-3">
          <h3 className="break-all">{look.name}</h3>
          {look.images.map(image => <Space key={image.id} wrap>
            <Image width={90} alt={look.name} src={buildFileDownloadUrl(image.file_id)} />
            {t(views.find(([value]) => value === image.view_angle)?.[1] ?? image.view_angle)}
            {image.source === 'upload' && <Tag>{t('上传')}</Tag>}
            {image.is_primary && <Tag>{t('主图')}</Tag>}
            {image.is_view_default && <Tag>{t('视角默认')}</Tag>}
          </Space>)}
        </section>)}
    </Modal>
  </>
}
