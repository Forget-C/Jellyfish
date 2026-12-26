import { useCallback, useEffect, useState } from 'react'
import { useUiText } from '../../../../uiText'
import { StudioFilesService, type FileRead } from '../../../../services/generated'

/** 资料库与已采用参考分开；列表返回时保留期间上传的文件。 */
export function useExperimentLibrary(kind: 'image' | 'video') {
  const [files, setFiles] = useState<FileRead[]>([])
  const [libraryState, setLibraryState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const loadLibrary = useCallback(async () => {
    setLibraryState('loading')
    try {
      const response = await StudioFilesService.listFilesApiApiV1StudioFilesGet({ page: 1, pageSize: 100, order: 'updated_at', isDesc: true })
      const media = (response.data?.items ?? []).filter(file => file.type === 'image' || kind === 'video' && file.type === 'video')
      setFiles(current => [...new Map([...media, ...current].map(file => [file.id, file])).values()])
      setLibraryState('ready')
    } catch {
      setLibraryState('failed')
    }
  }, [kind])
  useEffect(() => { void loadLibrary() }, [loadLibrary])
  const onUploaded = useCallback((file: FileRead) => {
    setFiles(current => [file, ...current.filter(item => item.id !== file.id)])
  }, [])
  return { files, libraryState, loadLibrary, onUploaded }
}

/** 资料库仅加载第一页。按原身份核实回填中未列出的素材，保留不可用槽位供移除。 */
export function useReferenceName(files: FileRead[], ids: string[]) {
  const uiText = useUiText()
  const [details, setDetails] = useState(new Map<string, string | null>())
  useEffect(() => {
    const requests = [...new Set(ids)].filter(id => !files.some(file => file.id === id))
      .map(fileId => {
        const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
        void request.then(({ data }) => {
          if (!request.isCancelled) {
            const name = data?.id === fileId && !data.deleted ? data.name : null
            setDetails(current => new Map(current).set(fileId, name))
          }
        }).catch(() => {
          if (!request.isCancelled) setDetails(current => new Map(current).set(fileId, null))
        })
        return request
      })
    return () => requests.forEach(request => request.cancel())
  }, [files, ids])
  return (id: string) => {
    const file = files.find(item => item.id === id)
    if (file) return file.deleted ? uiText("文件不可用") : file.name
    return details.has(id) ? details.get(id) ?? uiText("文件不可用") : id
  }
}
