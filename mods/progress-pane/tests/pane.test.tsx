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
  tab: 'today',
  scheme: 'light',
  extra: {
    today: [{ text: '■ 개인', tone: 'cyan', head: true }, { text: '20:00 ○ Herdr 세팅', tone: 'fg', path: '01 - SiNSRA2 Schedule/Herdr' }, { text: '10:00 ✔ 병원', tone: 'muted' }],
    git: [{ text: '● herdr-buttons · 변경 2 · 미푸시 1', tone: 'cyan' }],
  },
}

test('탭은 일정·Git 두 개이고 선택한 탭의 줄을 그림', async ($, on) => {
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  on('state.get', (_, e) => {
    const key = (e as { key?: string }).key ?? ''
    return key in SEED ? { value: { value: SEED[key], version: 1 } } : { value: { value: undefined, version: 0 } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const label of [/일정/, /Git/]) expect(await ui.find({ type: 'Button', text: label })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /■ 개인/ })).toBeDefined()
  // path 가 있는 줄은 눌러서 옵시디언으로 여는 버튼
  expect(await ui.find({ type: 'Button', text: /20:00 ○ Herdr 세팅/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /10:00 ✔ 병원/ })).toBeDefined()
  await ui.unmount()
})

test('버튼 탭은 칩·편집 칸·추가 입력칸을 그림', async ($, on) => {
  on('clock.now', () => ({ value: 1_700_000_000_000 }))
  const seed: Record<string, unknown> = {
    tab: 'btn',
    scheme: 'light',
    sel: 'b1',
    btns: [{ id: 'clear', label: 'Clear', text: '', bg: '#fcc7c1', builtin: true }, { id: 'b1', label: 'Script Edit', text: '스크립트 윤문진행', bg: '#000000' }, { id: 'b2', label: 'Plan', text: '/yt-plan' }],
  }
  on('state.get', (_, e) => {
    const key = (e as { key?: string }).key ?? ''
    return key in seed ? { value: { value: seed[key], version: 1 } } : { value: { value: undefined, version: 0 } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', text: /▸Script Edit/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /Plan/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /Clear/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /기본 버튼 6개 복원/ })).toBeDefined()
  for (const label of [/▲ 앞/, /삭제/, /기본색/, /▶ 보내기/]) expect(await ui.find({ type: 'Button', text: label })).toBeDefined()
  expect(await ui.find({ type: 'Input', key: 'b-add-text' })).toBeDefined()
  await ui.unmount()
})
