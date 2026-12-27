import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal, WorkbenchDialogActions } from '../../../components/workbench/WorkbenchModal'
import { useUiText } from '../../../uiText'
import { chapterLocation } from '../directing/chapterNavigation'

/** 在提交会话和附件前澄清目的地。另建方案只传章节位置。 */
export function ChapterDestination({ open, projectId, chapterId, close, afterClose, onCurrent }: {
  open: boolean
  projectId: string
  chapterId: string
  close: () => void
  afterClose?: () => void
  onCurrent?: () => void
}) {
  const uiText = useUiText()
  return <WorkbenchModal title={uiText('继续拍摄创作')} open={open} width={520}
    onCancel={close} afterClose={afterClose}
    footer={<WorkbenchDialogActions secondary={
      <Button onClick={onCurrent ?? close}>{uiText('在当前画布补充')}</Button>
    }>
      <Button variant="primary" href={chapterLocation(projectId, chapterId) + '&prepare=new'}
        target="_blank" rel="noreferrer" onClick={close}>{uiText('另建正式拍摄方案')}</Button>
    </WorkbenchDialogActions>}>
    <p>{uiText('在这里添加卡片或试拍，成果只保留在当前画布。')}</p>
    <p>{uiText('另建方案将在新画布交付。新标签页会核对本章正式剧本和身份，不会迁移当前画布的资料、任务或选片。')}</p>
  </WorkbenchModal>
}
