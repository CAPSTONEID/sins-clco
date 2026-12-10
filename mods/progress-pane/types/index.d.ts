export type RenderJob = { pid: number; kind: string; command: string; seconds: number }

// 에이전트 관제: Claude 세션(claude agents --json --all 기준)
export type Session = {
  id: string
  // 프로세스 id — 대화형 세션 종료(kill)에 사용
  pid?: number
  name: string
  dir: string
  kind: string
  state: string
  startedAt: number
  isEnded: boolean
  isSelf: boolean
}
// 이 세션의 서브에이전트($.agent.list)
export type AgentRow = { id: string; type: string; description: string; status: string }
// 서브에이전트 작업 상태: 시작·끝 시각, 도구 사용 횟수, 마지막 도구
export type SubStat = { startedAt: number; endedAt?: number; tools: number; lastTool: string }

// startedAt·endedAt: 단계 시작·완료 시각(ms) — 단계 줄 아래 소요시간 표시용
export type Task = { id: string; subject: string; status: 'pending' | 'in_progress' | 'completed'; startedAt?: number; endedAt?: number }
// 작업이 고친 파일: snap 은 고치기 전 원본 사본 경로, null 이면 작업 전엔 없던 파일
// skip 이면 사본을 못 남긴 파일(1MB 초과·폴더·링크) — 롤백 때 건드리지 않음
export type FileSnap = { path: string; snap: string | null; skip?: true }

// 세션 로그 한 줄: 시각, 실행 모델(메인이면 메인 모델), 서브에이전트 여부, 도구, 입력 요약
export type LogLine = { t: number; model: string; sub: boolean; tool: string; arg: string }
// 메인 루프 상태(turn.step 기준): 모델, effort, 컨텍스트 토큰, advisor 호출 수·마지막 시각
export type Lead = { model: string; effort?: string | number; ctx: number; advisor: number; advisorAt?: number }
// Jev 상자: 마지막 jev.py 결과. rows 의 p 는 0~1(route 적합도·review 기준 점수)
// pick·conf: route 추천 레인·확신도 / verdict·score: review 판정·총점 / note: 오류·사람 검토 사유
export type Jev = {
  kind: 'route' | 'review' | 'error'
  t: number
  count: number
  rows: { label: string; p: number }[]
  pick?: string
  conf?: number
  verdict?: string
  score?: number
  note?: string
  // jev.py 실행 중(결과 오기 전)
  running?: boolean
}

export type Run = {
  id: string
  // 5글자 작업 ID (#a3f9k)
  rid?: string
  // 이 작업이 처음 고친 파일들(롤백용)
  files?: FileSnap[]
  // 롤백으로 되돌려진 작업
  rolledBack?: boolean
  prompt: string
  label?: string
  startedAt: number
  endedAt?: number
  now: number
  tools: number
  lastTool: string
  tasks: Task[]
  // 이 작업 중에 새로 나타난 서브에이전트 id (Agent 도구 id 또는 'hc:<주소>') — 완료 기록에서 펼치면 아직 살아 있는 것만 표시
  subs?: string[]
}

declare module 'claude-code' {
  interface PluginState {
    'progress-pane': {
      // 작업 진행 바: 지금 턴과 완료 기록
      run: Run | null
      // 단계 목록(steps 도구) — 세션이 끝나도 유지, /steps-clear 로 비움
      steps: Task[]
      runs: Run[]
      // 렌더 진행(이 창엔 안 그림, usage-band 가 읽음)
      jobs: RenderJob[]
      renderHistory: Record<string, number[]>
      // 에이전트 관제
      agents: AgentRow[]
      // 이 세션에서 본 서브에이전트(진행 탭 카드) — 끝나도 남김, [×] 초기화 또는 새 세션까지
      seen: AgentRow[]
      // [×] 초기화로 숨긴 서브에이전트 id
      hiddenSubs: string[]
      // 서브에이전트 id → 실행 모델·추론값(effort 미지정이면 없음 = 기본)
      subMeta: Record<string, { model: string; effort?: string }>
      // 서브에이전트 id → 작업 상태 (3초 폴링 때만 기록 — 도구마다 다시 그리지 않게)
      subStats: Record<string, SubStat>
      // 확인 대기 중인 항목 ('a:<agentId>#종료' | 'rb:<작업 id>#…')
      confirm: string | null
      // 제목을 눌러 전체 내용을 펼친 항목 키
      expanded: string[]
      // 보고 있는 탭
      tab: 'today' | 'git' | 'btn'
      // 버튼 탭: 저장된 버튼 목록, 편집 중인 버튼 id, 추가 입력칸에 쓰는 글
      btns: { id: string; label: string; text: string; bg?: string; fg?: string; builtin?: true }[] | null
      sel: string | null
      addLabel: string
      addText: string
      scheme: 'light' | 'dark'
      mode: 'auto' | 'light' | 'dark'
      // 일정·사용량·Git 탭에 그릴 줄
      extra: Record<'today' | 'git', { text: string; tone: 'fg' | 'cyan' | 'muted'; path?: string; head?: boolean }[]>
      // 흐름도: 세션 로그(최근 도구 호출), 메인 루프 상태
      log: LogLine[]
      lead: Lead | null
      // 마지막 Jev 결과(세션 동안 유지)
      jev: Jev | null
    }
  }
}
