import { expect, mock, test } from 'claude-code/testing'

// 스냅샷을 넣으면 세 줄 게이지가 퍼센트·상세와 함께 그려지는지
test('세 게이지가 터미널에 그려진다', async ($, on) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))
  mock.clock(on)
  // 엔진이 턴 끝에 밀어주는 측정값을 그대로 흉내
  await $.session.measure({
    context: { tokens: 349_000, window: 1_000_000, percent: 35 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 2 },
      { kind: 'seven_day', percentUsed: 42 },
    ],
    changed: ['context', 'rateLimits'],
  })
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120 } as never,
  })
  expect(await ui.find({ type: 'Text', text: /35%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /349K \/ 1\.0M 토큰/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /42%/ })).toBeDefined()
  await ui.unmount()
})

test('맨 위에 구분선이 있다 (왼쪽 여백 1칸 + 왼쪽 [×] [‣] [P] [B] 버튼 자리 16칸 제외)', async ($, on) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))
  mock.clock(on)
  await $.session.measure({
    context: { tokens: 1000, window: 1_000_000, percent: 1 },
    rateLimits: [],
    changed: ['context'],
  })
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 40 } as never,
  })
  expect(await ui.find({ type: 'Text', text: /^─{23}$/ })).toBeDefined()
  await ui.unmount()
})

test('모드 줄: 단계 없어도 Ponytail । Caveman 한 줄로 그린다', async ($, on) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))
  mock.clock(on)
  await $.session.measure({
    context: { tokens: 1000, window: 1_000_000, percent: 1 },
    rateLimits: [],
    changed: ['context'],
  })
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 40 } as never,
  })
  expect(await ui.find({ type: 'Text', text: ' FULL' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'ON ' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' । ' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' (2/3)' })).toBeDefined()
  // Caveman 이름 클릭: FULL → ULTRA → OFF
  await ui.press({ key: 'mode-caveman' })
  expect(await ui.find({ type: 'Text', text: ' ULTRA' })).toBeDefined()
  await ui.press({ key: 'mode-caveman' })
  expect(await ui.find({ type: 'Text', text: 'OFF ' })).toBeDefined()
  // Humanize 이름 클릭: 기본 → 적극 → OFF (CLI 표시는 mid → high → off)
  expect(await ui.find({ type: 'Text', text: ' mid' })).toBeDefined()
  await ui.press({ key: 'mode-humanize' })
  expect(await ui.find({ type: 'Text', text: ' high' })).toBeDefined()
  await ui.press({ key: 'mode-humanize' })
  expect(await ui.find({ type: 'Text', text: ' high' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'off ' })).toBeDefined()
  await ui.press({ key: 'mode-humanize' })
  expect(await ui.find({ type: 'Text', text: ' low' })).toBeDefined()
  await ui.unmount()
})

test('Model 이름 클릭 → 선택 줄 → 고르면 /model 실행·표시 갱신·줄 닫힘', async ($, on) => {
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args}`)
    return { text: '' }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  mock.clock(on)
  await $.session.measure({
    context: { tokens: 1000, window: 1_000_000, percent: 1 },
    rateLimits: [],
    changed: ['context'],
  })
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 120 } as never,
  })
  await ui.press({ key: 'pick-model' })
  expect(await ui.find({ type: 'Text', text: '[Opus 5.5]' })).toBeDefined()
  await ui.press({ key: 'p-opus' })
  expect(ran).toContain('model opus')
  expect(await ui.find({ type: 'Text', text: '[Opus 5.5]' })).toBeUndefined()
  // Effort 도 같은 방식
  await ui.press({ key: 'pick-effort' })
  await ui.press({ key: 'p-high' })
  expect(ran).toContain('effort high')
  expect(await ui.find({ type: 'Text', text: ' HIGH' })).toBeDefined()
  // 옆 칸 4줄: 서브에이전트 없으면 is resting, Render 는 없으면 none, Advisor 클릭 → 선택 줄 → OFF 는 /advisor off
  expect(await ui.find({ type: 'Text', text: 'Subagents' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'is resting' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Render bar' })).toBeDefined()
  await ui.press({ key: 'pick-advisor' })
  expect(await ui.find({ type: 'Text', text: '[Fable 5.2]' })).toBeDefined()
  await ui.press({ key: 'p-off' })
  expect(ran).toContain('advisor off')
  expect(await ui.find({ type: 'Text', text: 'off' })).toBeDefined()
  await ui.unmount()
})

// 데스크톱 앱: 같은 버튼(Humanize·Caveman·Model)이 데스크톱 표면에서도 눌리고 표시가 바뀌는지
test('데스크톱: Humanize·Caveman 이름 클릭과 Model 선택이 동작한다', async ($, on) => {
  const ran: string[] = []
  on('command.run', (_, e) => {
    ran.push(`${e.command} ${e.args}`)
    return { text: '' }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  // 엔진 몫(아래 task-progress-band 자리) 대역
  on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Box', children: [] }) as never)
  mock.clock(on)
  await $.session.measure({ context: { tokens: 1000, window: 1_000_000, percent: 1 }, rateLimits: [], changed: ['context'] })
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120 } as never,
  })
  // 데스크톱은 단계를 글자 대신 Svg 막대로: alt 에 이름·값
  const drawn = async () => JSON.stringify(await ui.drawn())
  // Humanize: 기본 → 적극 → OFF → 보수
  expect(await drawn()).toContain('"alt":"Humanize 기본"')
  await ui.press({ key: 'mode-humanize' })
  expect(await drawn()).toContain('"alt":"Humanize 적극"')
  await ui.press({ key: 'mode-humanize' })
  expect(await drawn()).toContain('"alt":"Humanize off"')
  await ui.press({ key: 'mode-humanize' })
  expect(await drawn()).toContain('"alt":"Humanize 보수"')
  // Caveman: FULL → ULTRA
  expect(await drawn()).toContain('"alt":"Caveman full"')
  await ui.press({ key: 'mode-caveman' })
  expect(await drawn()).toContain('"alt":"Caveman ultra"')
  // ON/FULL 같은 글자는 없음
  expect(await ui.find({ type: 'Text', text: 'ON ' })).toBeUndefined()
  // Model: 선택 줄 열고 Opus 고르면 /model opus 실행
  await ui.press({ key: 'pick-model' })
  await ui.press({ key: 'p-opus' })
  expect(ran).toContain('model opus')
  await ui.unmount()
})

test('[P] 버튼: 맨 위 줄에 있고 누를 수 있다', async ($, on) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))
  mock.clock(on)
  await $.session.measure({
    context: { tokens: 1000, window: 1_000_000, percent: 1 },
    rateLimits: [],
    changed: ['context'],
  })
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120 } as never,
  })
  // ponytail 상태가 없는 테스트 환경이라 줄 자체는 그리지 않음: 버튼이 있고 눌러도 깨지지 않는지만 확인
  expect(await ui.find({ key: '[P]' })).toBeDefined()
  expect(await ui.find({ text: 'Ponytail save' })).toBeUndefined()
  await ui.press({ key: '[P]' })
  expect(await ui.find({ key: '[P]' })).toBeDefined()
  await ui.unmount()
})

test('[B] 버튼: 하단 버튼 줄을 숨기고 펼치며, Clear 는 확인 줄을 거친다', async ($, on) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))
  mock.clock(on)
  await $.session.measure({
    context: { tokens: 1000, window: 1_000_000, percent: 1 },
    rateLimits: [],
    changed: ['context'],
  })
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120 } as never,
  })
  // 기본 펼침: 4개 (Spot Contents Upload·Hide·Save & Exit 없음)
  for (const id of ['nativecompact', 'clear', 'resume', 'exit']) expect(await ui.find({ key: `hb-${id}` })).toBeDefined()
  for (const id of ['upload', 'hide', 'wiki', 'compact', 'save']) expect(await ui.find({ key: `hb-${id}` })).toBeUndefined()
  // Clear: 바로 실행하지 않고 확인 줄, No 로 닫힘
  await ui.press({ key: 'hb-clear' })
  expect(await ui.find({ key: 'hb-clear-yes' })).toBeDefined()
  await ui.press({ key: 'hb-clear-no' })
  expect(await ui.find({ key: 'hb-clear-yes' })).toBeUndefined()
  // [B] 로 숨김 → 다시 펼침
  await ui.press({ key: '[B]' })
  expect(await ui.find({ key: 'hb-clear' })).toBeUndefined()
  await ui.press({ key: '[B]' })
  expect(await ui.find({ key: 'hb-clear' })).toBeDefined()
  await ui.unmount()
})
