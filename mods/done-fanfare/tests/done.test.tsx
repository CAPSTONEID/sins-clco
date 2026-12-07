import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const BAND = {
  plugin: 'done-fanfare',
  component: 'AbovePrompt',
  surface: 'terminal',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 30,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const TURN = { answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1' }

const engine = (on: Parameters<TestBody>[1]) => {
  const sounds: string[] = []
  on('turn.complete', () => ({ text: 'ok' }))
  on('clock.every', () => ({ value: undefined }))
  on('audio.play', () => { sounds.push('play'); return { value: undefined } })
  return sounds
}

test('메인 대화가 끝나면 완료 밴드가 뜨고 팡파레가 울린다', async ($, on) => {
  const sounds = engine(on)
  await $.turn.complete({ ...TURN, reason: 'answer' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /███/ }))?.text).toContain('███')
    await ui.unmount()
  }
  expect(sounds).toEqual(['play'])
})

test('서브에이전트 턴에는 아무것도 하지 않는다', async ($, on) => {
  const sounds = engine(on)
  await $.turn.complete({ ...TURN, reason: 'answer', agentId: 'a1' })
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /███/ })).toBeUndefined()
  expect(sounds).toEqual([])
  await ui.unmount()
})

test('중단된 턴에는 아무것도 하지 않는다', async ($, on) => {
  const sounds = engine(on)
  await $.turn.complete({ ...TURN, isAborted: true, reason: 'aborted' })
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /███/ })).toBeUndefined()
  expect(sounds).toEqual([])
  await ui.unmount()
})
