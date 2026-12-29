import { useEffect, useState } from 'react'
import { Button, Modal, Spin } from 'antd'
import { StudioFilesService, type FileBatchReceipt } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { FileDeletionProgress } from './FileDeletionProgress'

export function FileReviewLink({ id }: { id: string }) {
  const uiText = useUiText()
  return <a target="_blank" rel="noopener noreferrer" href={`/files?file=${encodeURIComponent(id)}`}>
    {uiText('重新核对影响')}
  </a>
}

function FileSpaceSummary({ receipt }: { receipt: FileBatchReceipt }) {
  const uiText = useUiText()
  const rows = Object.values(receipt.accounting)
  const completed = rows.filter(row => row.state === 'deleted')
  const count = (state: string) => rows.filter(row => row.state === state).length
  function sum(values: (number | null)[]) {
    let bytes = 0n
    let unknown = 0
    for (const value of values) {
      if (value !== null && Number.isSafeInteger(value) && value >= 0) bytes += BigInt(value)
      else unknown++
    }
    return { bytes: bytes.toString(), unknown }
  }
  const estimate = sum(rows.map(row => row.estimated_bytes))
  const originals = sum(completed.map(row => row.original_bytes))
  const thumbnails = sum(completed.map(row => row.thumbnail_bytes))
  return <div role="status">
    <div>{uiText('预计释放')} {estimate.bytes} B · {uiText('文件大小未知')} {estimate.unknown}</div>
    <div>{uiText('已受理')} {Object.values(receipt.results).filter(state => state === 'accepted').length}
      {' · '}{uiText('未受理')} {count('rejected')} · {uiText('待核实')} {count('unknown')}
      {' · '}{uiText('处理中')} {count('pending')} · {uiText('失败待重试')} {count('failed')}
      {' · '}{uiText('已完成')} {completed.length}</div>
    <div><span>{uiText('原件已释放')} {originals.bytes} B</span> · {uiText('大小未知')} {originals.unknown}</div>
    <div><span>{uiText('附属对象已释放')} {thumbnails.bytes} B</span> · {uiText('大小未知')} {thumbnails.unknown}</div>
    {uiText('预计值按确认时的原件计算。已释放仅计完成项中可核实的对象长度，共享对象只计一次。物理空间变化未知。')}
  </div>
}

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
          <FileSpaceSummary receipt={receipt} />
          <Button onClick={() => show({ id: receipt.batch_id, newer: target?.newer ?? [] })}>{uiText('刷新统计')}</Button>
          {Object.entries(receipt.results).map(([id, status]) => <article key={id}>
            <div>{uiText(status === 'accepted' ? '已受理' : status === 'rejected' ? '未受理' : '待核实')} · #{id}</div>
            {status === 'rejected' && <FileReviewLink id={id} />}
            {status === 'accepted' && <FileDeletionProgress fileId={id} />}
          </article>)}
        </div>}
    </Modal>
  </>
}
