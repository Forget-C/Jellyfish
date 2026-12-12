import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadFrontendModule } from './load-frontend-module.mjs'

const { pageBreadcrumbs, mainNavigation } = await loadFrontendModule('layouts/navigation')

test('chapter canvas breadcrumbs preserve valid parent routes and readable names', () => {
  assert.deepEqual(pageBreadcrumbs('/projects/p1/chapters/ch1/canvases/c1', { project: '旧信', chapter: '第二章', page: '旧信重逢' }), [
    { label: '项目', to: '/projects' }, { label: '旧信', to: '/projects/p1' },
    { label: '章节', to: '/projects/p1?tab=chapters&canvases=ch1', state: { chapterReturn: 'ch1' } }, { label: '旧信重逢' },
  ])
  assert.equal(pageBreadcrumbs('/projects/private-id')[1].label, '项目工作台')
  assert.equal(pageBreadcrumbs('/projects/p1/chapters/private-id/sequences').at(-1).label, '页面未找到')
})

test('asset and role parents return to their exact category', () => {
  for (const [type, tab] of [['actors', 'actor'], ['scenes', 'scene'], ['props', 'prop'], ['costumes', 'costume']]) {
    assert.equal(pageBreadcrumbs(`/assets/${type}/a1/edit`)[1].to, `/assets?tab=${tab}`)
  }
  assert.equal(pageBreadcrumbs('/projects/p1/roles/a1/edit').at(-2).to, '/projects/p1?tab=roles')
  assert.equal(pageBreadcrumbs('/agents/a1/edit')[0].to, '/agents')
})

test('unknown nested routes never pretend to identify a valid object', () => {
  for (const path of ['/unknown', '/projects/p1/roles/a1/edit/extra', '/projects/p1/chapters/ch1/sequences/s1/extra', '/assets/actors/a1/edit/extra', '/agents/a1/edit/extra']) {
    assert.deepEqual(pageBreadcrumbs(path), [{ label: '页面未找到' }])
  }
  assert.equal(new Set(mainNavigation.map(item => item.to)).size, 5)
})


test('independent canvases have a top-level entry and list breadcrumb', () => {
  assert.ok(mainNavigation.some(item => item.key === 'canvases' && item.to === '/canvases'))
  assert.deepEqual(pageBreadcrumbs('/canvases'), [{ label: '画布' }])
})
