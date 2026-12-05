import { useState } from 'react'
import { Alert, Button, Tag, Typography, Upload } from 'antd'
import { InboxOutlined } from '@ant-design/icons'
import { StudioNovelsService, type NovelPreviewRead } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import './NovelImportField.css'

/** 单本小说的体积上限。整本网文通常在 10MB 以内，超过多半是选错了文件。 */
const MAX_BYTES = 30 * 1024 * 1024

/**
 * 解码上传的小说文本。
 *
 * 中文网文大量是 GBK/GB18030 编码，直接按 UTF-8 读会得到乱码。
 * 浏览器内置 gb18030 解码器，所以先按 UTF-8 严格解码，失败再回退，
 * 不需要把编码判断放到后端。
 */
function decodeNovel(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes)
    } catch {
      return new TextDecoder('utf-8').decode(bytes)
    }
  }
}

export type NovelSource = {
  fileName: string
  text: string
  preview: NovelPreviewRead
}

export function useNovelImport() {
  const uiText = useUiText()
  const [parsing, setParsing] = useState(false)
  const [error, setError] = useState('')
  const [source, setSource] = useState<NovelSource | null>(null)

  async function load(file: File) {
    setError('')
    if (file.size > MAX_BYTES) {
      setError(uiText("文件超过 30MB，请确认选中了正确的小说文件"))
      return
    }
    setParsing(true)
    try {
      const text = decodeNovel(await file.arrayBuffer())
      if (!text.trim()) throw new Error(uiText("文件内容为空"))
      const { data } = await StudioNovelsService.previewNovelApiV1StudioNovelsPreviewPost({
        requestBody: { text },
      })
      if (!data) throw new Error(uiText("解析失败"))
      setSource({ fileName: file.name, text, preview: data })
      if (data.chapter_count === 0) setError(uiText("没有解析出章节，请确认文件是纯文本小说"))
    } catch (cause) {
      setSource(null)
      setError(apiErrorMessage(cause))
    } finally {
      setParsing(false)
    }
  }

  function clear() {
    setSource(null)
    setError('')
  }

  return { parsing, error, source, load, clear, setError }
}

export function NovelImportField({ novel }: { novel: ReturnType<typeof useNovelImport> }) {
  const uiText = useUiText()
  const { parsing, error, source, load, clear } = novel

  async function beforeUpload(file: File) {
    await load(file)
    // 交给我们自己发请求，绕开 antd 的默认上传行为
    return Upload.LIST_IGNORE
  }

  return (
    <section className="project-settings-group" aria-labelledby="project-create-novel">
      <h2 id="project-create-novel">{uiText("小说原文（选填）")}</h2>
      <p className="novel-import-hint">
        {uiText("上传整本 txt，自动按「第X章」切分并逐章建立。不传则先建空项目，之后手动添加章节。")}
      </p>

      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />}

      {!source && (
        <Upload.Dragger accept=".txt,text/plain" maxCount={1} showUploadList={false}
          disabled={parsing} beforeUpload={beforeUpload}>
          <p className="ant-upload-drag-icon"><InboxOutlined /></p>
          <p className="ant-upload-text">
            {parsing ? uiText("正在解析章节…") : uiText("点击或拖拽小说 txt 到此处")}
          </p>
          <p className="ant-upload-hint">{uiText("支持 UTF-8 与 GBK 编码，最大 30MB")}</p>
        </Upload.Dragger>
      )}

      {source && (
        <div className="novel-import-result">
          <div className="novel-import-summary">
            <Typography.Text strong>{source.fileName}</Typography.Text>
            <span>
              <Tag color="blue">{uiText("{{count}} 章", { count: source.preview.chapter_count })}</Tag>
              <Tag>{uiText("{{count}} 字", { count: source.preview.total_characters })}</Tag>
              {source.preview.strategy === 'uniform' && (
                <Tag color="orange">{uiText("未识别到章节标题，按行均分")}</Tag>
              )}
            </span>
            <Button size="small" onClick={clear}>{uiText("重新选择")}</Button>
          </div>
          <ul className="novel-import-chapters">
            {source.preview.chapters.slice(0, 5).map((chapter) => (
              <li key={chapter.index}>
                <span className="novel-import-index">{chapter.index}</span>
                <span className="novel-import-title">{chapter.title}</span>
                <span className="novel-import-chars">{uiText("{{count}} 字", { count: chapter.characters })}</span>
              </li>
            ))}
          </ul>
          {source.preview.chapter_count > 5 && (
            <Typography.Text type="secondary">
              {uiText("仅显示前 5 章，导入时将写入全部 {{count}} 章", { count: source.preview.chapter_count })}
            </Typography.Text>
          )}
        </div>
      )}
    </section>
  )
}