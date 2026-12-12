import { MoreOutlined } from '@ant-design/icons'
import { useState, type ComponentProps } from 'react'
import { Button, Dropdown, Grid } from 'antd'
import { useUiText } from '../../../uiText'

/** 菜单先处理 Escape，避免同一次按键关闭抽屉。 */
export function StoryboardMenu({ menu, children }: Pick<ComponentProps<typeof Dropdown>, 'menu' | 'children'>) {
  const [open, setOpen] = useState(false)
  return <span onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation()
      setOpen(false)
    }
  }}>
    <Dropdown trigger={['click']} open={open} onOpenChange={setOpen} menu={menu}>{children}</Dropdown>
  </span>
}

type Action = { id?: string; label: string; disabled: boolean; onClick: () => void }

/** 桌面固定展示一个次操作，窄屏把次操作统一收到菜单。 */
export function StoryboardSecondary({ actions }: { actions: Action[] }) {
  const uiText = useUiText()
  const wide = Grid.useBreakpoint().md
  const first = wide && actions[0]
  const rest = first ? actions.slice(1) : actions
  return <>
    {first && <Button id={first.id} disabled={first.disabled} onClick={first.onClick}>{first.label}</Button>}
    {!!rest.length && <StoryboardMenu menu={{
      items: rest.map(({ label, disabled, onClick }) => ({ key: label, label, disabled, onClick })),
    }}>
      <Button id={rest[0].id} aria-label={uiText("更多操作")} icon={<MoreOutlined />} />
    </StoryboardMenu>}
  </>
}
