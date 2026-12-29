import { useEffect, useState } from 'react'
import { Button, Modal, Spin } from 'antd'
import { StudioFilesService, type FileBatchReceipt } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { FileDeletionProgress } from './FileDeletionProgress'

/** 只查本人原清单。未收到的项目不能借其他申请的删除进度推断成功。 */
export function FileBatchHistory({ projectId }: { projectId?: string }) {
  const uiText = useUiText()
  const [target, setTarget] = useState<{ id?: string; newer: string[] }>()
  const [receipt, setReceipt] = useState<FileBatchReceipt | null | 'error'>()
  useEffect(() => {
    if (!target) return
    const request = StudioFilesService.readFileBatch({ projectId, batchId: target.id })
    void request.then(({ data }) => {
      if (!request.isCancelled) setReceipt(data ?? null)
    }).catch(() => { if (!request.isCancelled) setReceipt('error') })
    return () => request.cancel()
  }, [target, projectId])
  function show(next?: typeof target) {
    setReceipt(undefined)
    setTarget(next)
  }
  return <>
    <Button onClick={() => show({ newer: [] })}>{uiText('查看删除申请')}</Button>
    <Modal open={!!target} title={uiText('删除申请')} onCancel={() => show()}
      footer={<>
        <Button disabled={!target?.newer.length} onClick={() => target && show({
          id: target.newer[target.newer.length - 1], newer: target.newer.slice(0, -1),
        })}>{uiText('较新申请')}</Button>
        <Button disabled={!receipt || receipt === 'error' || !receipt.older_batch_id}
          onClick={() => target && receipt && receipt !== 'error' && receipt.older_batch_id && show({
            id: receipt.older_batch_id, newer: [...target.newer, receipt.batch_id],
          })}>{uiText('更早申请')}</Button>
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
