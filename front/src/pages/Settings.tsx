import { PageToolbar, WorkspaceLayout, WorkspaceScrollPanel } from '../components'
import { Form, Radio, Button } from 'antd'
import { useCurrentUser } from '../store/useCurrentUser'
import { appearances, useAppStore } from '../store/useAppStore'
import { CanvasAppearancePicker } from '../components/workbench/CanvasAppearancePicker'
import { AppearancePreview } from '../layouts/AppearancePreview'
import { useTranslation } from 'react-i18next'

const Settings: React.FC = () => {
  const { t } = useTranslation(['settings', 'layout'])
  const { label, failed, retry } = useCurrentUser()
  const appearance = useAppStore((state) => state.appearance)
  const setAppearance = useAppStore((state) => state.setAppearance)

  return (
    <WorkspaceLayout>
      <PageToolbar title={t('settings:title')} />
      <WorkspaceScrollPanel className="app-page-content">
      <div className="app-settings-form">
      <Form layout="vertical">
        <Form.Item label={t('settings:currentUser')}>
          <span>{label}</span>
          {failed && <Button type="link" onClick={retry}>{t('settings:retry')}</Button>}
        </Form.Item>

        <Form.Item label={t('layout:appearance.label')}>
          <div role="radiogroup" aria-label={t('layout:appearance.label')}>
            <Radio.Group className="app-appearance-options" name="appearance" value={appearance}
              onChange={event => setAppearance(event.target.value)}>
              {appearances.map(value => <Radio key={value} value={value}><AppearancePreview appearance={value} /></Radio>)}
            </Radio.Group>
          </div>
        </Form.Item>

        <Form.Item label={t('layout:canvasAppearance.label')}><CanvasAppearancePicker /></Form.Item>
      </Form>
      </div>
      </WorkspaceScrollPanel>
    </WorkspaceLayout>
  )
}

export default Settings

