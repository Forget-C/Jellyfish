import { Alert, Button, Input, Radio, Space } from 'antd'
import { useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioStoryIdentitiesService as story, type CandidatePage, type StoryIdentity, type StoryRole } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { StoryUndo } from '../../project/ProjectWorkbench/tabs/StoryUndo'
import { StoryMerge } from '../../project/ProjectWorkbench/tabs/StoryMerge'
import { StorySplits } from '../../project/ProjectWorkbench/tabs/StorySplits'
import catalog from '../../storyFields.json'

/** 按需读取项目资料。只提交手选的稳定编号，不用称谓反推当前所指。 */
export function ProjectIdentityLink({ projectId, target, stage, hasRoles, disabled, confirm }: {
  projectId: string
  target?: string
  hasRoles: boolean
  stage?: { id?: string; decision?: string }
  disabled: boolean
  confirm: (person: StoryIdentity, roleId?: string) => Promise<void>
}) {
  const t = useUiText()
  const [changed, setChanged] = useState(false)
  const [correct, setCorrect] = useState(false)
  const [name, setName] = useState('')
  const [page, setPage] = useState<CandidatePage>()
  const [chosen, setChosen] = useState<StoryIdentity>()
  const [roleId, setRoleId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const describe = ({ attributes, id }: StoryIdentity) => [
    attributes.display_name, t(catalog.kinds[attributes.kind as keyof typeof catalog.kinds] ?? '待定'),
    attributes.identification, attributes.summary, id,
  ].filter(Boolean).join(' · ')
  const search = async (cursor?: string) => {
    setBusy(true)
    setPage(undefined)
    setRoleId(undefined)
    setChosen(undefined)
    setError('')
    try {
      if (target && !correct) {
        const { data } = await story.getStoryIdentity({ projectId, identityId: target })
        if (!data || data.removed || data.merged_into) throw new Error(t('项目对应需要重新核对'))
        setChosen(data)
      } else {
        const { data } = await story.searchStoryIdentities({ projectId, requestBody: {
          queries: [{ name: name.trim() || undefined, cursor }],
        } })
        if (!data) throw new Error(t('读取失败'))
        setPage(data.pages[0])
        if (!data.pages[0]?.items?.length) setError(t(data.empty ? '尚无故事身份' : '未找到匹配身份'))
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const roles = chosen?.roles?.filter(role => role.identity_id === target && role.confirmation === 'confirmed') ?? []
  const current = roles.find(role => role.id === stage?.id && role.decision_id === stage?.decision)
  const describeRole = (role: StoryRole) => [
    role.name, role.stage, role.identification, role.plot_scope, role.traits?.join('、'), role.evidence,
  ].filter(Boolean).join(' · ')
  return <Space direction="vertical">
    {target && !stage && <Button disabled={disabled || busy} onClick={() => {
      setCorrect(!correct)
      setChosen(undefined)
      setPage(undefined)
      setError('')
    }}>{t(correct ? '取消改派' : '改派本章身份')}</Button>}
    {target && !correct ? <>
      <Button disabled={disabled} loading={busy} onClick={() => void search()}>{t('查看关联身份')}</Button>
      {chosen && <>
        <span>{describe(chosen)}</span>
        {!stage && !changed && <Space wrap>
          <StoryUndo projectId={projectId} disabled={disabled} refresh={() => setChanged(true)} />
          <StoryMerge current={chosen} disabled={disabled} definitions={catalog.fields} saved={() => setChanged(true)} />
          <StorySplits identity={chosen} dirty={disabled} definitions={catalog.fields} refresh={() => setChanged(true)} />
        </Space>}
        {changed && <Alert type="warning" message={t('项目对应已调整，请重新打开章节核对当前版本')} />}
        {!stage && <span>{t(hasRoles ? '请分别查看本章故事角色' : chosen.roles?.length ? '阶段未定' : '隐含默认角色')}</span>}
        {stage && (stage.id ? <span>{current
          ? t('已关联故事角色') + ' · ' + describeRole(current)
          : t('项目对应需要重新核对')}</span> : <>
          <span>{t('阶段未定')}</span>
          <Radio.Group disabled={disabled || busy} value={roleId} onChange={event => setRoleId(event.target.value)}>
            <Space direction="vertical">{roles.map(role =>
              <Radio key={role.id} value={role.id}>{describeRole(role)}</Radio>)}</Space>
          </Radio.Group>
          {roleId && <Button disabled={disabled || busy} onClick={() => void confirm(chosen, roleId)}>
            {t('确认角色关联到草稿')}
          </Button>}
        </>)}
      </>}
    </> : <>
      <Space wrap>
        <Input disabled={disabled || busy} placeholder={t('姓名或称谓')} value={name}
          onChange={event => { setName(event.target.value); setChosen(undefined); setPage(undefined); setError('') }} />
        <Button disabled={disabled} loading={busy} onClick={() => void search()}>{t('查找项目身份')}</Button>
      </Space>
      {page && <>
        <Radio.Group disabled={disabled || busy} value={chosen?.id}
          onChange={event => setChosen(page.items?.find(item => item.id === event.target.value))}>
          <Space direction="vertical">{page.items?.map(item =>
            <Radio key={item.id} value={item.id}>{describe(item)}</Radio>)}</Space>
        </Radio.Group>
        <Space wrap>
          {page.previous_cursor && <Button disabled={disabled || busy} onClick={() => void search(page.previous_cursor!)}>{t('上一页')}</Button>}
          {page.next_cursor && <Button disabled={disabled || busy} onClick={() => void search(page.next_cursor!)}>{t('下一页')}</Button>}
          {chosen && <Button disabled={disabled || busy || chosen.id === target} onClick={() => void confirm(chosen)}>{t(correct ? '预览改派' : '确认关联到草稿')}</Button>}
        </Space>
        <span>{t(correct ? '保存时会撤回原身份受影响的本章出处。请先核对。' : '保存章节后关联生效，不同时确认本章或修改项目设定。')}</span>
      </>}
    </>}
    {error && <Alert type="warning" message={error} />}
  </Space>
}
