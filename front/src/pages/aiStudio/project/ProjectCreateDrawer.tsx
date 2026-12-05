import { useUiText } from '../../../uiText'
import { useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Alert, Button, Form, Input, InputNumber, Select, Switch, message } from 'antd'
import { StudioNovelsService, StudioProjectsService, type ProjectCreate } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { DrawerDiscardDialog } from '../../../components/layout/DrawerDiscardDialog'
import { ResourceEditorFrame } from '../assets/components/ResourceEditorFrame'
import { ProjectVisualStyleAndStyleFields } from './ProjectVisualStyleAndStyleFields'
import { NovelImportField, useNovelImport } from './NovelImportField'
import type { useProjectStyleOptions } from './useProjectStyleOptions'
import '../assets/components/resourceEditor.css'
import './ProjectWorkbench/tabs/project-settings.css'

type Fields = Omit<ProjectCreate, 'id' | 'stats' | 'progress'>

export function ProjectCreateDrawer({ styleOptions, onClose }: {
  styleOptions: ReturnType<typeof useProjectStyleOptions>
  onClose: () => void
}) {
  const uiText = useUiText()
  const [form] = Form.useForm<Fields>()
  const { options, defaultVisualStyle, getDefaultStyle, videoRatioOptions, defaultVideoRatio } = styleOptions
  const [defaults] = useState(() => ({
    visual_style: defaultVisualStyle,
    style: getDefaultStyle(defaultVisualStyle),
    seed: Math.floor(Math.random() * 99999),
    unify_style: true,
    default_video_ratio: defaultVideoRatio,
  }))
  const novel = useNovelImport()
  const [discardOpen, setDiscardOpen] = useState(false)
  const pending = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [createdId, setCreatedId] = useState('')

  function requestClose() {
    if (pending.current) return
    const baseline: Record<string, unknown> = defaults
    const changed = Boolean(novel.source) || Object.entries(form.getFieldsValue()).some(([key, value]) =>
      (value ?? '') !== (baseline[key] ?? ''))
    if (!changed) onClose()
    else setDiscardOpen(true)
  }

  async function create(values: Fields) {
    if (pending.current) return
    pending.current = true
    setSaving(true)
    setError('')
    try {
      const id = globalThis.crypto?.randomUUID?.() ?? `p_${Date.now()}_${Math.random().toString(16).slice(2)}`
      const project: ProjectCreate = {
        ...values, id, description: values.description ?? '',
        default_video_ratio: values.default_video_ratio || null, progress: 0,
      }

      // 带小说时一次请求建好项目与全部章节，避免"建完立刻导入"踩到提交窗口。
      if (novel.source) {
        const { data } = await StudioNovelsService.importNovelApiV1StudioNovelsImportPost({
          requestBody: { text: novel.source.text, project: project as ProjectCreate },
        })
        const projectId = data?.project_id
        if (!projectId) throw new Error(uiText("导入失败"))
        message.success(uiText("已导入 {{count}} 章", { count: data.imported }))
        setCreatedId(projectId)
        return
      }

      const { data } = await StudioProjectsService.createProjectApiV1StudioProjectsPost({ requestBody: project })
      if (!data?.id) throw new Error(uiText("创建项目失败"))
      message.success(uiText("项目创建成功"))
      setCreatedId(data.id)
    } catch (cause) {
      setError(apiErrorMessage(cause))
      pending.current = false
      setSaving(false)
    }
  }

  if (createdId) return <Navigate to={`/projects/${createdId}`} />
  return (
    <ResourceEditorFrame id="project-create-drawer" className="settings-create-drawer" open drawer drawerWidth={720}
      title={uiText("新建短剧项目")} backLabel={uiText("返回")} onClose={requestClose}
      actions={<Button type="primary" htmlType="submit" form="project-create-form" loading={saving}>{uiText("创建并进入")}</Button>}>
      <DrawerDiscardDialog open={discardOpen} drawerId="project-create-drawer"
        onContinue={() => setDiscardOpen(false)} onDiscard={onClose} />
      <Form id="project-create-form" className="app-settings-form project-settings-form" form={form}
        layout="vertical" initialValues={defaults} onFinish={create} disabled={saving} scrollToFirstError>
        {error && <Alert type="error" showIcon message={error} />}
        <section className="project-settings-group" aria-labelledby="project-create-basic">
          <h2 id="project-create-basic">{uiText("基本信息")}</h2>
          <Form.Item name="name" label={uiText("项目名称")} rules={[{ required: true, whitespace: true, message: uiText("请输入项目名称") }]}>
            <Input placeholder={uiText("例如：现实都市爱情短剧")} />
          </Form.Item>
          <Form.Item name="description" label={uiText("项目简介（选填）")}>
            <Input.TextArea rows={3} placeholder={uiText("项目简介与风格说明，建议 80–120 字")} />
          </Form.Item>
        </section>
        <section className="project-settings-group" aria-labelledby="project-create-generation">
          <h2 id="project-create-generation">{uiText("生成默认设置")}</h2>
          <div className="project-settings-short-fields">
            <ProjectVisualStyleAndStyleFields form={form} options={options} />
          </div>
          <div className="project-settings-short-fields">
            <Form.Item name="seed" label={uiText("全局种子值")} tooltip={uiText("固定种子可确保整部短剧视觉调性一致")}>
              <InputNumber min={0} className="w-full" />
            </Form.Item>
            <Form.Item name="default_video_ratio" label={uiText("默认视频比例")}>
              <Select allowClear placeholder={uiText("未设置时由模型/供应商决定")} options={videoRatioOptions} />
            </Form.Item>
          </div>
          <div className="project-settings-switch-row">
            <div><span>{uiText("风格统一")}</span><p>{uiText("所有章节继承项目风格")}</p></div>
            <Form.Item name="unify_style" valuePropName="checked" noStyle><Switch aria-label={uiText("风格统一")} /></Form.Item>
          </div>
        </section>
        <NovelImportField novel={novel} />
      </Form>
    </ResourceEditorFrame>
  )
}
