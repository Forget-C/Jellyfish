import { useEffect } from 'react'

const draftName = (fileId: string) => 'jellyfish:file-draft:' + fileId

/** 共享锁只用于同源标签页提示，关闭页面自动释放，不登记服务端占用。 */
export function useFileDraft(choice: File | string | null | undefined) {
  useEffect(() => {
    if (typeof choice !== 'string' || !navigator.locks) return
    let release: () => void
    const lifetime = new Promise<void>(resolve => { release = resolve })
    void navigator.locks.request(draftName(choice), { mode: 'shared' }, () => lifetime).catch(() => {})
    return () => release()
  }, [choice])
}

export async function hasFileDraft(fileId: string) {
  const locks = await navigator.locks?.query()
  return locks?.held?.some(lock => lock.name === draftName(fileId))
}
