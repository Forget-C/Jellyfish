import { Button, Space } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, StudioChaptersService, type PlanEditorRead, type PlanEditorRequest } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 刷新只用于移交到新凭据。另一标签页即使复制了会话存储，也不沿用写凭据。 */
function previousToken(key: string | null) {
  try {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
    return key && navigation?.type === 'reload' ? sessionStorage.getItem(key) : undefined
  } catch { return undefined }
}

/** 新建由第一次 PUT 原子领取。断线、过期或被接管后只查询，不自动夺回。 */
export function usePlanEditor(chapterId: string, planId: string, draftKey: string | null, saved: boolean) {
  const t = useUiText()
  const key = draftKey && draftKey + 'editor'
  const [previous] = useState(() => previousToken(key))
  const [initial] = useState(() => crypto.randomUUID())
  const [editToken, setToken] = useState(initial)
  const [state, setState] = useState<PlanEditorRead>()
  const [failed, setFailed] = useState(false)
  const [denied, setDenied] = useState(false)
  const [claiming, setClaiming] = useState(false)
  const sequence = useRef(0)
  const acquiring = useRef(new Set<Promise<unknown>>())
  const request = useCallback((requestBody: PlanEditorRequest) =>
    StudioChaptersService.editShootingPlan({ chapterId, planId, requestBody }), [chapterId, planId])

  const check = useCallback(async (body: PlanEditorRequest) => {
    const id = ++sequence.current
    const pending = request(body)
    if (body.action === 'open' || body.action === 'takeover') acquiring.current.add(pending)
    try {
      const { data } = await pending
      if (!data || id !== sequence.current) return
      setState(data)
      setFailed(false)
      if (key && data.writable) {
        try { sessionStorage.setItem(key, body.edit_token) } catch { /* 刷新时需手动接管 */ }
      }
    } catch (cause) {
      if (id !== sequence.current) return
      setFailed(true)
      setDenied(cause instanceof ApiError && [403, 404].includes(cause.status))
    } finally {
      acquiring.current.delete(pending)
    }
  }, [request, key])

  useEffect(() => {
    if (!saved) return
    void check({ action: 'open', edit_token: initial, previous_token: previous })
  }, [saved, check, previous, initial])

  useEffect(() => {
    if (!saved || claiming || denied) return
    const timer = window.setInterval(() => void check({ action: 'renew', edit_token: editToken }), 3000)
    return () => window.clearInterval(timer)
  }, [saved, claiming, denied, check, editToken])

  const claim = async () => {
    setClaiming(true)
    const token = crypto.randomUUID()
    setToken(token)
    await check({ action: state?.version ? 'takeover' : 'open', expected: state?.version, edit_token: token })
    setClaiming(false)
  }
  const release = async () => {
    sequence.current++
    // 快速返回时领取可能已在服务端生效。等领取结束后再按本窗口凭据释放。
    if (saved && (!state || state.writable || acquiring.current.size)) {
      await Promise.allSettled(acquiring.current)
      try { await request({ action: 'release', edit_token: editToken }) } catch { /* 离线时由后端到期释放 */ }
    }
  }
  const writable = !saved || (!!state?.writable && !failed && !claiming)
  return {
    recheck: () => check({ action: 'renew', edit_token: editToken }),
    writable, editToken, release, paused: !writable && (failed || !!state),
    status: saved && <Space wrap role="status">
      {writable ? t('本窗口正在编辑') : denied ? t('当前无方案编辑权限')
        : failed ? t('无法确认编辑权，已暂停保存') : !state ? t('正在核对编辑权…')
        : state.owner ? t('其他窗口正在编辑') + ' · ' + state.owner : t('编辑权已到期，已暂停保存')}
      {!writable && !denied && (failed || state) && <Button loading={claiming} onClick={() => void claim()}>
        {state?.owner ? t('接管方案') : t('重新申请编辑')}
      </Button>}
    </Space>,
  }
}
