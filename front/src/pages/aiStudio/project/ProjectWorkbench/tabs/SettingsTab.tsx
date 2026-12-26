import { useFileDraft } from '../../../files/fileDraft'
import { useUiText } from '../../../../../uiText'
import { useEffect, useState } from 'react'
import { Alert, Button, Form, Input, InputNumber, Select, Space, Switch, message } from 'antd'
import { type ProjectRead, type ProjectUpdate } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { ProjectVisualStyleAndStyleFields } from '../../ProjectVisualStyleAndStyleFields'
import { ProjectContentToolbar } from '../ProjectContentToolbar'
import { ProjectCoverField, type CoverDraft } from './ProjectCoverField'
import './project-settings.css'
import { useProjectStyleOptions } from '../../useProjectStyleOptions'

function settingsValues(project: ProjectRead): ProjectUpdate {
  return {
    name: project.name,
    description: project.description ?? '',
    visual_style: project.visual_style ?? '现实',
    creative_direction: project.creative_direction ?? '',
    directing_requirements: project.directing_requirements ?? '',
    cinematography_requirements: project.cinematography_requirements ?? '',
    art_requirements: project.art_requirements ?? '',
    performance_requirements: project.performance_requirements ?? '',
    sound_requirements: project.sound_requirements ?? '',
    editing_requirements: project.editing_requirements ?? '',
    style: project.style,
    seed: project.seed ?? 0,
    unify_style: project.unify_style ?? true,
    default_video_ratio: project.default_video_ratio ?? null,
  }
}

/** 保存现有项目配置，服务端返回值同时更新项目标题和表单基准。 */
export function SettingsTab({ project, saving, onSave }: {
  project: ProjectRead
  saving: boolean
  onSave: (values: ProjectUpdate, coverUpload?: File) => Promise<boolean>
}) {
  const uiText = useUiText()
  const [form] = Form.useForm<ProjectUpdate>()
  const { options, videoRatioOptions } = useProjectStyleOptions()
  const [error, setError] = useState('')
  const [cover, setCover] = useState<CoverDraft>()
  useFileDraft(cover)
  const saved = settingsValues(project)
  const values = Form.useWatch([], form)
  const dirty = cover !== undefined || (values && Object.entries(saved).some(([key, value]) =>
    (values[key as keyof ProjectUpdate] ?? null) !== (value ?? null)))

  useEffect(() => { form.setFieldsValue(settingsValues(project)) }, [form, project])

  async function save(values: ProjectUpdate) {
    if (!dirty || saving) return
    setError('')
    try {
      // Only submit edits so another tab's changes to untouched settings survive.
      const update: ProjectUpdate = Object.fromEntries(
        Object.entries({ ...values, default_video_ratio: values.default_video_ratio ?? null })
          .filter(([key, value]) => value !== saved[key as keyof ProjectUpdate]),
      )
      if (typeof cover === 'string' || cover === null) update.cover_file_id = cover
      if (await onSave(update, cover instanceof File ? cover : undefined)) {
        setCover(undefined)
        message.success(uiText("项目已更新"))
      }
    } catch (cause) {
      setError(apiErrorMessage(cause))
    }
  }

  function cancel() {
    setCover(undefined)
    form.resetFields()
    form.setFieldsValue(saved)
    setError('')
  }

  return (
    <>
      <ProjectContentToolbar><h1 className="app-page-title">{uiText("项目设置")}</h1></ProjectContentToolbar>
      <Form aria-label={uiText("项目设置表单")} form={form} layout="vertical" className="app-settings-form project-settings-form" initialValues={saved} onFinish={save} disabled={saving}>
        {error && <Alert type="error" showIcon message={error} className="mb-4" />}
        <section className="project-settings-group" aria-labelledby="project-settings-basic">
          <h2 id="project-settings-basic">{uiText("基本信息")}</h2>
          <div className="project-settings-basic-fields">
            <ProjectCoverField projectId={project.id} savedId={project.cover_file_id} draft={cover} disabled={saving} onChange={setCover} />
            <div>
              <Form.Item name="name" label={uiText("项目名称")} rules={[{ required: true, whitespace: true, message: uiText("请输入项目名称") }]}>
                <Input />
              </Form.Item>
              <Form.Item name="description" label={uiText("项目简介")}>
                <Input.TextArea rows={3} />
              </Form.Item>
            </div>
          </div>
        </section>
        <section className="project-settings-group" aria-labelledby="project-settings-generation">
        <h2 id="project-settings-generation">{uiText("生成默认设置")}</h2>
        <div className="project-settings-short-fields"><ProjectVisualStyleAndStyleFields form={form} options={options} /></div>
        <div className="project-settings-short-fields"><Form.Item name="seed" label={uiText("全局种子值")} rules={[{ required: true, type: 'integer', min: 0, message: uiText("请输入非负整数") }]} tooltip={uiText("固定种子可确保整部短剧视觉调性一致")}>
          <InputNumber min={0} className="w-full" />
        </Form.Item>
        <Form.Item name="default_video_ratio" label={uiText("默认视频比例")}>
          <Select allowClear placeholder={uiText("未设置时由模型/供应商决定")} options={videoRatioOptions} />
        </Form.Item>
        </div><div className="project-settings-switch-row">
          <div><span>{uiText("风格统一")}</span><p>{uiText("新拍摄方案默认采用项目视觉风格")}</p></div>
          <Form.Item name="unify_style" valuePropName="checked" noStyle><Switch aria-label={uiText("风格统一")} /></Form.Item>
        </div>
        </section>
        <section className="project-settings-group" aria-labelledby="project-settings-requirements">
          <h2 id="project-settings-requirements">{uiText("项目创作要求")}</h2>
          <Form.Item name="creative_direction" label={uiText("共同方向")}>
            <Input.TextArea rows={3} />
          </Form.Item>
          {([
            ["directing_requirements", uiText("导演要求")],
            ["cinematography_requirements", uiText("摄影要求")],
            ["art_requirements", uiText("美术要求")],
            ["performance_requirements", uiText("表演要求")],
            ["sound_requirements", uiText("声音要求")],
            ["editing_requirements", uiText("剪辑要求")],
          ] as const).map(([name, label]) => (
            <Form.Item key={name} name={name} label={label}>
              <Input.TextArea rows={2} />
            </Form.Item>
          ))}
        </section>
        <Space size={8} className="project-settings-actions">
          {dirty && <span role="status">{uiText("有未保存修改")}</span>}
          <Button disabled={!dirty || saving} onClick={cancel}>{uiText("取消")}</Button>
          <Button type="primary" htmlType="submit" disabled={!dirty || saving} loading={saving}>{uiText("保存")}</Button>
        </Space>
      </Form>
    </>
  )
}
