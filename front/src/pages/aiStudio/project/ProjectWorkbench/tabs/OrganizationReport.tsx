import { Button, Space } from 'antd'
import { useState } from 'react'
import type { DraftRead, OrganizationReport } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

export function OrganizationSummary({ report, draft, close, inspect }: {
  report: OrganizationReport; draft: DraftRead; close: () => void; inspect: (id: string) => void
}) {
  const uiText = useUiText()
  const [filter, setFilter] = useState('all')
  const labels: Record<string, string> = {
    protected: uiText("人工保护"), invalid: uiText("来源失效"), expired: uiText("已过期"),
    ambiguous: uiText("待匹配"), conflict: uiText("归属冲突"), unrelated: uiText("无可靠关联"),
    existing: uiText("关系完整"), changed: uiText("自动调整"), suggestion: uiText("建议"),
  }
  const scenes = new Map(draft.scenes.map(scene => [scene.id, scene.title]))
  const count = (key: string) => report.entries.filter(item => item.reason === key).length
  const options = [['all', uiText("全部")], ['changed', uiText("本次变化")], ['suggestion', uiText("建议")],
    ['ambiguous', uiText("待匹配")], ['skipped', uiText("未能应用")]]
  const rows = report.entries.filter(item => filter === 'all' || item.reason === filter ||
    (filter === 'skipped' && (item.stale || !['existing', 'changed'].includes(item.reason))))
  return <section className="app-workspace-scroll storyboard-cross-scene" aria-label={uiText("最近整理报告")}
    style={{ overflowWrap: 'anywhere', paddingBlock: 16 }}>
    <Space wrap><strong>{uiText("最近整理报告")}</strong><Button onClick={close}>{uiText("返回对象")}</Button></Space>
    <p>{new Date(report.finished).toLocaleString()} · {uiText(report.scope === 'failed' ? "模型异常" : report.scope === 'filtered' ? "当前筛选" : report.scope === 'custom' ? "自选对象" : report.scope === 'all' ? "全场对象" : "批量提取")}</p>
    <p>{[...new Set(report.entries.map(item => scenes.get(item.scene)))].join('、')}</p>
    <p>{uiText("参与对象")} {report.entries.length} · {uiText("{{before}} 组 → {{after}} 组", { before: report.before, after: report.after })}</p>
    <p>{uiText("跨场复用")} {report.reused} · {uiText("独立保留")} {report.independent} · {labels.changed} {count('changed')}
      {' · '}{labels.suggestion} {count('suggestion')} · {labels.ambiguous} {count('ambiguous')}</p>
    <Space wrap>{options.map(([key, label]) => <Button key={key} size="small" aria-pressed={filter === key}
      type={filter === key ? 'primary' : 'default'} onClick={() => setFilter(key)}>{label}</Button>)}</Space>
    {rows.map(item => <article key={item.id} style={{ paddingBlock: 12, borderBottom: '1px solid var(--ant-color-border-secondary)' }}>
      <Space wrap><strong>{item.name} · {scenes.get(item.scene)}</strong><span>{labels[item.reason]}</span>
        {item.stale ? <span>{uiText("已过期")}</span> : <Button type="link" onClick={() => inspect(item.id)}>{uiText("查看对象")}</Button>}
      </Space>
      <details><summary>{uiText("归组依据")}</summary>
        {item.evidence && <p>{uiText("智能判断")} · {item.evidence}</p>}
        {item.reason === 'protected' && <p>{uiText("人工决定")}</p>}
        <blockquote>{item.excerpt}</blockquote>
      </details>
    </article>)}
  </section>
}
