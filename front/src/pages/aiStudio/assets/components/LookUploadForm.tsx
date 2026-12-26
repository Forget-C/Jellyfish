import { useEffect, useImperativeHandle, useLayoutEffect, useState, type Ref } from 'react'
import { Alert, Button, Image, Input, Radio, Space, Tag } from 'antd'
import { useUiText } from '../../../../uiText'
import { StudioCharacterLooksService, type AssetViewAngle, type CharacterLookRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { FileLibraryImagePicker } from './FileLibraryImagePicker'
import { buildFileDownloadUrl } from '../utils'
import { DefaultActor } from './DefaultActor'

type Row = {
  actorId?: string | null
  id: string
  file: File | { name: string; fileId: string }
  angle: AssetViewAngle | 'UNKNOWN'
  uploadId?: string
  uploading?: boolean
  error?: string
}

function Thumbnail({ file }: { file: File }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const src = URL.createObjectURL(file)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [file])
  return <Image width={76} alt={file.name} src={url} />
}

/** 单图新建仍可直接提交。批量上传按行更新，确认时始终取画面中的顺序。 */
export function LookUploadForm({ projectId, characterId, views, target, formId, saving, setSaving, onSaved, onDirty, saveRef }: {
  onDirty: (dirty: boolean) => void
  saveRef: Ref<() => Promise<boolean>>
  projectId?: string
  characterId: string
  views: ReadonlyArray<readonly [AssetViewAngle, string]>
  target?: CharacterLookRead
  formId: string
  saving: boolean
  setSaving: (saving: boolean) => void
  onSaved: (look: CharacterLookRead) => void
}) {
  const t = useUiText()
  const [picking, setPicking] = useState(false)
  const [name, setName] = useState('')
  const [angle, setAngle] = useState<Row['angle']>('FRONT')
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState('')
  const update = (id: string, fields: Partial<Row>) => setRows(previous =>
    previous.map(row => row.id === id ? { ...row, ...fields } : row))
  const upload = async (row: Row) => {
    if ('fileId' in row.file) return
    setError('')
    update(row.id, { uploading: true, error: undefined })
    try {
      const { data } = await StudioCharacterLooksService.stageCharacterLookUpload({
        characterId, formData: { file: row.file as unknown as string },
      })
      if (!data) throw new Error(t('上传未返回图片'))
      update(row.id, { uploading: false, uploadId: data })
    } catch (e) {
      update(row.id, { uploading: false, error: apiErrorMessage(e) })
    }
  }
  const add = (files: File[]) => {
    if (!files.length) return
    setError('')
    const additions: Row[] = files.map(file => ({ id: crypto.randomUUID(), file, angle }))
    // 单图直接保存失败后，重新选图沿用该行角度。
    if (!target && rows.length === 1 && rows[0].error && files.length === 1 && !rows[0].uploadId) {
      setRows([{ ...additions[0], angle: rows[0].angle }])
      return
    }
    enqueue(additions)
  }
  const enqueue = (additions: Row[]) => {
    const next = [...rows, ...additions]
    setRows(next)
    if (target || next.length > 1) {
      next.filter(row => !row.uploadId && !row.uploading && !row.error).forEach(row => void upload(row))
    }
  }
  const dirty = !!name.trim() || rows.length > 0 || angle !== 'FRONT'
  useLayoutEffect(() => onDirty(dirty), [onDirty, dirty])
  const submit = async () => {
    if (saving) return false
    const invalid = !target && !name.trim() ? t('请输入套名')
      : !rows.length ? t('请上传定妆照图片')
      : rows.some(row => row.uploading) ? t('上传中')
      : rows.some(row => row.error) ? t('请重试或移除上传失败的图片') : ''
    if (invalid) { setError(invalid); return false }
    setSaving(true)
    setError('')
    try {
      const images = rows.map(row => ({ upload_id: row.uploadId!, file_id: 'fileId' in row.file ? row.file.fileId : undefined,
        view_angle: row.angle, actual_actor_id: row.actorId }))
      const first = rows[0]
      const { data } = target
        ? await StudioCharacterLooksService.appendCharacterLookUploads({
          characterId, lookId: target.id, requestBody: { images },
        })
        : first.uploadId
          ? await StudioCharacterLooksService.confirmCharacterLookUploads({
            characterId, requestBody: { name, request_id: formId, images },
          })
          : await StudioCharacterLooksService.createCharacterLook({
            characterId, formData: { request_id: formId, file: first.file as unknown as string, name, view_angle: first.angle },
          })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      onSaved(data)
      return true
    } catch (e) {
      if (!target && rows.length === 1 && !rows[0].uploadId) {
        update(rows[0].id, { error: apiErrorMessage(e) })
      } else {
        setError(apiErrorMessage(e))
      }
      return false
    } finally {
      setSaving(false)
    }
  }
  useImperativeHandle(saveRef, () => submit)
  const radios = (row?: Row) => <Radio.Group value={row?.angle ?? angle} disabled={saving}
    onChange={e => row ? update(row.id, { angle: e.target.value }) : setAngle(e.target.value)}>
    {views.map(([value, label]) => <Radio key={value} value={value}>{t(label)}</Radio>)}
    <Radio value="RIGHT">{t('右侧')}</Radio>
    <Radio value="UNKNOWN">{t('角度未定')}</Radio>
  </Radio.Group>
  return <form id={formId} onSubmit={event => { event.preventDefault(); void submit() }}>
    <Space direction="vertical" className="w-full">
      {target ? <strong className="break-all">{target.name}</strong> :
        <label>{t('套名')}<Input value={name} disabled={saving} maxLength={255} onChange={e => setName(e.target.value)} /></label>}
      {!rows.length && radios()}
      <label>{t('上传图片')}<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif"
        className="block max-w-full" disabled={saving} onChange={e => {
          add(Array.from(e.target.files ?? []))
          e.target.value = ''
        }} /></label>
      {projectId && <Button disabled={saving} onClick={() => setPicking(!picking)}>
        {t(picking ? '取消选择' : '从文件管理选择')}
      </Button>}
      {projectId && picking && <div onKeyDown={e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault() }}>
        <FileLibraryImagePicker projectId={projectId} currentScopeOnly disabled={saving} onSelect={(fileId, fileName) => {
          const id = crypto.randomUUID()
          setError('')
          enqueue([{ id, uploadId: id, file: { fileId, name: fileName }, angle }])
          setPicking(false)
        }} />
      </div>}
      {error && <Alert type="error" message={error} />}
      {rows.map((row, index) => <fieldset key={row.id} className="min-w-0">
        <legend className="break-all">{index + 1}. {row.file.name}</legend>
        <Space wrap>
          {'fileId' in row.file
            ? <><Image width={76} alt={row.file.name} src={buildFileDownloadUrl(row.file.fileId)} /><Tag>{t('文件管理')}</Tag></>
            : <Thumbnail file={row.file} />}
          {!('fileId' in row.file) && <Tag>{t(row.error ? '上传失败' : row.uploading ? '上传中' : row.uploadId ? '已上传，尚未应用' : '待上传')}</Tag>}
          {row.error && <Button disabled={saving} onClick={() => void upload(row)}>{t('重试上传')}</Button>}
          <Button disabled={saving || row.uploading} onClick={() => {
            setError('')
            setRows(previous => previous.filter(item => item.id !== row.id))
          }}>{t('移除')}</Button>
        </Space>
        {row.error && <Alert type="error" message={row.error} />}
        {radios(row)}
        {projectId && <DefaultActor batch projectId={projectId} actorId={row.actorId ?? null}
          disabled={saving || !!row.error} onSaved={actorId => {
            update(row.id, { actorId })
            if (actorId && !row.uploadId && !row.uploading) void upload(row)
          }} />}
      </fieldset>)}
    </Space>
  </form>
}
