import { Alert } from 'antd'
import { chapterLocation } from '../directing/chapterNavigation'
import { useUiText } from '../../../uiText'
import { withoutRunTarget } from './navigation'
import { DeleteOutlined, SettingOutlined } from '@ant-design/icons'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { ChapterDestination } from './ChapterDestination'
import { CanvasSettingsDialog } from './CanvasSettingsDialog'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { GenerationCanvasWorkspace } from './GenerationCanvasWorkspace'
import { CanvasDeletionDialog } from './CanvasDeletionDialog'

/** 自由画布与章节画布使用同一编辑器，按路由区分归属及返回入口。 */
export function GenerationCanvasPage() {
  const { canvasId } = useParams()
  return <CanvasEditor key={canvasId} canvasId={canvasId} />
}

function CanvasEditor({ canvasId }: { canvasId?: string }) {
  const uiText = useUiText()
  const { projectId = '', chapterId } = useParams()
  const navigate = useNavigate()
  const { state } = useLocation()
  const [openedAsDraft] = useState(!projectId && state?.canvasDraft === true)
  const origin = chapterId && state?.planOrigin?.canvasId === canvasId ? state?.planOrigin : undefined
  const listSearch = typeof state?.canvasListSearch === 'string' ? state.canvasListSearch : ''
  const listLocation = chapterId ? (state?.dashboard ? `/projects/${encodeURIComponent(projectId)}?tab=dashboard` : chapterLocation(projectId)) + '&canvases=' + encodeURIComponent(chapterId) + '&focusCanvas=' + encodeURIComponent(canvasId ?? '')
    + (listSearch ? '&canvasSearch=' + encodeURIComponent(listSearch) : '') : { pathname: '/canvases', search: listSearch }
  const [search, setSearch] = useSearchParams()
  const [choosing, setChoosing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [error, setError] = useState('')
  return <GenerationCanvasWorkspace projectId={projectId} canvasId={canvasId || null} freeDraft={openedAsDraft}
    onCanvasRead={current => {
      if (state?.canvasDraft && current.revision >= 0) {
        // Update the draft marker without navigating away from the active assistant.
        const entry = window.history.state
        if (entry?.usr?.canvasDraft) {
          window.history.replaceState({ ...entry, usr: { ...entry.usr, canvasDraft: false } }, '')
        }
      }
    }}
    back={origin && chapterId ? { label: uiText('返回拍摄准备'), onClick: () => navigate(
      chapterLocation(projectId, chapterId) + '&prepare=' + encodeURIComponent(origin.id),
      { state: { returnPlan: origin.id, scope: origin.scope, designFocus: origin.designFocus } },
    ) } : { label: chapterId ? uiText("返回章节画布") : uiText("返回画布列表"), onClick: () => navigate(listLocation, { state: { scriptReturn: state?.scriptReturn } }) }} hostError={error}
    chapterId={chapterId} openCanvasDesign={!!chapterId && state?.openCanvasDesign === true}
    renderFeedback={current => chapterId && current?.source_changed && <Alert type="warning" message={uiText("章节原文已变化，画布仍使用创建时的原文。")} />}
    targetCard={search.get('card')} targetRun={search.get('run')} targetNode={search.get('node')} targetCheck={null} targetReport={null}
    onCloseRunHistory={() => setSearch(withoutRunTarget, { replace: true, state: window.history.state?.usr ?? state })}
    renderCanvasManagement={({ current, document, running, editable, saving, settingsBlocked, settingsPending, settingsDraft, clearSettingsDraft, settingsError, saveSettings, requestLeave, canEdit }, focusMenu, records) => <>
      <Button variant="quiet" icon={<SettingOutlined />} data-menu-close disabled={!document || !editable || saving || settingsBlocked || settingsPending}
        onClick={() => setSettingsOpen(true)}>{uiText("设置")}</Button>
      {chapterId && current?.document.fixed_source?.chapter_id === chapterId && !current.document.fixed_source.delivery && <>
        <Button variant="quiet" data-menu-close onClick={() => setChoosing(true)}>{uiText('继续拍摄创作')}</Button>
        <ChapterDestination open={choosing} projectId={projectId} chapterId={chapterId}
          close={() => setChoosing(false)} afterClose={focusMenu} />
      </>}
      {records}
      <Button variant="danger" icon={<DeleteOutlined />} data-menu-close
        disabled={!current || current.revision < 0 || running || !editable || saving || settingsBlocked || settingsPending} onClick={() => {
          void requestLeave().then(allowed => { if (allowed && canEdit()) setDeleting(true) })
        }}>{uiText("删除画布")}</Button>
      {(settingsOpen || settingsDraft) && document && <CanvasSettingsDialog key={canvasId} document={document} recoveredDraft={settingsDraft}
        blocked={settingsBlocked} pending={settingsPending} disabled={!editable} editorError={settingsError}
        onSave={saveSettings} onClose={() => { setSettingsOpen(false); clearSettingsDraft(); requestAnimationFrame(focusMenu) }} />}
      {deleting && canvasId && <CanvasDeletionDialog projectId={projectId} canvasId={canvasId} workbench
        canDelete={async () => !running && canEdit() && await requestLeave() && canEdit()}
        onClose={() => { setDeleting(false); requestAnimationFrame(focusMenu) }} onFailure={setError} onDeleted={() => navigate(listLocation, { replace: true })} />}
    </>} />
}
