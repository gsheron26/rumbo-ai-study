// Markdown mínimo y seguro: produce un árbol de datos que React renderiza como texto (nunca HTML).
// Cubre lo que generan los resúmenes: títulos, párrafos, listas, **negrita**, *cursiva*, `código` y citas [^N].
// shortcut: sin tablas, enlaces ni anidado de listas; si los resúmenes los empiezan a usar, pasar a react-markdown.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong' | 'em' | 'code'; v: string }
  | { t: 'cita'; n: number }

export type Block =
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }

const INLINE = /\*\*(.+?)\*\*|\*(.+?)\*|_(.+?)_|`(.+?)`|\[\^(\d+)\]/g

export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of s.matchAll(INLINE)) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) })
    if (m[1] !== undefined) out.push({ t: 'strong', v: m[1] })
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ t: 'em', v: m[2] ?? m[3] })
    else if (m[4] !== undefined) out.push({ t: 'code', v: m[4] })
    else out.push({ t: 'cita', n: Number(m[5]) })
    last = m.index + m[0].length
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) })
  return out
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = []
  let para: string[] = []
  const flush = () => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join(' ')) })
    para = []
  }
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim()
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    const li = /^(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line)
    if (!line) flush()
    else if (h) { flush(); blocks.push({ t: 'h', level: h[1].length, c: parseInline(h[2]) }) }
    else if (li) {
      flush()
      const t = li[1] ? 'ul' : 'ol'
      const prev = blocks[blocks.length - 1]
      if (prev && prev.t === t) prev.items.push(parseInline(li[3]))
      else blocks.push({ t, items: [parseInline(li[3])] })
    } else para.push(line)
  }
  flush()
  return blocks
}
