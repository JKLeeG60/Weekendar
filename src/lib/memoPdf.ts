/**
 * 메모를 PDF로 내보내기 (A4 세로).
 * - 마크다운 메모를 편집기와 같은 규칙으로 HTML 로 바꾸고, 앱의 메모 글꼴·모양 그대로 그린다
 * - 길면 여러 장으로 나누되, 문단·목록·표 같은 덩어리 사이에서 넘긴다 (덩어리 중간이 잘리지 않게)
 * - 한 장씩 그림으로 그려 PDF 에 넣는다 (휴대폰에서 큰 그림 한 장은 그려지지 않을 수 있어서)
 */
export interface PdfPart { title: string; body: string; depth: number }

const W = 794 // A4 너비 (96dpi 기준 px)
const H = 1123 // A4 높이
const PAD = 64 // 여백
const BODY_H = H - PAD * 2 - 28 // 쪽 번호 자리를 뺀 본문 높이

// 화면이 어두운 모드여도 PDF 는 흰 종이에 검은 글씨로
const LIGHT = '--surface:#fff;--surface-2:#f5f5f7;--line:rgba(60,60,67,.18);--line-soft:rgba(60,60,67,.1);--text:#1d1d1f;--muted:#6e6e73;--faint:#a1a1a6;--accent:#007aff;color-scheme:light;'

/** 마크다운 → HTML (편집기와 같은 확장 기능) */
async function mdToHtml(md: string): Promise<string> {
  if (!md.trim()) return ''
  const [{ Editor }, { default: StarterKit }, { TaskItem, TaskList }, { TableKit }, { default: Highlight }, { Markdown }, ext] = await Promise.all([
    import('@tiptap/core'),
    import('@tiptap/starter-kit'),
    import('@tiptap/extension-list'),
    import('@tiptap/extension-table'),
    import('@tiptap/extension-highlight'),
    import('@tiptap/markdown'),
    import('../components/memoExtensions'),
  ])
  const ed = new Editor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false } }),
      Highlight,
      ext.Callout,
      ext.DateLink,
      Markdown,
    ],
    content: md,
    contentType: 'markdown',
  })
  const html = ed.getHTML()
  ed.destroy()
  return html
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

/** 메모 묶음 → PDF 파일 */
export async function memoPdf(parts: PdfPart[], docTitle: string, fileName: string, untitled: string): Promise<File> {
  // 1) 모든 메모를 덩어리(제목·문단·목록·표…) 목록으로
  let html = ''
  for (const [i, p] of parts.entries()) {
    const lv = Math.min(p.depth + 1, 3)
    html += `<h${lv} class="mpdf-title${i === 0 ? ' first' : ''}">${esc(p.title.trim() || untitled)}</h${lv}>`
    html += await mdToHtml(p.body)
  }
  const host = document.createElement('div')
  host.style.cssText = `position:fixed;left:-20000px;top:0;pointer-events:none;${LIGHT}`
  host.innerHTML = `<div class="memo-prose mpdf-flow" style="width:${W - PAD * 2}px;padding:0;min-height:0">${html}</div>`
  document.body.append(host)
  try {
    await document.fonts?.ready
    const flow = host.firstElementChild as HTMLElement
    // 체크박스는 그림에 그대로 나오게 (편집기 밖이라 눌리지 않는다)
    flow.querySelectorAll('input[type=checkbox]').forEach((c) => c.setAttribute('disabled', ''))
    // 정부보고서 계층(□ → ○ → - → *) 들여쓰기도 PDF에 그대로 반영
    let inReport = false
    for (const el of [...flow.children] as HTMLElement[]) {
      const txt = el.textContent ?? ''
      if (el.tagName === 'H1' && txt.startsWith('□')) inReport = true
      else if (el.tagName === 'H2' && txt.startsWith('○')) { inReport = true; el.classList.add('report-h2') }
      else if (inReport && el.tagName === 'UL' && el.dataset.type !== 'taskList') el.classList.add('report-ul')
      else if (el.tagName === 'P' && txt.startsWith('* ')) el.classList.add(inReport ? 'report-star' : 'report-star-plain')
    }
    // 2) 덩어리 사이에서 쪽을 나눈다
    //    긴 목록·표는 항목(줄) 단위로 나눌 수 있게 한 조각씩 따로 센다
    type Unit = { el: HTMLElement; top: number; bottom: number; list?: HTMLElement; head?: HTMLElement | null }
    const units: Unit[] = []
    const box = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom } }
    for (const b of [...flow.children] as HTMLElement[]) {
      const tbl = b.matches('table') ? b : b.querySelector('table')
      const rows = b.matches('ul, ol') ? [...b.children] as HTMLElement[]
        : tbl ? [...tbl.querySelectorAll('tr')] as HTMLElement[] : []
      if (rows.length > 1 && b.offsetHeight > BODY_H / 3) {
        // 표의 머리 줄(th)은 쪽마다 다시 넣는다
        const head = tbl ? (rows.find((r) => r.querySelector('th')) ?? null) : null
        for (const r of rows) if (r !== head) units.push({ el: r, ...box(r), list: b, head })
      } else units.push({ el: b, ...box(b) })
    }
    const pages: Unit[][] = []
    let cur: Unit[] = []
    let top = units[0]?.top ?? 0
    for (const u of units) {
      if (cur.length && u.bottom - top > BODY_H) {
        pages.push(cur)
        cur = []
        // 표 중간에서 넘기면 새 쪽 맨 위에 머리 줄이 다시 들어가므로 그만큼 자리를 잡는다
        top = u.top - (u.head ? u.head.offsetHeight : 0)
      }
      cur.push(u)
    }
    if (cur.length) pages.push(cur)
    // 제목이 쪽 맨 끝에 홀로 남지 않게: 다음 쪽으로 함께 넘긴다
    for (let i = 0; i < pages.length - 1; i++) {
      const last = pages[i][pages[i].length - 1]
      if (/^H[1-3]$/.test(last.el.tagName) && pages[i].length > 1) pages[i + 1].unshift(pages[i].pop()!)
    }
    if (!pages.length) pages.push([])
    /** 한 쪽에 들어갈 조각들을 다시 덩어리로 (같은 목록·표에서 나온 줄은 한 목록·표로 묶는다) */
    const build = (list: Unit[]): Node[] => {
      const out: Node[] = []
      let group: { list: HTMLElement; node: HTMLElement; body: HTMLElement } | null = null
      for (const u of list) {
        if (!u.list) { group = null; out.push(u.el.cloneNode(true)); continue }
        if (!group || group.list !== u.list) {
          let node = u.list.cloneNode(false) as HTMLElement
          let body = node
          if (u.list.matches('ul, ol')) {
            // 번호 목록은 이어지는 번호부터
            if (u.list.tagName === 'OL') node.setAttribute('start', String((Number(u.list.getAttribute('start')) || 1) + [...u.list.children].indexOf(u.el)))
          } else {
            // 표: 겉 상자 → 표 → (머리 줄) → 몸통
            const src = u.list.matches('table') ? u.list : u.list.querySelector('table')!
            const table = src.cloneNode(false) as HTMLElement
            const colgroup = src.querySelector('colgroup')
            if (colgroup) table.append(colgroup.cloneNode(true))
            body = document.createElement('tbody')
            if (u.head) body.append(u.head.cloneNode(true))
            table.append(body)
            if (u.list.matches('table')) node = table
            else node.append(table)
          }
          group = { list: u.list, node, body }
          out.push(node)
        }
        group.body.append(u.el.cloneNode(true))
      }
      return out
    }

    // 3) 한 장씩 그려서 PDF 에 넣는다
    const { toJpeg } = await import('html-to-image')
    const { jsPDF } = await import('jspdf')
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
    const sheet = document.createElement('div')
    sheet.style.cssText = `width:${W}px;height:${H}px;background:#fff;padding:${PAD}px ${PAD}px 0;box-sizing:border-box;position:relative;font-family:inherit;${LIGHT}`
    host.append(sheet)
    for (const [i, list] of pages.entries()) {
      sheet.innerHTML = ''
      const body = document.createElement('div')
      body.className = 'memo-prose mpdf-flow'
      body.style.cssText = `padding:0;min-height:0;height:${BODY_H}px;overflow:hidden`
      body.append(...build(list))
      const foot = document.createElement('div')
      foot.className = 'mpdf-foot'
      foot.textContent = `${docTitle}  ·  ${i + 1} / ${pages.length}`
      sheet.append(body, foot)
      const img = await toJpeg(sheet, { pixelRatio: 2, quality: 0.92, backgroundColor: '#ffffff', cacheBust: true })
      if (i > 0) pdf.addPage('a4', 'portrait')
      pdf.addImage(img, 'JPEG', 0, 0, 210, 297)
    }
    const safe = fileName.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'memo'
    return new File([pdf.output('blob')], `${safe}.pdf`, { type: 'application/pdf' })
  } finally {
    host.remove()
  }
}
