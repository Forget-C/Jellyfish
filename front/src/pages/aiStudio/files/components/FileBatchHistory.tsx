import { useEffect, useState } from 'react'
import { Button, Modal, Spin } from 'antd'
import { StudioFilesService, type FileBatchReceipt } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { FileDeletionProgress } from './FileDeletionProgress'

/** 只查本人原清单。未收到的项目不能借其他申请的删除进度推断成功。 */
export function FileBatchHistory({ projectId }: { projectId?: string }) {
  const uiText = useUiText()
  const [offset, setOffset] = useState<number>()
  const [receipt, setReceipt] = useState<FileBatchReceipt | null | 'error'>()
  useEffect(() => {
    if (offset === undefined) return
    const request = StudioFilesService.readFileBatch({ projectId, offset })
    void request.then(({ data }) => {
      if (!request.isCancelled) setReceipt(data ?? null)
    }).catch(() => { if (!request.isCancelled) setReceipt('error') })
    return () => request.cancel()
  }, [offset, projectId])
  function show(index?: number) {
    setReceipt(undefined)
    setOffset(index)
  }
  return <>
    <Button onClick={() => show(0)}>{uiText('查看删除申请')}</Button>
    <Modal open={offset !== undefined} title={uiText('删除申请')} onCancel={() => show()}
      footer={<>
        <Button disabled={!offset} onClick={() => show((offset ?? 0) - 1)}>{uiText('较新申请')}</Button>
        <Button disabled={!receipt || receipt === 'error'} onClick={() => show((offset ?? 0) + 1)}>{uiText('更早申请')}</Button>
        <Button onClick={() => show()}>{uiText('关闭')}</Button>
      </>}>
      {receipt === undefined ? <Spin /> : receipt === 'error' ? uiText('无法读取删除申请')
        : !receipt ? uiText('暂无删除申请') : <div style={{ maxHeight: '55vh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
          <p>#{receipt.batch_id}</p>
          {Object.entries(receipt.results).map(([id, status]) => <article key={id}>
            <div>{uiText(status === 'accepted' ? '已受理' : status === 'rejected' ? '未受理' : '待核实')} · #{id}</div>
            {status === 'accepted' && <FileDeletionProgress fileId={id} />}
          </article>)}
        </div>}
    </Modal>
  </>
}
