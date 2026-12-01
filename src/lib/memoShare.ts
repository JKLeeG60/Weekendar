/**
 * 메모 보내기 · 가져오기 (.md 한 파일)
 * - 메모와 하위 메모를 .md 한 파일로 묶는다. 다른 메모 앱에서 열면 제목(#)과 본문만 보이고,
 *   Weekendar 로 가져오면 숨은 표시(<!-- wk:page 깊이 -->)를 보고 하위 메모 구조를 그대로 되살린다.
 * - 표시가 없는 보통 .md 파일은 메모 하나로 가져온다 (첫 줄이 "# 제목"이면 그게 제목, 아니면 파일 이름)
 */
import type { MemoPage } from './types'
import { memoPreview } from './memo'

/** 메모 하나의 본문 최대 길이 (저장소와 같음) */
export const PAGE_MAX = 20000
/** 한 번에 보낼 수 있는 .md 전체 길이 (DB 와 같음) */
export const SHARE_MAX = 200000

export interface MdPage { title: string; body: string; depth: number }

const MARK = /^<!-- wk:page (\d+) -->[ \t]*$/m
const HEAD = '<!-- weekendar-memo v1 -->'

/** 그 메모와 모든 하위 메모를 목록 순서대로 (깊이와 함께) */
export function treeOf(pages: MemoPage[], rootId: string): { page: MemoPage; depth: number }[] {
  const root = pages.find((p) => p.id === rootId)
  if (!root) return []
  const out: { page: MemoPage; depth: number }[] = []
  const walk = (p: MemoPage, depth: number) => {
    out.push({ page: p, depth })
    for (const k of pages.filter((x) => x.parentId === p.id).sort((a, b) => a.position - b.position)) walk(k, depth + 1)
  }
  walk(root, 0)
  return out
}

/** 메모 묶음 → .md 글 */
export function toMd(list: MdPage[], untitled: string): string {
  const parts = list.map(({ title, body, depth }) => {
    const h = '#'.repeat(Math.min(depth + 1, 6))
    const b = body.trim()
    return `<!-- wk:page ${depth} -->\n${h} ${title.trim() || untitled}\n` + (b ? `\n${b}\n` : '')
  })
  return HEAD + '\n' + parts.join('\n')
}

/** .md 글 → 메모 묶음 (첫 메모의 깊이는 0) */
export function fromMd(md: string, fileName: string): MdPage[] {
  const text = md.replace(/\r\n?/g, '\n').replace(/^﻿/, '')
  const nameTitle = fileName.replace(/\.(md|markdown|txt)$/i, '').trim()
  const split = (chunk: string): { title: string; body: string } => {
    const lines = chunk.replace(/^\n+/, '').split('\n')
    const m = /^#{1,6}\s+(.*)$/.exec(lines[0] ?? '')
    return m ? { title: m[1].trim(), body: lines.slice(1).join('\n').trim() } : { title: '', body: chunk.trim() }
  }
  if (!MARK.test(text)) {
    const { title, body } = split(text.replace(HEAD, ''))
    return [{ title: (title || nameTitle).slice(0, 200), body: body.slice(0, PAGE_MAX), depth: 0 }]
  }
  // ["앞부분", 깊이, 내용, 깊이, 내용, ...]
  const bits = text.split(new RegExp(MARK.source, 'gm'))
  const out: MdPage[] = []
  for (let i = 1; i < bits.length; i += 2) {
    const { title, body } = split(bits[i + 1] ?? '')
    // 깊이는 바로 앞 메모보다 한 단계까지만 깊어질 수 있다
    const want = Math.max(0, Number(bits[i]) || 0)
    const depth = out.length ? Math.min(want, out[out.length - 1].depth + 1) : 0
    out.push({ title: title.slice(0, 200), body: body.slice(0, PAGE_MAX), depth })
  }
  return out.length ? out : [{ title: nameTitle.slice(0, 200), body: '', depth: 0 }]
}

/** 대화 카드에 보여줄 미리보기 한 줄 */
export function mdPreview(list: MdPage[]): string {
  const first = list[0]
  const line = first ? memoPreview(first.body) : ''
  return line.length > 80 ? line.slice(0, 80) + '…' : line
}

/** 파일 이름으로 쓸 수 없는 글자를 바꾼다 */
export function mdFileName(title: string, untitled: string): string {
  const base = (title.trim() || untitled).replace(/[\\/:*?"<>|\n\r\t]/g, '_').slice(0, 80)
  return base + '.md'
}

/** .md 파일 내려받기 */
export function downloadMd(md: string, name: string) {
  const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** 묶음의 부모 관계 계산: 각 메모의 부모 = 바로 앞에서 깊이가 하나 얕은 메모 (없으면 맨 위) */
export function parentsOf(list: MdPage[]): (number | null)[] {
  const stack: number[] = []
  return list.map((p, i) => {
    while (stack.length > p.depth) stack.pop()
    const parent = stack.length ? stack[stack.length - 1] : null
    stack.push(i)
    return parent
  })
}

/** 방금 가져온 메모 (목록에 "새로 추가" 표시, 이 창에서만) */
const NEW_KEY = 'wk-memo-new'
export function markNew(id: string) {
  try {
    const now = Date.now()
    const m = JSON.parse(sessionStorage.getItem(NEW_KEY) || '{}') as Record<string, number>
    m[id] = now
    sessionStorage.setItem(NEW_KEY, JSON.stringify(m))
  } catch { /* 저장소를 못 쓰면 표시만 안 함 */ }
}
export function isNew(id: string): boolean {
  try {
    const at = (JSON.parse(sessionStorage.getItem(NEW_KEY) || '{}') as Record<string, number>)[id]
    return !!at && Date.now() - at < 30 * 60000
  } catch { return false }
}
