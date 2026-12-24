import { useEffect, useState } from 'react'
import { Alert, Button, Image, Input, Modal, Popconfirm, Space, Spin, Tag } from 'antd'
import { useUiText } from '../../../../uiText'
import { StudioCharacterLooksService, type AssetViewAngle, type CharacterLookPatch, type CharacterLookRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { DefaultActor } from './DefaultActor'
import { buildFileDownloadUrl } from '../utils'

import { LookUploadForm } from './LookUploadForm'

const notes = [
  ['description', '造型说明'], ['hair_makeup', '妆发'], ['costume', '服装'],
  ['props', '道具与配饰'], ['requirements', '其他要求'],
] as const

/** 定妆照单独提交，上传中的文件不进入正式套别。 */
export function CharacterLooks({ projectId, characterId, characterName, views, selectionDisabled }: {
  projectId?: string
  characterId: string
  characterName?: string
  selectionDisabled: boolean
  views: ReadonlyArray<readonly [AssetViewAngle, string]>
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const selected = looks?.find(item => item.id === selectedId) ?? looks?.[0]
  const [draft, setDraft] = useState<CharacterLookPatch>()
  const [upload, setUpload] = useState<{ id: string; target?: CharacterLookRead }>()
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
    if (draft) {
      setDraft(undefined)
    } else if (upload) {
      setUpload(undefined)
    } else {
      setOpen(false)
      setLooks(undefined)
    }
  }
  const update = async () => {
    if (!selected || !draft) return
    const requestBody: CharacterLookPatch = {}
    if (!draft.name?.trim()) return setError(t('请输入套名'))
    if (draft.name.trim() !== selected.name) requestBody.name = draft.name.trim()
    for (const [field] of notes) {
      const value = draft[field]?.trim() || null
      if (value !== selected[field]) requestBody[field] = value
    }
    if (!Object.keys(requestBody).length) return cancel()
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.updateCharacterLook({
        characterId, lookId: selected.id, requestBody,
      })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      setLooks(previous => previous?.map(item => item.id === data.id ? data : item))
      setDraft(undefined)
    } catch (e) {
      setError(apiErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  const changeImage = async (imageId: string, choice: 'primary' | 'view-default' | 'remove') => {
    if (!selected || saving || selectionDisabled) return
    setSaving(true)
    setError('')
    try {
      if (choice === 'remove') {
        const { data } = await StudioCharacterLooksService.removeCharacterLookImage({
          characterId, lookId: selected.id, imageId,
        })
        if (!data) throw new Error(t('结果不明，请用原请求重试'))
        setLooks(data)
        return
      }
      const { data } = await StudioCharacterLooksService.selectCharacterLookImage({
        characterId, lookId: selected.id, imageId, choice,
      })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      setLooks(previous => previous?.map(item => item.id === data.id ? data : item))
    } catch (e) {
      setError(apiErrorMessage(e))
      try {
        const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId })
        setLooks(data ?? [])
      } catch {
        // 回执与重读都失败时，不再展示未经核实的旧选择。
        setLooks(undefined)
      }
    } finally {
      setSaving(false)
    }
  }
  return <>
    <Button onClick={() => setOpen(true)}>{t('定妆照')}</Button>
    <Modal title={<span className="break-all">{characterName} · {t(upload ? upload.target ? '追加图片' : '新建定妆照' : draft ? '编辑定妆照' : '定妆照')}</span>} open={open} onCancel={cancel}
      maskClosable={!upload && !draft} closable={!saving} keyboard={!saving}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      footer={draft ? <Space key="edit">
        <Button disabled={saving} onClick={cancel}>{t('取消编辑')}</Button>
        <Button type="primary" loading={saving} onClick={update}>{t('保存定妆照')}</Button>
      </Space> : upload ? <Space key="create">
        <Button disabled={saving} onClick={cancel}>{t(upload.target ? '取消追加' : '取消新建')}</Button>
        <Button type="primary" loading={saving} form={upload.id} htmlType="submit">{t('保存定妆照')}</Button>
      </Space> : <Space key="browse" wrap>
        <Button disabled={saving} onClick={cancel}>{t('返回档案照')}</Button>
        {selected && <Button disabled={saving} onClick={() => setDraft({ name: selected.name,
          ...Object.fromEntries(notes.map(([key]) => [key, selected[key]])),
        })}>{t('编辑定妆照')}</Button>}
        {selected && <Button disabled={saving} onClick={() => setUpload({ id: crypto.randomUUID(), target: selected })}>{t('追加图片')}</Button>}
        <Button type="primary" disabled={saving || !looks} onClick={() => {
          setUpload({ id: crypto.randomUUID() })
        }}>{t('新建定妆照')}</Button>
      </Space>}>
      {error && <Alert type="error" message={error} />}
      {draft ? <Space direction="vertical" className="w-full">
        <label>{t('套名')}<Input value={draft.name ?? ''} disabled={saving} maxLength={255}
          onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        {notes.map(([field, label]) => <label key={field}>{t(label)}
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} value={draft[field] ?? ''} maxLength={16000}
            disabled={saving} onChange={e => setDraft({ ...draft, [field]: e.target.value })} />
        </label>)}
      </Space> : upload ? <LookUploadForm characterId={characterId} views={views} target={upload.target}
        formId={upload.id} saving={saving} setSaving={setSaving} onSaved={data => {
          setLooks(previous => [data, ...(previous ?? []).filter(item => item.id !== data.id)])
          setSelectedId(data.id)
          setUpload(undefined)
        }} /> : !looks ? !error && <Spin /> : !selected ? t('暂无定妆照') :
        <section className="mb-3">
          <div className="mb-3 flex flex-wrap gap-2">
            {looks.map(look => <Button key={look.id} disabled={saving} autoInsertSpace={false} aria-pressed={look.id === selected.id}
              className="h-auto max-w-full whitespace-normal break-all"
              type={look.id === selected.id ? 'primary' : 'default'}
              onClick={() => setSelectedId(look.id)}>{look.name}</Button>)}
          </div>
          {selectionDisabled && <p>{t('对象设定尚未保存，请先保存再调整图片选择。')}</p>}
          <Image.PreviewGroup key={selected.id}>
            {selected.images.map((image, index) => {
              const label = t(views.find(([value]) => value === image.view_angle)?.[1] ?? image.view_angle)
              return <div key={image.id} role="group" aria-label={t('{{label}}图片 {{value2}}', { label, value2: index + 1 })}
                className="mb-3 flex flex-wrap items-center gap-2">
                <Image width={90} alt={selected.name} src={buildFileDownloadUrl(image.file_id)} />
                {label}
                {image.source === 'upload' && <Tag>{t('上传')}</Tag>}
                {image.is_primary ? <Tag>{t('主图')}</Tag> :
                  <Button disabled={saving || selectionDisabled} onClick={() => changeImage(image.id, 'primary')}>
                    {t('设为主图')}
                  </Button>}
                {image.is_view_default ? <Tag>{t('视角默认')}</Tag> :
                  <Button disabled={saving || selectionDisabled} onClick={() => changeImage(image.id, 'view-default')}>
                    {t('设为{{label}}默认图', { label })}
                  </Button>}
                <Popconfirm
                  title={<span className="break-all">{selected.name} · {t('{{label}}图片 {{value2}}', { label, value2: index + 1 })}</span>}
                  description={t(selected.images.length === 1
                    ? '移除最后一张图片后，这套造型将不可用。原件保留在项目文件中。'
                    : '仅从本套移除，缺失的默认图在同一视角内补选。原件保留在项目文件中。')}
                  okText={t('确认移除')} cancelText={t('取消')} cancelButtonProps={{ autoInsertSpace: false }}
                  okButtonProps={{ danger: true }} overlayStyle={{ maxWidth: 'min(320px, 90vw)' }}
                  disabled={saving || selectionDisabled} onConfirm={() => changeImage(image.id, 'remove')}>
                  <Button danger disabled={saving || selectionDisabled}>{t('移除图片')}</Button>
                </Popconfirm>
                {image.actual_actor ? <div className="break-all">
                  <div>{t('实际演员 · {{name}}', { name: image.actual_actor.name })}</div>
                  <Tag>{t(({ created: '设定创建', upload: '上传', library: '资产库导入', project: '项目转化' } as Record<string, string>)[image.actual_actor.origin] ?? '来源未提供')}</Tag>
                  <small>{image.actual_actor.id}</small>
                </div> : projectId && <DefaultActor projectId={projectId} actorId={null} disabled={saving}
                  onRecord={async actorId => {
                    const { data } = await StudioCharacterLooksService.recordCharacterLookActor({
                      characterId, lookId: selected.id, imageId: image.id, requestBody: { actor_id: actorId },
                    })
                    if (!data) throw new Error(t('结果不明，请用原请求重试'))
                    setLooks(previous => previous?.map(item => item.id !== selected.id ? item : {
                      ...item, images: item.images.map(member => member.id === data.id ? data : member),
                    }))
                  }} />}
              </div>
            })}
          </Image.PreviewGroup>
          <dl>{notes.map(([field, label]) => selected[field] && <div key={field} className="mt-2">
            <dt className="font-medium">{t(label)}</dt>
            <dd className="whitespace-pre-wrap break-all">{selected[field]}</dd>
          </div>)}</dl>
        </section>}
    </Modal>
  </>
}
