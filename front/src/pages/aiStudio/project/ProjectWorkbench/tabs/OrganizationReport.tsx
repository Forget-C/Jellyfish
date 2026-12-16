import { storyboardImpact } from '../../../directing/useStoryboardImpact'
import { Button, Checkbox, Space } from 'antd'
import { useState } from 'react'
import type { DraftRead, OrganizationEntry, OrganizationReport } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

export function OrganizationSummary({ report, draft, close, inspect, apply, resolve, undo, disabled }: {
  undo?: () => void
  resolve: (entry: OrganizationEntry) => void
  disabled: boolean; apply: (entries: OrganizationEntry[], separate?: boolean) => void
  report: OrganizationReport; draft: DraftRead; close: () => void; inspect: (id: string) => void
}) {
  const uiText = useUiText()
  const [filter, setFilter] = useState('all')
  const suggested = report.entries.filter(item => item.reason === 'suggestion' && item.anchor)
  const unsafe = new Set(suggested.filter(item => item.stale).map(item => item.anchor))
  const [choices, setChoices] = useState<Record<string, boolean>>({})
  const selected = (anchor: string) => !unsafe.has(anchor) && (choices[anchor] ??
    !storyboardImpact(draft, suggested.filter(item => item.anchor === anchor).map(item => item.scene)).requiresReview)
  const pending = suggested.filter(item => selected(item.anchor!))
  const labels: Record<string, string> = {
    independent: uiText("已决定保持独立"),
    ambiguity: uiText("归属有歧义"), unfinished: uiText("未完成判断"),
    failed: uiText("整理失败，可重试"),
    capacity: uiText("容量不足，未处理"),
    merged: uiText("已整合"), protected: uiText("人工保护"), invalid: uiText("来源失效"), expired: uiText("已过期"),
    ambiguous: uiText("待匹配"), conflict: uiText("归属冲突"), unrelated: uiText("无可比较关系"),
    existing: uiText("已归组"), changed: uiText("自动调整"), suggestion: uiText("建议"),
  }
  const scenes = new Map(draft.scenes.map(scene => [scene.id, scene.title]))
  const count = (key: string) => report.entries.filter(item => item.reason === key).length
  const unchecked = Object.entries(report.unchecked_clues ?? {})
  const unfinished = count('unfinished') + count('failed') + count('capacity')
  const links = report.links ?? []
  const manual = report.entries.filter(item => draft.contexts?.[item.scene]?.manual_memberships?.includes(item.id))
  const members = new Map(report.entries.map(item => [item.id, item]))
  const endpoint = (id: string) => {
    const member = members.get(id)
    return member ? member.name + ' · ' + (scenes.get(member.scene) ?? member.scene) : id
  }
  const review = links.some(link => !link.effective) || report.entries.some(item => item.stale ||
    ['ambiguous', 'ambiguity', 'suggestion', 'invalid', 'conflict', 'expired'].includes(item.reason))
  const status = report.scope === 'cancelled' ? uiText("已取消") : report.scope === 'failed' ? labels.failed :
    unfinished || unchecked.length ? uiText("部分完成") : review ? uiText("已完成，有待核对项") :
      count('changed') || count('merged') ? uiText("已完成") : uiText("已检查，无需调整")
  const options = [['all', uiText("全部")], ['changed', uiText("本次变化")], ['suggestion', uiText("建议")],
    ['ambiguous', uiText("待匹配")], ['unfinished', uiText("未完成判断")], ['skipped', uiText("未能应用")]]
  const rows = report.entries.filter(item => filter === 'all' || item.reason === filter ||
    (filter === 'skipped' && (item.stale || !['existing', 'changed', 'merged', 'independent'].includes(item.reason))))
  return <section className="app-workspace-scroll storyboard-cross-scene" aria-label={uiText("最近整理报告")}
    style={{ overflowWrap: 'anywhere', paddingBlock: 16 }}>
    <Space wrap><strong>{uiText("最近整理报告")}</strong><Button autoFocus onClick={close}>{uiText("返回对象")}</Button>
      {undo && <Button disabled={disabled} onClick={undo}>{uiText("撤销上次整理")}</Button>}
    </Space>
    <p role="status"><strong>{status}</strong></p>
    {unchecked.map(([scene, clues]) => <p key={scene}>{scenes.get(scene)} · {uiText("未核对线索")} · {clues.join('、')}</p>)}
    <p>{new Date(report.finished).toLocaleString()} · {uiText(report.scope === 'cancelled' ? "任务已取消" : report.scope === 'failed' ? "模型异常" : report.scope === 'filtered' ? "当前筛选" : report.scope === 'custom' ? "自选对象" : report.scope === 'all' ? "全场对象" : "批量提取")}</p>
    <p>{[...new Set(report.entries.map(item => scenes.get(item.scene)))].join('、')}</p>
    <p>{uiText("参与对象")} {report.entries.length}</p>
    <p>{uiText("跨场复用")} {report.reused} · {uiText("独立保留")} {report.independent} · {labels.changed} {count('changed')}
      {' · '}{labels.suggestion} {count('suggestion')} · {labels.ambiguous} {count('ambiguous')}</p>
    {!!report.entries.length && !count('changed') && !count('merged') && <p>{uiText("本次无新增归组")} · {
      [...new Set(report.entries.map(item => item.reason))].map(key => labels[key] + ' ' + count(key)).join(' · ')
    }</p>}
    {report.corrections?.map((round, index) => <article key={index} style={{ marginBlock: 12 }}>
      <strong>{index ? uiText("再次核对") : uiText("首判与业务反馈")}</strong>
      {round.rejected.map((link, i) => <div key={i}>
        <div>{index ? uiText("待核对") : uiText("首判")} · {endpoint(link.left)}「{link.left_quote}」
          ↔ {endpoint(link.right)}「{link.right_quote}」 · {link.evidence}</div>
        <div>{uiText("业务反馈")} · {uiText("引文或指代缺少依据")} · {link.missing.map(endpoint).join('、')}</div>
      </div>)}
      {round.issues.map(issue => <div key={issue.id}>{uiText("业务反馈")} · {endpoint(issue.id)} · {
        issue.reason === 'invalid_evidence' ? labels.invalid : labels.unfinished}</div>)}
      {round.checked.map((link, i) => <div key={i}>{uiText("修正")} · {endpoint(link.left)}「{link.left_quote}」
        ↔ {endpoint(link.right)}「{link.right_quote}」 · {link.effective ? uiText("可生效") : uiText("未生效")}</div>)}
      <div>{round.accepted ? uiText("已采纳修正") : uiText("未采纳修正，保留原有结果")}</div>
    </article>)}
    {!!links.length && <section aria-label={uiText("跨场关联预演")}>
      <strong>{uiText("跨场关联预演")}</strong>
      {links.map((link, index) => <article key={index} style={{ marginBlock: 12 }}>
        <div>{link.effective ? uiText("可生效") : uiText("未生效")} · {endpoint(link.left)}「{link.left_quote}」
          ↔ {endpoint(link.right)}「{link.right_quote}」</div>
        <div>{uiText("模型提议")} · {link.evidence}</div>
        {!link.effective && <div>{link.missing.length
          ? uiText("引文或指代缺少依据，仅补查以下对象") + ' · ' + link.missing.map(endpoint).join('、')
          : labels[link.reason]}</div>}
      </article>)}
    </section>}
    <p><strong>{uiText("最终生效")}</strong> · {uiText("{{before}} 组 → {{after}} 组", { before: report.before, after: report.after })}</p>
    <p>{uiText("人工处理")} · {manual.length ? manual.map(item => endpoint(item.id)).join('、') : uiText("暂无人工归属决定")}</p>
    {!!count('failed') && <p role="status">{labels.failed} {count('failed')}</p>}
    {!!count('capacity') && <p role="status">{labels.capacity} {count('capacity')}</p>}
    <Space wrap>{options.map(([key, label]) => <Button key={key} size="small" aria-pressed={filter === key}
      type={filter === key ? 'primary' : 'default'} onClick={() => setFilter(key)}>{label}</Button>)}</Space>
    {!!suggested.length && <Space wrap><Button disabled={disabled || !pending.length} onClick={() => apply(pending, true)}>
      {uiText("保持独立（{{count}}）", { count: pending.length })}
    </Button><Button type="primary" disabled={disabled || !pending.length} onClick={() => apply(pending)}>
      {uiText("应用建议（{{count}}）", { count: pending.length })}
    </Button></Space>}
    {rows.map(item => <article key={item.id} style={{ paddingBlock: 12, borderBottom: '1px solid var(--ant-color-border-secondary)' }}>
      <Space wrap><strong>{item.name} · {scenes.get(item.scene)}</strong><span>{labels[item.reason]}</span>
        {item.stale ? <span>{uiText("已过期")}</span> : item.reason !== 'merged' && <Button type="link" onClick={() => inspect(item.id)}>{uiText("查看对象")}</Button>}
      </Space>
      {item.anchor && item.target && <div><Checkbox disabled={disabled || unsafe.has(item.anchor)} checked={selected(item.anchor)}
        onChange={event => setChoices({ ...choices, [item.anchor!]: event.target.checked })}>
        {uiText("归入{{name}}", { name: draft.story_names?.[item.target] ?? report.entries.find(row => row.id === item.anchor)?.name })}
      </Checkbox></div>}
      {item.detail_of && !item.stale && <Button disabled={disabled} onClick={() => resolve(item)}>
        {uiText("收回到{{name}}的描述", { name: report.entries.find(row => row.id === item.detail_of)?.name })}
      </Button>}
      {item.duplicate_of && !item.stale && <Button disabled={disabled} onClick={() => resolve(item)}>{uiText("核对重复对象")}</Button>}
      <details><summary>{uiText("归组依据")}</summary>
        {item.evidence && <p>{uiText("智能判断")} · {item.evidence}</p>}
        {item.reason === 'protected' && <p>{uiText("人工决定")}</p>}
        <blockquote>{item.excerpt}</blockquote>
      </details>
    </article>)}
  </section>
}
