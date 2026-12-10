import { expect, test } from 'claude-code/testing'
import { addBtn, BUILTINS, effColor, missingBuiltins, moveBtn, normHex, readBtns, removeBtn, restoreBuiltins, updateBtn } from '../hooks/btn'

const L = [{ id: 'a', label: 'A', text: 'a' }, { id: 'b', label: 'B', text: 'b' }, { id: 'c', label: 'C', text: 'c' }]

test('읽기는 형식이 맞는 항목만', () => {
  expect(readBtns([L[0], { id: 1 }, null, 'x'])).toEqual([L[0]])
})
test('이동·수정·삭제·추가', () => {
  expect(moveBtn(L, 'a', -1)).toBeNull()
  expect(moveBtn(L, 'c', 1)).toBeNull()
  expect(moveBtn(L, 'a', 1)?.map(b => b.id)).toEqual(['b', 'a', 'c'])
  expect(updateBtn(L, 'b', { bg: '#000000' })[1]?.bg).toBe('#000000')
  expect(removeBtn(L, 'b').map(b => b.id)).toEqual(['a', 'c'])
  expect(addBtn(L, 'd', '', '  /yt-plan 주간  ')?.at(-1)).toEqual({ id: 'd', label: '/yt-plan 주간', text: '/yt-plan 주간' })
  expect(addBtn(L, 'd', 'x', '   ')).toBeNull()
})
test('색: 기본 배경에 대비 글자, 직접 입력 정리', () => {
  expect(effColor({ ...L[0]!, bg: '#000000' }).fg).toBe('#ffffff')
  expect(effColor(L[0]!).fg).toBe('#111111')
  expect(normHex('#ABC')).toBe('#aabbcc')
  expect(normHex('zz')).toBeNull()
})

test('저장된 적 없으면 기본 버튼 7개, 지운 기본 버튼은 복원', () => {
  expect(readBtns(undefined).map(b => b.id)).toEqual(BUILTINS.map(b => b.id))
  expect(readBtns([])).toEqual([])
  expect(missingBuiltins([])).toBe(7)
  const some = removeBtn([...BUILTINS], 'exit')
  expect(missingBuiltins(some)).toBe(1)
  expect(restoreBuiltins(some).at(-1)?.id).toBe('exit')
})
