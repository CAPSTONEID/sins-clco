import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, Timer } from 'claude-code'

import type { AgentRow, FileSnap, Jev, Lead, LogLine, RenderJob, Run, SubStat, Task } from '../types'
import { hcTitleStatus, mergeSeen, newSubs, parseHc, toggle } from './agents'
import { jevKind, parseJev } from './jev'
import { fmt, parsePs } from './render'
import { argOf, NEON, shortTool } from './flow'
import { addBtn, BUILTINS, COMBOS, DEFAULT_CMD, effColor, missingBuiltins, moveBtn, normHex, readBtns, removeBtn, restoreBuiltins, updateBtn } from './btn'
import type { Btn } from './btn'
import { planRollback, shortId, SNAP_MAX } from './rollback'
import { dur, fallback, stripReminders } from './run'

const PANE = 'progress'
const TITLE = '진행 상황'
const HISTORY_MAX = 30

// 작업 진행 바: 지금 턴, 완료 기록(최신이 앞, 세션 동안 유지)
const run = atom({ plugin: 'progress-pane', key: 'run' } as const, null as Run | null)
const runs = atom({ plugin: 'progress-pane', key: 'runs' } as const, [] as Run[])
// 단계 목록(steps 도구): [×](/steps-clear)로 비우기 전까지 유지(다 끝나도 남김). 세션별로 $.store 에 저장 → 이어 열면 복원, 새 세션은 빈 목록
// shortcut: 세션마다 저장 칸이 하나씩 남음(작은 JSON), 쌓이는 게 문제 되면 오래된 칸 정리 추가
const steps = atom({ plugin: 'progress-pane', key: 'steps' } as const, [] as Task[])
const stepsKey = async ($: EngineInterface) => `steps:${await $.session.id()}`
// 새 단계 목록에 시작·완료 시각을 붙임: 같은 이름(없으면 같은 자리)의 이전 시각을 이어 받고,
// 처음 진행 중·완료가 되는 순간 now 를 찍음. 진행 중을 건너뛰고 바로 완료된 단계는 앞 단계가 끝난 때부터로 셈
export function timeSteps(prev: readonly Task[], list: readonly Task[], now: number): Task[] {
  let lastEnd: number | undefined
  return list.map((t, i) => {
    const old = prev.find(p => p.subject === t.subject) ?? (prev[i]?.subject === t.subject ? prev[i] : undefined)
    let startedAt = old?.startedAt
    let endedAt = t.status === 'completed' ? old?.endedAt : undefined
    if (t.status !== 'pending') startedAt ??= t.status === 'completed' ? (lastEnd ?? now) : now
    if (t.status === 'completed') endedAt ??= now
    if (t.status === 'pending') startedAt = undefined
    if (endedAt !== undefined) lastEnd = Math.max(lastEnd ?? 0, endedAt)
    return { ...t, ...(startedAt !== undefined && { startedAt }), ...(endedAt !== undefined && { endedAt }) }
  })
}
async function saveSteps($: EngineInterface, list: Task[]) {
  await update($, steps, () => list)
  const k = await stepsKey($)
  await (list.length ? $.store.set(k, list) : $.store.delete(k))
}
// 렌더 진행: 지금 돌고 있는 렌더, 종류별 과거 소요 시간(초, $.store 'render-history' 에도 저장)
// 이 창에는 그리지 않음 — usage-band 가 게이지 옆에 렌더 진행을 그릴 때 읽음
const jobs = atom({ plugin: 'progress-pane', key: 'jobs' } as const, [] as RenderJob[])
const renderHistory = atom({ plugin: 'progress-pane', key: 'renderHistory' } as const, {} as Record<string, number[]>)
// 에이전트 관제: 서브에이전트, 종료 확인 대기 항목
const agents = atom({ plugin: 'progress-pane', key: 'agents' } as const, [] as AgentRow[])
// 진행 탭 카드: 이 세션에서 본 서브에이전트(끝나도 남김) · [×] 로 숨긴 id
const seen = atom({ plugin: 'progress-pane', key: 'seen' } as const, [] as AgentRow[])
const hiddenSubs = atom({ plugin: 'progress-pane', key: 'hiddenSubs' } as const, [] as string[])
const subMeta = atom({ plugin: 'progress-pane', key: 'subMeta' } as const, {} as Record<string, { model: string; effort?: string }>)
const subStats = atom({ plugin: 'progress-pane', key: 'subStats' } as const, {} as Record<string, SubStat>)
// 서브에이전트 작업 상태 실시간 집계 — 도구 호출마다 여기만 고치고, 창 기록은 3초 폴링 때 한 번
// ponytail: 다시 로드되면 session.start 에서 마지막 기록으로 이어 붙임(그 사이 몇 초 분 도구 수는 빠질 수 있음)
const stats = new Map<string, SubStat>()
// Agent 호출의 추론값(effort) — 같은 호출의 agent.spawn 에서 서브에이전트 id 와 짝지음
const efforts = new Map<string, string>()
const confirm = atom({ plugin: 'progress-pane', key: 'confirm' } as const, null as string | null)
// 제목을 눌러 전체 내용을 펼친 항목 키
const expanded = atom({ plugin: 'progress-pane', key: 'expanded' } as const, [] as string[])
// 보고 있는 탭: 진행(흐름도) / 완료 기록 / 일정(옵시디언 오늘 노트) / Git
type TabKey = 'today' | 'git' | 'btn'
const tab = atom({ plugin: 'progress-pane', key: 'tab' } as const, 'today' as TabKey)
const TABS: readonly (readonly [TabKey, string])[] = [
  ['today', '일정'],
  ['git', 'Git'],
  ['btn', '버튼'],
]
// 버튼 탭: usage-band 하단 버튼 줄의 목록(기본 버튼 7개 + 내가 만든 버튼, 눌러서 Claude 채팅에 보낼 말 또는 /명령). $.store 'buttons' 에 저장
// null 은 아직 못 읽음 — usage-band 는 이때 기본 버튼을 그대로 그림
const btns = atom({ plugin: 'progress-pane', key: 'btns' } as const, null as Btn[] | null)
// 편집 중인 버튼 id, 추가 입력칸에 쓰는 글
const sel = atom({ plugin: 'progress-pane', key: 'sel' } as const, null as string | null)
const addLabel = atom({ plugin: 'progress-pane', key: 'addLabel' } as const, '')
const addText = atom({ plugin: 'progress-pane', key: 'addText' } as const, '')
const BTN_KEY = 'buttons'
// 저장소 값으로 맞춤: 다른 세션에서 바꾼 것도 3초 폴링 때 따라옴
async function loadBtns($: EngineInterface): Promise<void> {
  try {
    const saved = readBtns(await $.store.get(BTN_KEY))
    await update($, btns, cur => (same(cur, saved) ? cur : saved))
  } catch {
    // 못 읽으면 이전 값 유지
  }
}
async function saveBtns($: EngineInterface, list: Btn[]): Promise<void> {
  await update($, btns, () => list)
  await $.store.set(BTN_KEY, list)
}
// 추가 입력칸의 글로 버튼을 목록 끝에 붙임
async function addCustom($: EngineInterface): Promise<void> {
  const id = `b${await $.clock.now()}`
  const next = addBtn((await read($, btns)) ?? [...BUILTINS], id, await read($, addLabel), await read($, addText))
  if (!next) return
  await saveBtns($, next)
  await update($, addLabel, () => '')
  await update($, addText, () => '')
  await update($, sel, () => id)
}
const sendBtn = ($: EngineInterface, b: Btn) => void $.prompt.submit({ text: b.text, asUser: true }).catch(() => undefined)
// 라이트·다크 팔레트: accent 는 강조 글자, chipOn/chipOff 는 탭 버튼 바탕(버튼 글자는 어두운 색이라 밝은 바탕)
const PALETTE = {
  dark: { bg: NEON.bg, fg: NEON.fg, muted: NEON.muted, subtle: NEON.subtle, accent: NEON.cyan, chipOn: NEON.cyan, chipOff: NEON.muted },
  light: { bg: '#f6f7fb', fg: '#1b2140', muted: '#6b7391', subtle: '#d5d9e8', accent: '#0b5fd6', chipOn: '#9ccaff', chipOff: '#dfe3f0' },
} as const
type Scheme = keyof typeof PALETTE
const scheme = atom({ plugin: 'progress-pane', key: 'scheme' } as const, 'dark' as Scheme)
// 모드 버튼: 자동(앱 테마·macOS 따름) → 라이트 → 다크 순환, $.store 'mode' 에 저장
type Mode = 'auto' | Scheme
const mode = atom({ plugin: 'progress-pane', key: 'mode' } as const, 'auto' as Mode)
const MODES: readonly Mode[] = ['auto', 'light', 'dark']
const MODE_LABEL: Record<Mode, string> = { auto: '◐ 자동', light: '☀ 라이트', dark: '☾ 다크' }
const storedMode = async ($: EngineInterface): Promise<Mode> => {
  const v = await $.store.get('mode').catch(() => undefined)
  return v === 'light' || v === 'dark' ? v : 'auto'
}
// 앱 테마(/config theme)가 light·dark 면 그대로, auto 면 macOS 모양 설정을 따름
async function detectScheme($: EngineInterface): Promise<Scheme> {
  const picked = await storedMode($)
  if (picked !== 'auto') return picked
  try {
    const v = String((await $.config.list()).find(r => r.key === 'theme')?.value ?? '')
    if (/light/i.test(v)) return 'light'
    if (/dark/i.test(v)) return 'dark'
  } catch {
    // 못 읽으면 macOS 설정으로
  }
  const out = await $.process.run(['defaults', 'read', '-g', 'AppleInterfaceStyle']).catch(() => ({ stdout: '' }))
  return /dark/i.test(out.stdout) ? 'dark' : 'light'
}
// 모드가 바뀌었으면 기록하고, 창이 열려 있으면 창 바탕색도 다시 지정
async function refreshScheme($: EngineInterface): Promise<Scheme> {
  const now = await detectScheme($)
  if ((await read($, scheme)) !== now) {
    await update($, scheme, () => now)
    if ((await $.ui.panes()).some(p => p.id === PANE)) await $.ui.open({ id: PANE, title: TITLE, backgroundColor: PALETTE[now].bg })
  }
  return now
}
// 일정·Git 탭에 그릴 줄: 탭을 열 때와 3초 폴링 때만 갱신(읽기 전용)
// path: 볼트 기준 노트 경로(.md 뺀 것) — 있으면 눌러서 옵시디언으로 열림 / head: 분류 제목 줄
type ExtraLine = { text: string; tone: 'fg' | 'cyan' | 'muted'; path?: string; head?: boolean }
type Extra = Record<'today' | 'git', ExtraLine[]>
const extra = atom({ plugin: 'progress-pane', key: 'extra' } as const, { today: [], git: [] } as Extra)
const VAULT_DIR = 'Library/CloudStorage/Dropbox/Obsidian/SiNSRA2'
const VAULT = 'SiNSRA2'
// 폴더 → 분류 이름(표시 순서)
const GROUPS: readonly (readonly [string, string])[] = [
  ['01 - SiNSRA2 Schedule', '개인'],
  ['03 - Work', '업무'],
  ['02 - Contents Schedule', '콘텐츠'],
]
// 창 열기: 현재 모드의 바탕색으로 열고 탭 내용을 미리 읽음
async function openPane($: EngineInterface): Promise<void> {
  const now = await detectScheme($)
  await update($, scheme, () => now)
  const saved = await storedMode($)
  await update($, mode, () => saved)
  await $.ui.open({ id: PANE, title: TITLE, backgroundColor: PALETTE[now].bg })
  await Promise.all(TABS.map(([key]) => loadExtra($, key)))
}
// 탭 하나의 줄을 새로 읽어 값이 바뀔 때만 기록
async function loadExtra($: EngineInterface, which: TabKey): Promise<void> {
  if (which === 'btn') return
  try {
    const now = await $.clock.now()
    let lines: ExtraLine[] = []
    if (which === 'today') {
      const d = new Date(now)
      const z = (n: number) => String(n).padStart(2, '0')
      const day = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`
      // 오늘 시작하거나 오늘 마감인 노트(개인·업무·콘텐츠 폴더): 폴더·시각·진행상태·경로
      // 진행상태는 한 줄 값이거나 다음 줄 "- 값" 목록 둘 다 읽음
      const script =
        'cd "$HOME/$1" || exit 0; shift; day=$1; shift; grep -rlE --include=*.md "^(시작|종료): ?\\"?$day" "$@" 2>/dev/null | sort | while IFS= read -r f; do ' +
        `awk -v day="$day" 'BEGIN{FS=": +"} /^---/{n++; if(n==2) exit} /^시작:/ && !s {s=$2} /^종료:/ && !e {e=$2} ` +
        `/^진행상태:/ && !p {p=$2; if(p=="") w=1; next} w && /^ *- /{p=$0; sub(/^ *- */,"",p); w=0} ` +
        `END{t=(substr(s,1,10)==day)?substr(s,12,5):"~" substr(e,12,5); printf "%s\t%s\t",t,p}' "$f"; printf "%s\n" "$f"; done`
      const dirs = GROUPS.map(([dir]) => dir)
      const out = (await $.process.run(['sh', '-c', script, '_', VAULT_DIR, day, ...dirs])).stdout
      const rows = out.split('\n').filter(Boolean).map(row => {
        const [t = '', p = '', file = ''] = row.split('\t')
        return { t, p, file: file.replace(/^\.\//, '') }
      })
      for (const [dir, label] of GROUPS) {
        const mine = rows.filter(r => r.file.startsWith(`${dir}/`)).sort((x, y) => x.t.localeCompare(y.t))
        if (!mine.length) continue
        // 분류 사이 빈 줄 한 칸
        if (lines.length) lines.push({ text: ' ', tone: 'muted' })
        lines.push({ text: `■ ${label}`, tone: 'cyan', head: true })
        for (const r of mine) {
          const done = /완료/.test(r.p)
          const name = (r.file.split('/').pop() ?? '').replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2} ।? ?/, '')
          const mark = done ? '✔' : r.p === '일정진행' ? '▶' : '○'
          lines.push({ text: `${r.t.padEnd(6)} ${mark} ${name}`, tone: done ? 'muted' : r.p === '일정진행' ? 'cyan' : 'fg', path: r.file.replace(/\.md$/, '') })
        }
      }
      if (!lines.length) lines = [{ text: `오늘(${day}) 일정 없음`, tone: 'muted' }]
    } else {
      // 세션 작업 폴더 + 주요 저장소: 변경 파일 수 · 아직 푸시 안 한 커밋 수
      const script =
        'for r in . "$HOME/herdr-buttons"; do top=$(git -C "$r" rev-parse --show-toplevel 2>/dev/null) || continue; ' +
        'n=$(git -C "$top" status --short | wc -l | tr -d " "); a=$(git -C "$top" rev-list --count "@{u}..HEAD" 2>/dev/null || echo -); ' +
        'printf "%s\\t%s\\t%s\\n" "$(basename "$top")" "$n" "$a"; done | awk \'!s[$0]++\''
      const out = (await $.process.run(['sh', '-c', script])).stdout
      lines = out.split('\n').filter(Boolean).map(row => {
        const [name = '', n = '0', a = '-'] = row.split('\t')
        const dirty = n !== '0' || (a !== '-' && a !== '0')
        return { text: `${dirty ? '●' : '✔'} ${name} · 변경 ${n}${a === '-' ? '' : ` · 미푸시 ${a}`}`, tone: dirty ? 'cyan' : 'muted' }
      })
      if (!lines.length) lines = [{ text: 'Git 저장소 없음', tone: 'muted' }]
    }
    await update($, extra, e => (same(e[which], lines) ? e : { ...e, [which]: lines }))
  } catch {
    // 읽기 실패 시 이전 값 유지
  }
}
// 흐름도: 세션 로그, 메인 루프 상태(모델·effort·컨텍스트·advisor)
const log = atom({ plugin: 'progress-pane', key: 'log' } as const, [] as LogLine[])
const lead = atom({ plugin: 'progress-pane', key: 'lead' } as const, null as Lead | null)
// 마지막 Jev(jev.py route/review) 결과 — 흐름도 메인 상자 아래 Jev 상자
const jev = atom({ plugin: 'progress-pane', key: 'jev' } as const, null as Jev | null)
// 세션 로그 버퍼 — 메인 도구는 바로 창에 반영, 서브에이전트 도구는 3초 폴링 때 반영
const LOG_MAX = 6
// 세션 로그 모델 칸 폭('haiku 5.5' 9칸)
const LOG_MODEL_W = 9
const logBuf: LogLine[] = []
const pushLog = (l: LogLine) => {
  logBuf.push(l)
  if (logBuf.length > LOG_MAX) logBuf.splice(0, logBuf.length - LOG_MAX)
}
// 흐름도에 그릴 서브에이전트 카드 최대 수
const CARD_MAX = 6
// 제목 옆 작은 버튼 아이콘 (확인 단계의 '정말 종료'·'취소'는 글자 그대로)
const ICON: Record<string, string> = { 종료: '✕' }
const LIVE = new Set(['pending', 'running', 'waiting', 'idle'])

// 끝난 작업을 haiku로 15자 안팎 한 줄 설명으로 요약해 기록에 붙임
async function summarize($: EngineInterface, r: Run) {
  const steps = r.tasks.map(t => `- ${t.subject}`).join('\n')
  const res = await $.model.complete({
    model: 'haiku',
    system: '사용자 요청과 수행 단계를 보고, 한 작업을 10자 이내의 한국어 명사구로 요약한다. 따옴표·마침표·이모지 없이 한 줄만 출력한다. 예: 카드뉴스 설계, 게이지 구분선',
    prompt: `요청: ${r.prompt.slice(0, 600)}\n단계:\n${steps || '(없음)'}\n사용 도구 수: ${r.tools}`,
    maxTokens: 40,
    timeoutMs: 20_000,
  })
  const label = res.isAnswered ? res.text.trim().split('\n')[0]?.slice(0, 30) : undefined
  if (label) await update($, runs, list => list.map(x => (x.id === r.id ? { ...x, label } : x)))
}

// 할 일 목록 갱신
function setTasks($: EngineInterface, fn: (l: Task[]) => Task[]) {
  return update($, run, r => (r ? { ...r, tasks: fn(r.tasks) } : r))
}

// 상태줄 한 줄 요약은 끔 — 같은 내용이 usage-band 게이지 옆 칸에 이미 표시됨
async function refreshStatus($: EngineInterface): Promise<void> {
  $.ui.status(undefined)
}

// 이 세션의 sessionId — 롤백 사본 폴더 이름
let self = ''
// herdr 안이면 이 터미널 주소($HC_TERMINAL_ID) — hc 서브에이전트를 찾는 기준, 밖이면 ''
let hcSelf = ''
// 값이 실제로 바뀔 때만 기록 → 창을 다시 그림. 3초 폴링이 매번 새 배열을 써서 창이 계속 다시 그려지면
// 그리는 순간 누른 클릭이 이전 그림의 버튼으로 가서 사라짐(가끔 여러 번 눌러야 열리던 원인)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// 서브에이전트 목록 갱신
async function pollAgents($: EngineInterface) {
  try {
    const list = await $.agent.list()
    // Agent 도구 서브에이전트 + herdr(hc run --bg) 서브에이전트를 한 목록으로
    const hcRows = hcSelf ? parseHc((await $.process.run(['hc', 'ls']).catch(() => ({ stdout: '' }))).stdout, hcSelf) : []
    // 상태가 안 나온(idle) hc 서브에이전트는 hc get 의 창 제목으로 작업 중·완료를 추정
    // ponytail: 3초마다 idle 인 hc 서브에이전트 수만큼 hc get 실행 — 수십 개 띄우면 hc ls 에 제목이 생길 때 한 번으로 줄이기
    const hc = await Promise.all(
      hcRows.map(async a => {
        if (a.status !== 'idle') return a
        const got = await $.process.run(['hc', 'get', a.id.slice(3)]).catch(() => ({ stdout: '' }))
        let title: unknown
        try {
          title = (JSON.parse(got.stdout) as { title?: unknown }).title
        } catch {
          // 못 읽으면 idle 그대로
        }
        return { ...a, status: hcTitleStatus(title) ?? a.status }
      }),
    )
    const v = [...list.map(a => ({ id: a.id, type: a.type, description: a.description, status: a.status })), ...hc]
    const hid = new Set(await read($, hiddenSubs))
    const was = await read($, seen)
    const kept = mergeSeen(was, v.filter(a => !hid.has(a.id)))
    if (!same(was, kept)) await update($, seen, () => kept)
    const prev = await read($, agents)
    if (!same(prev, v)) {
      await update($, agents, () => v)
      // 지금 작업 중에 새로 나타난 서브에이전트는 그 작업에 기록 (완료 기록에서 다시 보기용)
      const born = newSubs(prev, v)
      if (born.length) await update($, run, r => (r && !r.endedAt ? { ...r, subs: [...new Set([...(r.subs ?? []), ...born])] } : r))
    }
    const now = await $.clock.now()
    for (const a of list) {
      const st = stats.get(a.id)
      if (st && !st.endedAt && !LIVE.has(a.status)) stats.set(a.id, { ...st, endedAt: now })
    }
    const s = Object.fromEntries(stats)
    // 실행 중인 서브에이전트가 있으면 경과 시간이 바뀌므로 기록(3초마다 한 번 다시 그림)
    if (list.some(a => a.status === 'running') || !same(await read($, subStats), s)) await update($, subStats, () => s)
    if (!same(await read($, log), logBuf)) await update($, log, () => [...logBuf])
  } catch {
    // 목록을 못 받으면 이전 값 유지
  }
}

// 롤백용 원본 사본 위치 — 완료 기록이 세션 동안만 유지되므로 /tmp 에 세션별로 둠
const SNAP_ROOT = '/tmp/progress-pane-snapshots'

// 같은 작업·같은 파일의 사본 뜨는 중 — 동시에 온 편집은 첫 사본이 끝날 때까지 기다림(편집된 내용이 원본 사본에 섞이지 않게)
const snapping = new Map<string, Promise<void>>()

// 파일 하나의 원본 기록: 없는 파일(ENOENT)만 snap null(롤백 때 삭제), 사본을 못 남기면 skip(롤백 때 건드리지 않음)
async function capture($: EngineInterface, r: Run, path: string): Promise<FileSnap> {
  let st
  try {
    st = await $.fs.stat(path)
  } catch (err) {
    const missing = String((err as { code?: unknown } | undefined)?.code ?? err).includes('ENOENT')
    return missing ? { path, snap: null } : { path, snap: null, skip: true }
  }
  // 폴더·링크·1MB 초과 파일은 사본 없이 '건너뜀' — 롤백 때 나중 작업의 사본으로 잘못 덮지 않게
  if (st.kind !== 'file' || st.size > SNAP_MAX) return { path, snap: null, skip: true }
  const snap = `${SNAP_ROOT}/${self || 'session'}/${r.rid ?? shortId(r.id)}/${shortId(path)}${shortId(`${path}#`)}`
  try {
    await $.fs.write(snap, await $.fs.read(path))
  } catch {
    return { path, snap: null, skip: true }
  }
  return { path, snap }
}

// Edit·Write·NotebookEdit 직전: 지금 작업에서 처음 고치는 파일이면 원본을 사본으로 남김
async function snapshot($: EngineInterface, path: string) {
  const r = await read($, run)
  if (!r || r.files?.some(f => f.path === path)) return
  const k = `${r.id}\n${path}`
  const inflight = snapping.get(k)
  if (inflight) return inflight
  const job = (async () => {
    const entry = await capture($, r, path)
    await update($, run, x =>
      x && x.id === r.id && !x.files?.some(f => f.path === path) ? { ...x, files: [...(x.files ?? []), entry] } : x,
    )
  })()
  snapping.set(k, job)
  try {
    await job
  } finally {
    snapping.delete(k)
  }
}

// 대상 작업 전 상태로 파일 되돌리기: 그 뒤 작업이 고친 파일도 함께 원래대로
async function rollback($: EngineInterface, id: string) {
  if (await read($, run)) return $.ui.toast('작업 진행 중에는 롤백할 수 없습니다')
  const plan = planRollback(await read($, runs), id)
  if (!plan) return
  let done = 0
  const failed: string[] = []
  for (const [path, snap] of plan.restore) {
    try {
      if (snap === null) await $.process.run(['rm', '-f', path])
      else await $.fs.write(path, await $.fs.read(snap))
      done++
    } catch {
      failed.push(path.split('/').pop() ?? path)
    }
  }
  await update($, runs, list => list.map(x => (plan.ids.includes(x.id) ? { ...x, rolledBack: true } : x)))
  const skipped = plan.skipped.map(p => p.split('/').pop() ?? p)
  $.ui.toast(
    `작업 ${plan.ids.length}개 롤백 · 파일 ${done}개 복원${failed.length ? ` · 실패 ${failed.length}개: ${failed.join(', ').slice(0, 80)}` : ''}${skipped.length ? ` · 사본 없어 건너뜀 ${skipped.length}개: ${skipped.join(', ').slice(0, 80)}` : ''}`,
    { timeoutMs: 10000 },
  )
}

// 롤백(rb:), hc 서브에이전트는 hc kill, 그 외 서브에이전트는 TaskStop
async function stop($: EngineInterface, key: string) {
  await update($, confirm, () => null)
  try {
    if (key.startsWith('rb:')) {
      await rollback($, key.slice(3))
    } else if (key.startsWith('a:hc:')) {
      const r = await $.process.run(['hc', 'kill', key.slice(5)])
      $.ui.toast(r.exitCode === 0 ? 'hc 서브에이전트를 종료했습니다' : `종료 실패: ${(r.stderr || r.stdout).trim().slice(0, 120)}`)
    } else if (key.startsWith('a:')) {
      await $.tool.call({ tool: 'TaskStop', task_id: key.slice(2) })
      $.ui.toast('서브에이전트를 종료했습니다')
    }
  } catch (err) {
    $.ui.toast(`실패: ${String(err).slice(0, 120)}`)
  }
  await pollAgents($)
}

export const register: Register = on => {
  let tick: Timer | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'progress', description: '진행 상황 창 열기' })
    await $.command.register({ name: 'steps-clear', description: '프롬프트 위 단계 목록 비우기' })
    await $.command.register({ name: 'progress-toggle', description: '진행 상황 창 열기/닫기 전환' })
    await loadBtns($)
    const savedSteps = await $.store.get(await stepsKey($))
    if (Array.isArray(savedSteps)) await update($, steps, () => savedSteps as Task[])
    // 이 빌드엔 TodoWrite·TaskCreate 가 없어 단계 줄 데이터를 모델이 직접 보내는 도구를 등록
    await $.tool.register({
      name: 'steps',
      description:
        '여러 단계 작업의 진행 단계를 프롬프트 위 단계 목록(한 단계 한 줄, ✔ 완료 · ◐ 진행 중 · ◌ 대기)에 표시한다. 3단계 이상 작업을 시작할 때 전체 단계를 보내고, 단계가 시작·완료될 때마다 전체 목록을 상태와 함께 다시 보낸다. 단계 이름은 2~8자 한국어 명사구.',
      inputSchema: {
        type: 'object',
        properties: {
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                subject: { type: 'string' },
                status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
              },
              required: ['subject', 'status'],
            },
          },
        },
        required: ['steps'],
      },
      isDeferred: false,
    })

    const savedHistory = (await $.store.get('render-history')) as Record<string, number[]> | undefined
    if (savedHistory) await update($, renderHistory, () => savedHistory)
    for (const [id, st] of Object.entries(await read($, subStats))) if (!stats.has(id)) stats.set(id, st)
    // 다시 로드되면 모듈 버퍼가 비므로 창에 남은 로그로 이어 붙임
    if (!logBuf.length) logBuf.push(...(await read($, log)))

    // 옆 패널은 자동으로 열지 않음 — 진행 상황은 usage-band 게이지 옆 칸에 표시, 창은 /progress 로 수동 열기

    self = await $.session.id().catch(() => '')
    hcSelf = (await $.env.get('HC_TERMINAL_ID').catch(() => undefined)) ?? ''
    // ponytail: 3일 지난 세션의 스냅샷 폴더 정리, 세션이 3일 넘게 이어지면 그 세션 롤백도 사라짐
    void $.process
      .run(['find', SNAP_ROOT, '-mindepth', '1', '-maxdepth', '1', '-mtime', '+3', '-exec', 'rm', '-rf', '{}', '+'])
      .catch(() => undefined)
    void pollAgents($)

    // 3초마다 ps 로 렌더 프로세스 확인(usage-band 표시용) + 서브에이전트 목록·상태 갱신
    // ponytail: ps 폴링이라 진행률(%)은 모름, 평균 소요 시간으로 ETA 추정
    $.clock.every(3000, async () => {
      try {
        const { stdout } = await $.process.run(['ps', '-axo', 'pid=,ppid=,etime=,command='])
        const found = parsePs(stdout)
        const before = await read($, jobs)
        const alive = new Set(found.map(j => j.pid))
        for (const job of before.filter(j => !alive.has(j.pid))) {
          // 3초 미만 단발 프로세스는 기록 안 함
          if (job.seconds < 3) continue
          $.ui.toast(`렌더 끝: ${job.kind} · ${fmt(job.seconds)}`, { timeoutMs: 10000 })
          const h = ((await $.store.get('render-history')) as Record<string, number[]> | undefined) ?? (await read($, renderHistory))
          const saved = { ...h, [job.kind]: [...(h[job.kind] ?? []), job.seconds].slice(-10) }
          await $.store.set('render-history', saved)
          await update($, renderHistory, () => saved)
        }
        if (!same(before, found)) await update($, jobs, () => found)
      } catch {
        // ps 실패 시 이전 값 유지
      }
      await pollAgents($)
      await refreshStatus($)
      // 보고 있는 탭만 새로 읽고, 라이트·다크 모드 변경도 확인
      await loadExtra($, await read($, tab))
      await loadBtns($)
      await refreshScheme($)
    })

    return next(e)
  })

  // 서브에이전트 모델·추론값 기록: Agent 호출에서 effort, 스폰 결과에서 실제 모델·id
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (e.effort) efforts.set(e.tool_use_id, e.effort)
    return next(e)
  })
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    const effort = efforts.get(e.tool_use_id)
    efforts.delete(e.tool_use_id)
    const id = 'agentId' in r ? r.agentId : undefined
    if (id && !stats.has(id)) stats.set(id, { startedAt: await $.clock.now(), tools: 0, lastTool: '' })
    // ponytail: 세션 동안 쌓임(서브에이전트 수백 개면 끝난 것 정리 추가)
    if (id && 'model' in r && r.model) await update($, subMeta, m => ({ ...m, [id]: { model: r.model, effort } }))
    return r
  })

  // 메인 루프 요청마다: 실제 모델·effort·컨텍스트 토큰, advisor 서버 도구 호출 수 기록
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    if (e.agentId) return r
    try {
      const adv = (r.serverToolUses ?? []).filter(u => u.name === 'advisor')
      const u = r.usage
      const ctx = u ? u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens : undefined
      await update($, lead, l => ({
        model: u?.model ?? e.model,
        effort: e.effort,
        ctx: ctx ?? l?.ctx ?? 0,
        advisor: (l?.advisor ?? 0) + adv.length,
        advisorAt: adv.length ? adv[adv.length - 1]!.startedAt : l?.advisorAt,
      }))
    } catch {
      // 기록 실패해도 응답은 그대로
    }
    return r
  })

  on('command.run', { command: 'steps-clear' }, async $ => {
    await saveSteps($, [])
    // 진행 탭 서브에이전트 카드도 비움(지금 목록에 있는 것까지 숨김 — 다시 안 나타나게)
    const ids = [...(await read($, seen)), ...(await read($, agents))].map(a => a.id)
    await update($, hiddenSubs, h => [...new Set([...h, ...ids])])
    await update($, seen, () => [])
    return { text: '단계 목록을 비웠습니다.' }
  })

  // 막대의 ‣ 버튼: 창이 열려 있으면 닫고, 없으면 연다
  on('command.run', { command: 'progress-toggle' }, async $ => {
    const isOpen = (await $.ui.panes()).some(p => p.id === PANE)
    if (isOpen) await $.ui.close({ id: PANE })
    else await openPane($)
    await refreshStatus($)
    return { text: isOpen ? '진행 상황 창을 닫았습니다.' : '진행 상황 창을 열었습니다.' }
  })

  on('command.run', { command: 'progress' }, async $ => {
    await openPane($)
    await refreshStatus($)
    return { text: '진행 상황 창을 열었습니다.' }
  })

  // 턴 시작: 진행 바 초기화 + 1초마다 경과 시간 갱신
  on('turn.start', async ($, e, next) => {
    // 서브에이전트 턴은 메인 작업 진행을 덮어쓰지 않음 (turn.complete 와 같은 기준)
    if (e.agentId) return next(e)
    tick?.cancel()
    const now = await $.clock.now()
    const prev = await read($, run)
    if (prev && !prev.endedAt && prev.tools > 0)
      await update($, runs, list => [{ ...prev, endedAt: now, label: prev.label ?? `${fallback(prev.prompt)}(중단)` }, ...list].slice(0, HISTORY_MAX))
    await update($, run, () => ({ id: e.turnId, rid: shortId(e.turnId), files: [], prompt: stripReminders(e.text), startedAt: now, now, tools: 0, lastTool: '', tasks: [] }))
    tick = $.clock.every(1000, () => {
      void $.clock.now().then(t => update($, run, r => (r && !r.endedAt ? { ...r, now: t } : r)))
    })
    return next(e)
  })

  // 턴 종료(메인 스레드만): 기록 저장, 1분 넘었으면 완료 토스트
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId) return r
    tick?.cancel()
    tick = undefined
    await pollAgents($)
    const now = await $.clock.now()
    const cur = await read($, run)
    if (cur && !cur.endedAt) {
      const done: Run = { ...cur, now, endedAt: now }
      await update($, run, () => null)
      // 도구를 한 번도 안 쓴 대화형 턴은 기록하지 않음
      if (done.tools > 0) {
        await update($, runs, list => [done, ...list].slice(0, HISTORY_MAX))
        void summarize($, done).catch(() => undefined)
      }
      if (now - cur.startedAt >= 60_000) $.ui.toast(`작업 완료 · ${dur(now - cur.startedAt)}`)
    }
    return r
  })

  // 도구 호출 집계 (메인 스레드만). 실패해도 도구 실행은 그대로 통과
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId && next.origin.plugin !== 'progress-pane') await update($, run, r => (r ? { ...r, tools: r.tools + 1, lastTool: e.tool } : r))
    // 세션 로그: 메인은 바로 창에, 서브에이전트는 버퍼에만(3초 폴링 때 반영)
    pushLog({
      t: await $.clock.now(),
      model: e.agentId ? ((await read($, subMeta))[e.agentId]?.model ?? 'sub') : ((await read($, lead))?.model ?? 'main'),
      sub: !!e.agentId,
      tool: shortTool(e.tool),
      arg: argOf(e as unknown as Record<string, unknown>),
    })
    if (!e.agentId) await update($, log, () => [...logBuf])
    // 서브에이전트 도구: 메모리에만 세고 창은 3초 폴링 때 반영
    if (e.agentId) {
      const st = stats.get(e.agentId) ?? { startedAt: await $.clock.now(), tools: 0, lastTool: '' }
      stats.set(e.agentId, { ...st, tools: st.tools + 1, lastTool: e.tool })
    }
    return ran
  }).catch(($, e, next) => next(e))

  // 롤백용 원본 사본: 서브에이전트가 고친 파일도 지금 작업에 포함. 실패해도 도구는 그대로 실행
  // Jev 실행 감지: Bash 로 jev.py route/review 를 돌리면 실행 중 표시 → 끝나면 출력(JSON)을 읽어 Jev 상자에 기록
  // .catch 로 next 를 다시 부르지 않음 — 기록 실패로 명령이 두 번 실행되면 안 되므로 기록만 try 로 감쌈
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const kind = jevKind(e.command)
    if (!kind) return next(e)
    try {
      const t = await $.clock.now()
      await update($, jev, j => ({ ...(j ?? { kind, count: 0, rows: [] }), t, running: true }))
    } catch {
      // 표시 실패해도 명령은 그대로
    }
    const ran = await next(e)
    try {
      const t = await $.clock.now()
      await update($, jev, j => parseJev(kind, ran.text ?? '', t, (j?.count ?? 0) + 1))
    } catch {
      // 기록 실패해도 결과는 그대로
    }
    return ran
  })

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    await snapshot($, e.file_path).catch(() => undefined)
    return next(e)
  })
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    await snapshot($, e.file_path).catch(() => undefined)
    return next(e)
  })
  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    await snapshot($, e.notebook_path).catch(() => undefined)
    return next(e)
  })

  // 할 일 목록 추적: TodoWrite / TaskCreate / TaskUpdate
  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId)
      await setTasks($, () =>
        e.todos.map((t, i) => ({ id: `todo-${i}`, subject: t.activeForm || t.content, status: t.status })),
      )
    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    const id = (ran.result as { task?: { id: string } } | undefined)?.task?.id
    if (!e.agentId && id) await setTasks($, l => [...l, { id, subject: e.subject, status: 'pending' }])
    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    const st = e.status
    if (!e.agentId && (ran.result as { success?: boolean } | undefined)?.success)
      await setTasks($, l =>
        st === 'deleted'
          ? l.filter(t => t.id !== e.taskId)
          : l.map(t => (t.id === e.taskId ? { ...t, subject: e.subject ?? t.subject, status: st ?? t.status } : t)),
      )
    return ran
  }).catch(($, e, next) => next(e))

  // 단계 도구: 받은 전체 목록으로 할 일 목록 교체 (메인 루프만)
  // 엔진은 매처 없는 tool.call 을 모듈당 하나만 받음 → 매처 사용. 등록 도구 이름이 타입에 없어 e 는 직접 형 지정
  on('tool.call', { tool: 'mcp__progress-pane__steps' }, async ($, ev) => {
    const e = ev as unknown as { agentId?: string; steps?: { subject?: unknown; status?: unknown }[] }
    const list = e.steps
    if (!Array.isArray(list)) return { deny: 'steps 배열이 필요합니다' }
    const ok = new Set(['pending', 'in_progress', 'completed'])
    if (!e.agentId) {
      const tasks = list.map((t, i) => ({
        id: `step-${i}`,
        subject: String(t.subject ?? ''),
        status: (ok.has(String(t.status)) ? t.status : 'pending') as Task['status'],
      }))
      const timed = timeSteps(await read($, steps), tasks, await $.clock.now())
      await setTasks($, () => timed)
      await saveSteps($, timed)
    }
    return { result: `단계 ${list.length}개 표시` }
  }).catch(($, e, next) => next(e))

  // 시스템 프롬프트에 단계 도구 사용 규칙 추가 (그 도구가 있는 루프에만)
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    if (!e.tools.includes('mcp__progress-pane__steps')) return r
    return {
      sections: [
        ...r.sections,
        {
          id: 'progress-pane:steps',
          scope: 'session',
          text: [
            '# 진행 단계 표시',
            '3단계 이상으로 나뉘는 작업은 첫 도구 호출 전에 mcp__progress-pane__steps 로 전체 단계를 보낸다(첫 단계 in_progress, 나머지 pending).',
            '단계가 끝나고 다음 단계로 넘어갈 때마다 전체 목록을 상태와 함께 다시 보낸다. 작업이 끝나면 모든 단계를 completed 로 보낸다.',
            '단계 이름은 8자 이내의 한국어 명사구로 쓴다(예: 코드 확인, 테스트·푸시). 질문 답변·한두 번 도구 호출로 끝나는 일에는 쓰지 않는다.',
          ].join('\n'),
        },
      ],
    }
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const view = await read($, tab)
    const more = await read($, extra)
    const lines = view === 'btn' ? [] : more[view]
    const P = PALETTE[await read($, scheme)]
    const picked = await read($, mode)
    // 버튼은 글자색을 못 정해서 칩(밝은 바탕) 위에 올림
    const chip = (key: string, node: RenderChildren, bg: string) => (
      <Box key={`chip:${key}`} backgroundColor={bg} flexShrink={0}>
        {node}
      </Box>
    )
    const tone = (t: ExtraLine['tone']) => (t === 'cyan' ? P.accent : t === 'muted' ? P.muted : P.fg)
    // 좌우 2칸씩 여백 뺀 폭
    const width = Math.max(20, (e.props.bodyColumns ?? 40) - 4)
    // 버튼 탭 본문: 칩을 누르면 아래에 편집 칸이 열림
    let btnBody: RenderChildren = null
    if (view === 'btn') {
      const list = (await read($, btns)) ?? []
      const cur = await read($, sel)
      const b = list.find(x => x.id === cur)
      const go = (next: Btn[] | null) => {
        if (next) void saveBtns($, next)
      }
      const pill = (key: string, text: string, onPress: () => void) => chip(key, <Button key={key} onPress={onPress}>{text}</Button>, P.chipOff)
      const colored = (key: string, text: string, c: { bg: string; fg: string }, onPress: () => void) =>
        chip(key, <Button key={key} onPress={onPress}><Text color={c.fg}>{text}</Text></Button>, c.bg)
      const rule = <Text key="b-rule" color={P.subtle} wrap="truncate">{'─'.repeat(width)}</Text>
      btnBody = (
        <Box key="b-body" flexDirection="column" rowGap={1} marginTop={1}>
          {list.length === 0 ? (
            <Text color={P.muted}>버튼 없음 — 아래에서 추가하거나 기본 버튼 복원</Text>
          ) : (
            <Box flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap">
              {list.map(x => colored(`b-${x.id}`, `${x.id === b?.id ? '▸' : ' '}${x.label}`, effColor(x), () => void update($, sel, () => x.id)))}
            </Box>
          )}
          {rule}
          {b ? (
            <Box key="b-edit" flexDirection="column" rowGap={1}>
              <Text color={P.accent} bold wrap="truncate">{`편집 : ${b.label}`}</Text>
              <Box flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap">
                {pill('b-prev', '▲ 앞', () => go(moveBtn(list, b.id, -1)))}
                {pill('b-next', '▼ 뒤', () => go(moveBtn(list, b.id, 1)))}
                {b.text && pill('b-send', '▶ 보내기', () => sendBtn($, b))}
                {pill('b-del', '삭제', () => {
                  go(removeBtn(list, b.id))
                  void update($, sel, () => null)
                })}
              </Box>
              <Text color={P.muted}>색</Text>
              <Box flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap">
                {COMBOS.map(([fg, bg], i) => colored(`b-combo-${i}`, ' 가나 ', { bg, fg }, () => go(updateBtn(list, b.id, { fg, bg }))))}
                {pill('b-color-reset', '기본색', () => go(updateBtn(list, b.id, { fg: undefined, bg: undefined })))}
              </Box>
              <Input key={`b-name-${b.id}`} label="이름 " value={b.label} submitLabel="저장" onSubmit={v => go(v.trim() ? updateBtn(list, b.id, { label: v.trim() }) : null)} />
              {/* 기본 버튼은 비우면 기본 동작, 채우면 그 말을 채팅에 보냄 / 내가 만든 버튼은 비울 수 없음 */}
              <Input key={`b-text-${b.id}`} label="내용 " placeholder={b.builtin ? `기본 : ${DEFAULT_CMD[b.id] ?? ''}` : undefined} value={b.text} submitLabel="저장" onSubmit={v => go(b.builtin || v.trim() ? updateBtn(list, b.id, { text: v.trim() }) : null)} />
              <Input key={`b-fg-${b.id}`} label="글자 " value={effColor(b).fg} submitLabel="적용" onSubmit={v => { const x = normHex(v); if (x) go(updateBtn(list, b.id, { fg: x })) }} />
              <Input key={`b-bg-${b.id}`} label="배경 " value={effColor(b).bg} submitLabel="적용" onSubmit={v => { const x = normHex(v); if (x) go(updateBtn(list, b.id, { bg: x })) }} />
              {rule}
            </Box>
          ) : (
            <Text key="b-hint" color={P.muted}>버튼을 누르면 편집 칸이 열림</Text>
          )}
          {missingBuiltins(list) > 0 && pill('b-restore', `기본 버튼 ${missingBuiltins(list)}개 복원`, () => go(restoreBuiltins(list)))}
          <Text color={P.muted}>추가</Text>
          <Input key="b-add-label" label="이름 " placeholder="버튼 이름" value={await read($, addLabel)} submitLabel="다음" onInput={v => void update($, addLabel, () => v)} onSubmit={() => void addCustom($)} />
          <Input key="b-add-text" label="내용 " placeholder="보낼 말 또는 /명령" value={await read($, addText)} submitLabel="추가" onInput={v => void update($, addText, () => v)} onSubmit={() => void addCustom($)} />
        </Box>
      )
    }
    return (
      // 창 전체를 바탕색으로 채움(창 높이만큼) · 좌우 2칸씩 같은 여백
      <Box flexDirection="column" paddingX={2} backgroundColor={P.bg} width={e.props.bodyColumns} minHeight={e.props.scroll?.bodyRows}>
        <Text color={P.subtle} wrap="truncate">{'─'.repeat(width)}</Text>
        <Box flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap">
          {TABS.map(([key, label]) =>
            chip(
              `tab-${key}`,
              <Button
                key={`tab-${key}`}
                onPress={() => {
                  void update($, tab, () => key)
                  void loadExtra($, key)
                }}
              >
                {label}
              </Button>,
              view === key ? P.chipOn : P.chipOff,
            ),
          )}
          {chip(
            'mode',
            <Button
              key="mode"
              onPress={() => {
                const next = MODES[(MODES.indexOf(picked) + 1) % MODES.length] ?? 'auto'
                void $.store.set('mode', next).then(async () => {
                  await update($, mode, () => next)
                  await refreshScheme($)
                })
              }}
            >
              {MODE_LABEL[picked]}
            </Button>,
            P.chipOff,
          )}
        </Box>
        <Text color={P.subtle} wrap="truncate">{'─'.repeat(width)}</Text>
        {view === 'btn' && btnBody}
        {view !== 'btn' && lines.length === 0 && <Text color={P.muted}>불러오는 중…</Text>}
        {lines.map((x, i) =>
          x.path ? (
            // 눌러서 옵시디언 노트 열기
            <Button
              key={`${view}:${i}`}
              onPress={() => {
                void $.process.run(['open', `obsidian://open?vault=${VAULT}&file=${encodeURIComponent(x.path ?? '')}`])
              }}
            >
              {x.text}
            </Button>
          ) : (
            <Text key={`${view}:${i}`} color={tone(x.tone)} bold={x.head} wrap="truncate">
              {x.text}
            </Text>
          ),
        )}
      </Box>
    )
  })
}
