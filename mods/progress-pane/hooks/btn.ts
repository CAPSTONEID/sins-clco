// 터미널 버튼: 눌러서 Claude 채팅에 보낼 말(또는 /명령) 목록을 다루는 순수 함수 모음
// 목록은 $.store 'buttons' 에 저장하고, 프롬프트 위 띠와 사이드 패널 버튼 탭이 같이 씀

// builtin: usage-band 하단 줄에 원래 있던 기본 버튼(동작은 usage-band 코드에 있고 text 는 비어 있음)
export type Btn = { id: string; label: string; text: string; bg?: string; fg?: string; builtin?: true }

// usage-band 의 BTNS 와 같은 기본 버튼(플러그인 간 import 불가라 복제): 저장값이 아직 없을 때 첫 목록
export const BUILTINS: readonly Btn[] = [
  { id: 'nativecompact', label: 'Compact', text: '', bg: '#ffff4f', builtin: true },
  { id: 'clear', label: 'Clear', text: '', bg: '#fcc7c1', builtin: true },
  { id: 'resume', label: 'Resume', text: '', bg: '#16f529', builtin: true },
  { id: 'wiki', label: 'Wiki Throw', text: '', bg: '#70e1f5', builtin: true },
  { id: 'compact', label: 'Compact to Obsidian', text: '', bg: '#cfd1ef', builtin: true },
  { id: 'save', label: 'Save & Exit', text: '', bg: '#c3fdb8', builtin: true },
  { id: 'exit', label: 'Exit', text: '', bg: '#e5e5e5', builtin: true },
]
// 기본 버튼의 기본 동작 설명(내용 칸 placeholder): text 를 채우면 이 동작 대신 그 말을 채팅에 보냄
export const DEFAULT_CMD: Record<string, string> = {
  nativecompact: '/compact',
  clear: '/clear (확인 후)',
  resume: '/resume',
  wiki: '/sins-wiki-pass 를 입력창에 넣기',
  compact: '대화 요약을 옵시디언에 저장 요청',
  save: '세션 저장 후 /exit',
  exit: '/exit',
}
// 지워서 빠진 기본 버튼을 목록 끝에 다시 붙임
export const restoreBuiltins = (list: Btn[]): Btn[] => [...list, ...BUILTINS.filter(d => !list.some(b => b.id === d.id))]
export const missingBuiltins = (list: Btn[]): number => BUILTINS.filter(d => !list.some(b => b.id === d.id)).length

export const DEFAULT_BG = '#fde68a'
// 컬러 콤보: [글자색, 배경색]
export const COMBOS: readonly (readonly [string, string])[] = [
  ['#ff4103', '#001621'],
  ['#fe7f2d', '#212223'],
  ['#0047ff', '#f8f7f4'],
  ['#00ffaf', '#2f00ff'],
  ['#ffd60a', '#ff004d'],
  ['#21f1a8', '#171717'],
  ['#e4fd97', '#2d3e2c'],
  ['#171717', '#c6ff34'],
  ['#edddb5', '#488067'],
  ['#dcd166', '#0b2a7a'],
  ['#113f59', '#f4cca5'],
  ['#fd1843', '#fff9fa'],
  ['#f3d98f', '#7298c7'],
  ['#a4d8ff', '#35393c'],
]

// 저장값에서 쓸 수 있는 항목만 추림: 저장된 적이 없으면(undefined) 기본 버튼 7개
export const readBtns = (v: unknown): Btn[] =>
  v === undefined ? [...BUILTINS] : Array.isArray(v) ? v.filter((b): b is Btn => !!b && typeof b.id === 'string' && typeof b.label === 'string' && typeof b.text === 'string') : []

// 배경 밝기(WCAG 상대 휘도)로 대비가 큰 쪽(검정/흰색) 글자색
export function textOn(hex: string): string {
  const ch = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  const L = 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5)
  return 1.05 / (L + 0.05) > (L + 0.05) / 0.05 ? '#ffffff' : '#111111'
}
export function effColor(b: Btn): { bg: string; fg: string } {
  const bg = b.bg ?? DEFAULT_BG
  return { bg, fg: b.fg ?? textOn(bg) }
}

// 직접 입력한 색 정리: #RRGGBB / RRGGBB / #RGB → "#rrggbb", 형식이 틀리면 null
export function normHex(text: string): string | null {
  let v = text.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(v)) v = v.replace(/./g, '$&$&')
  return /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : null
}

// 앞(-1)·뒤(+1)로 한 칸, 끝이면 null
export function moveBtn(list: Btn[], id: string, d: -1 | 1): Btn[] | null {
  const i = list.findIndex(b => b.id === id)
  const j = i + d
  const a = list[i]
  const b = list[j]
  if (!a || !b) return null
  const out = [...list]
  out[i] = b
  out[j] = a
  return out
}
export const updateBtn = (list: Btn[], id: string, patch: Partial<Btn>): Btn[] => list.map(b => (b.id === id ? { ...b, ...patch } : b))
export const removeBtn = (list: Btn[], id: string): Btn[] => list.filter(b => b.id !== id)
// 이름이 비면 내용 앞 12자를 이름으로 씀, 내용이 비면 추가 안 함(null)
export function addBtn(list: Btn[], id: string, label: string, text: string): Btn[] | null {
  const t = text.trim()
  return t ? [...list, { id, label: label.trim() || t.slice(0, 12), text: t }] : null
}
