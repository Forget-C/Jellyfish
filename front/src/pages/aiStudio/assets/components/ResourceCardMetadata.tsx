import { currentLanguage } from '../../../../i18n'
import { useUiText } from '../../../../uiText'
import { Tag } from 'antd'
import './project-resource-card.css'

export const resourceSources = {
  created: '设定创建', library: '资产库导入', upload: '上传', project: '项目转化', role_conversion: '从角色转化',
}

/** 资产库和项目卡片共用来源及创建日期；旧时间字段按 UTC 解析，显示本地日期。 */
export function ResourceCardMetadata({ asset }: { asset?: { origin?: string | null; source_character_id?: string | null; created_at?: string | null } }) {
  const uiText = useUiText()
  const source = asset?.source_character_id ? 'role_conversion' : asset?.origin
  const sourceLabel = source && Object.prototype.hasOwnProperty.call(resourceSources, source)
    ? resourceSources[source as keyof typeof resourceSources] : '来源未提供'
  const createdAt = asset?.created_at ? new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(asset.created_at) ? asset.created_at : asset.created_at + 'Z') : undefined
  const validDate = createdAt && !Number.isNaN(createdAt.getTime())
  const createdDate = validDate ? createdAt.toLocaleDateString(currentLanguage(), { year: 'numeric', month: '2-digit', day: '2-digit' }) : uiText("日期未提供")
  return <div className="resource-card-metadata"><Tag>{uiText(sourceLabel)}</Tag>{validDate ? <time dateTime={createdAt.toISOString()} aria-label={uiText("创建日期 {{createdDate}}", { createdDate })} title={uiText("创建时间：{{value1}}", { value1: createdAt.toLocaleString(currentLanguage()) })}>{createdDate}</time> : <span>{createdDate}</span>}</div>
}

export type ActorCardInfo = { portrait_count?: number; portrait_unavailable?: boolean; tags?: string[] | null }

export function ActorCardSummary({ actor }: { actor: ActorCardInfo }) {
  const t = useUiText()
  return <><span>{typeof actor.portrait_count !== "number" ? t("图数未知") : t("{{count}} 张档案照", { count: actor.portrait_count })}</span>
    {actor.portrait_unavailable && <span> · {t("部分档案照不可用")}</span>}
    {!!actor.tags?.length && <div title={actor.tags.join(' · ')}>{actor.tags.join(' · ')}</div>}</>
}
