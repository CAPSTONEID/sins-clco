import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

// null이면 숨김, 숫자면 애니메이션 프레임 번호
const frame = atom({ plugin: 'done-fanfare', key: 'frame' } as const, null)

const FRAME_MS = 120
const FRAMES = 40 // 약 4.8초 동안 표시

// AppleSDGothicNeo로 그린 '완료!'를 하프블록 문자로 옮긴 것
const ART = [
  '   ▄▄▄▄    ██     ▄▄▄▄▄▄▄▄▄▄▄    ▄▄▄',
  ' ▄█▀▀▀▀██  ██     ▀▀▀▀▀▀▀▀▀██    ███',
  ' ██▄   ██  ██     ▄▄▄▄▄▄▄▄▄██    ███',
  '  ▀▀██▀▀   ██▀▀   ██▀▀▀▀▀▀▀▀▀    ▀█▀',
  '▄▄▄▄██▄▄▄▄ ██     ██▄▄▄▄▄▄▄▄▄▄    █ ',
  ' ▀▀▀▀      ██       ██   ██       ▀ ',
  '   ██            ▄▄▄██▄▄▄██▄▄▄▄  ███',
  '   ██▄▄▄▄▄▄▄▄▄                   ▀▀▀',
]
const ART_WIDTH = 36
const RAINBOW = ['#ff5f5f', '#ffaf00', '#ffd700', '#5fd75f', '#00d7ff', '#5f87ff', '#d75fff']
const BITS = ['✦', '•', '*', '✧', '·', '+', ' ', ' ', ' ']

// 프레임마다 다르게 흩날리는 꽃가루용 간단한 해시
const hash = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return (h ^ (h >>> 16)) >>> 0
}

let ticker: Timer | undefined

async function stop($: EngineInterface) {
  ticker?.cancel()
  ticker = undefined
  await update($, frame, () => null)
}

export const register: Register = on => {
  // 리로드 중 멈춘 애니메이션이 남지 않게 시작할 때 비운다
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await stop($)
    return result
  })

  on('prompt.submit', async ($, e, next) => {
    await stop($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    // 메인 대화가 정상 답변으로 끝났을 때만 축하한다(서브에이전트·중단·에러 제외)
    if (e.agentId !== undefined || e.reason !== 'answer') return result

    ticker?.cancel()
    await update($, frame, () => 0)
    ticker = $.clock.every(FRAME_MS, () => {
      void update($, frame, n => (n === null ? null : n + 1)).then(async () => {
        if (((await read($, frame)) ?? FRAMES) >= FRAMES) await stop($)
      })
    })

    // 소리는 기다리지 않는다
    void $.audio.play({ asset: 'sounds/fanfare.wav' }).catch(() => undefined)

    return result
  })

  // 다른 모드의 행(진행 단계 표시 등)보다 위에 오도록 맨 앞으로 옮긴다
  on('ui.render', { component: 'AbovePromptList' }, ($, e, next) => {
    const mine = e.props.rows.filter(r => r.plugin === 'done-fanfare')
    const rest = e.props.rows.filter(r => r.plugin !== 'done-fanfare')
    return next({ ...e, props: { ...e.props, rows: [...mine, ...rest] } })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const n = await read($, frame)
    if (n === null || e.props.hasSurvey) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const width = Math.min(e.props.bodyColumns, 60)

    // 좁은 화면에서는 한 줄로
    if (width < ART_WIDTH + 2 || e.props.maxRows < ART.length + 2) {
      return (
        <Box>
          <Text bold color={RAINBOW[n % RAINBOW.length]}>
            완료!
          </Text>
        </Box>
      )
    }

    const confetti = (row: number) => (
      <Box flexDirection="row">
        {Array.from({ length: width }, (_, x) => {
          // h는 JSX 팩토리라 다른 이름을 쓴다
          const r = hash(x, n * 3 + row)
          return <Text color={RAINBOW[r % RAINBOW.length]}>{BITS[(r >>> 8) % BITS.length]}</Text>
        })}
      </Box>
    )
    const pad = ' '.repeat(Math.floor((width - ART_WIDTH) / 2))

    return (
      <Box flexDirection="column">
        {confetti(0)}
        {ART.map((line, i) => (
          // 위에서부터 한 줄씩 나타난 뒤 무지개색이 흐른다
          <Text bold color={RAINBOW[(i + n) % RAINBOW.length]}>
            {pad}
            {n >= i ? line : ''}
          </Text>
        ))}
        {confetti(1)}
      </Box>
    )
  })
}
