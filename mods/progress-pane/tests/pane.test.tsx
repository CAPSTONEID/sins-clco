import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'progress-pane',
  component: 'Pane',
  requestId: 'progress',
  props: {
    title: '진행 상황',
    isFocused: false,
    bodyColumns: 52,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const SEED: Record<string, unknown> = {
  tab: 'git',
  scheme: 'light',
  extra: {
    git: [{ text: '● my-repo · 변경 2 · 미푸시 1', tone: 'cyan' }],
  },
}

test('Git 탭과 모드 버튼을 그리고 Git 줄을 보여줌', async ($, on) => {
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('state.get', (_, e) => {
    const key = (e as { key?: string }).key ?? ''
    return key in SEED ? { value: { value: SEED[key], version: 1 } } : { value: { value: undefined, version: 0 } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', text: /Git/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /my-repo · 변경 2/ })).toBeDefined()
  await ui.unmount()
})
