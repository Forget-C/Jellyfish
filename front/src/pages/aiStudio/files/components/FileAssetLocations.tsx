import type { FileAssetLocation, FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const kinds: Record<string, string> = {
  actor: '演员', character: '角色', scene: '场所', prop: '道具', costume: '服装', cover: '项目封面',
}
const roles: Record<string, string> = {
  style: '风格', design: '设计', identity: '身份', layout: '布局', prop: '道具', costume: '服装',
}

function destination(row: FileAssetLocation, fileId: string) {
  const id = encodeURIComponent(row.asset_id)
  const project = row.project_id && '/projects/' + encodeURIComponent(row.project_id)
  if (row.kind === 'cover') return project ? project + '?tab=settings' : undefined
  if (row.kind === 'character' && !project) return undefined
  const path = row.kind === 'character' ? project + '/roles/' + id : '/assets/' + row.kind + 's/' + id
  const params = row.image_id ? '?' + new URLSearchParams({ image: String(row.image_id), file: fileId }) : ''
  return path + '/edit' + params
}

export function FileAssetLocations({ detail }: { detail: FileDetailRead }) {
  const uiText = useUiText()
  const rows = detail.asset_locations
  if (!rows?.length) return null
  return <section style={{ overflowWrap: 'anywhere' }}>
    <strong>{uiText("资产与封面 · 可见 {{count}} 处", { count: rows.length })}</strong>
    {rows.map(row => {
      const role = row.reference_role
      const label = row.kind === 'cover' ? uiText("项目设置") : role
        ? uiText("长期参考（{{role}}）· 打开资产详情", { role: uiText(roles[role] ?? role) })
        : uiText(row.kind === 'character' ? '角色档案照' : '图片')
      const member = row.image_id ?? row.source_image_id
      return <div key={JSON.stringify([row.kind, row.asset_id, member, role])}>
        <a target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', paddingBlock: 6 }}
          href={destination(row, detail.id)}>
          {row.project_name ?? uiText("共享库")} › {uiText(kinds[row.kind])} · {row.asset_name} › {label}{member && ' #' + member}
        </a>
      </div>
    })}
  </section>
}
