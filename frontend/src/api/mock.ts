// Backend falso en memoria que sigue docs/contrato-api.md (v0 + propuesta v0.1). Se activa con `npm run mock`.
import type {
  Api, Artifact, ArtifactTipo, Course, Fragment, Hoy, Item, Module, NewSession, ReviewDue, Source, SourceEvent,
} from './types.ts'
import { ApiError } from './http.ts'

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms))
const clone = <T>(x: T): T => structuredClone(x)

// --- PDF de ejemplo generado en el momento (offsets del xref calculados, así pdf.js lo abre) ---
const PDF_LINES: [number, number, string][] = [
  // [página, y desde abajo, texto]
  [1, 720, 'Apuntes clase 2 - Elasticidad precio'],
  [1, 680, 'La elasticidad precio mide cuanto cambia la cantidad demandada'],
  [1, 664, 'cuando el precio sube o baja un 1 %.'],
  [1, 620, 'Si |E| > 1 la demanda es elastica: subir el precio baja el ingreso total.'],
  [2, 720, 'Excedente del consumidor'],
  [2, 680, 'Excedente = lo que habria pagado menos lo que pague.'],
]
const bboxOf = (y: number, text: string): [number, number, number, number] => [
  72, 792 - y - 12, 72 + text.length * 5.6, 792 - y + 4,
]

export function makePdf(): Blob {
  const pages = [1, 2]
  const objs: string[] = []
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`
  const fontId = 3 + pages.length * 2
  pages.forEach((p, i) => {
    const content = PDF_LINES.filter((l) => l[0] === p)
      .map(([, y, t]) => `BT /F1 11 Tf 72 ${y} Td (${t.replace(/[()\\]/g, '\\$&')}) Tj ET`)
      .join('\n')
    objs[3 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`
    objs[4 + i * 2] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  })
  objs[fontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = out.length
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new Blob([out], { type: 'application/pdf' })
}

// Tono suave de 3 s para la narración y el audio de clase.
function makeWav(seconds = 3): Blob {
  const rate = 8000, n = rate * seconds
  const buf = new DataView(new ArrayBuffer(44 + n * 2))
  const str = (o: number, s: string) => [...s].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); buf.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt ')
  buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, 1, true)
  buf.setUint32(24, rate, true); buf.setUint32(28, rate * 2, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true)
  str(36, 'data'); buf.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) buf.setInt16(44 + i * 2, Math.sin((i / rate) * 2 * Math.PI * 330) * 3000 * Math.min(1, (n - i) / 800), true)
  return new Blob([buf], { type: 'audio/wav' })
}

let pdfUrl = '', wavUrl = ''
const fileUrl = (kind: Source['kind']) => {
  if (kind === 'audio') return (wavUrl ||= URL.createObjectURL(makeWav()))
  return (pdfUrl ||= URL.createObjectURL(makePdf()))
}

// --- Datos ---
let nextId = 100
const sources: Source[] = [
  { id: 1, filename: 'Apuntes clase 2.pdf', kind: 'pdf', status: 'ready', marks_count: 1 },
  { id: 2, filename: 'Clase 3 – elasticidad.mp3', kind: 'audio', status: 'ready', marks_count: 0 },
  { id: 3, filename: 'Foto pizarra.jpg', kind: 'image', status: 'ready', marks_count: 1 },
  { id: 4, filename: 'Mis notas P·C·F', kind: 'note', status: 'ready', marks_count: 1 },
]
const frag = (f: Partial<Fragment> & Pick<Fragment, 'id' | 'source_id' | 'kind' | 'text'>): Fragment => ({
  page: null, bbox: null, t_start: null, t_end: null, color: null, origin: 'text_layer', confidence: null,
  confirmed_by_user: false, ...f,
})
const L = (i: number) => PDF_LINES[i]
const fragments: Fragment[] = [
  frag({ id: 11, source_id: 1, kind: 'text', page: 1, bbox: bboxOf(L(1)[1], L(1)[2]), text: L(1)[2] + ' ' + L(2)[2] }),
  frag({ id: 12, source_id: 1, kind: 'highlight', page: 1, bbox: bboxOf(L(3)[1], L(3)[2]), text: 'subir el precio baja el ingreso total', color: '#FFE066', origin: 'annotation' }),
  frag({ id: 13, source_id: 1, kind: 'text', page: 2, bbox: bboxOf(L(5)[1], L(5)[2]), text: L(5)[2] }),
  frag({ id: 21, source_id: 2, kind: 'transcript', t_start: 860, t_end: 880, text: 'si la elasticidad es mayor que uno, el ingreso total cae cuando sube el precio', origin: 'asr', confidence: 0.91 }),
  frag({ id: 31, source_id: 3, kind: 'handwriting', text: 'Bienes de lujo → más elásticos (muchos sustitutos)', origin: 'vlm', confidence: 0.62 }),
  frag({ id: 41, source_id: 4, kind: 'note', text: 'Si el bien es de lujo, subir el precio espanta más clientes que si es básico · 02/12/2026 · Libro de micro, p. 112', origin: 'user', confirmed_by_user: true }),
]
const PROPOSAL_A: Module[] = [
  { id: 1, orden: 1, titulo: 'Qué es la elasticidad precio y cómo se calcula', fragment_ids: [11, 12, 21, 31, 41] },
  { id: 2, orden: 2, titulo: 'Excedente del consumidor y del productor', fragment_ids: [13] },
]
// Curso 1 sembrado para poder abrir /curso/1 directo (los demás viven en memoria hasta recargar).
const courses: Course[] = [{ id: 1, titulo: 'Parcial de Microeconomía', modules: PROPOSAL_A, formatos: ['resumen', 'narracion', 'mapa'] }]

const RESUMEN: Record<number, { markdown: string; citas: Artifact['citas'] }> = {
  1: {
    markdown: `## Qué es la elasticidad precio

La elasticidad precio de la demanda mide cuánto cambia, en porcentaje, la cantidad que la gente compra cuando el precio sube o baja un 1 %.[^1]

Si su valor absoluto es **mayor que 1**, la demanda es *elástica*: subir el precio hace caer el ingreso total.[^2][^3]

Los bienes con muchos sustitutos, o que no son de primera necesidad, suelen ser más elásticos.[^4]

- Elástica: |E| > 1
- Inelástica: |E| < 1

<script>alert('esto no debe ejecutarse')</script>`,
    citas: [
      { fragment_id: 11, inicio: 0, fin: 60, verificada: 'si' },
      { fragment_id: 12, inicio: 0, fin: 37, verificada: 'si' },
      { fragment_id: 21, inicio: 0, fin: 40, verificada: 'si' },
      { fragment_id: 31, inicio: 0, fin: 20, verificada: 'parcial' },
    ],
  },
  2: {
    markdown: `## Excedente del consumidor

El excedente es la diferencia entre lo que habrías pagado y lo que pagaste.[^1]`,
    citas: [{ fragment_id: 13, inicio: 0, fin: 40, verificada: 'si' }],
  },
}
const EJEMPLOS = `## Elasticidad precio

La demanda es elástica si |E| > 1: subir el precio baja el ingreso total.[^1]

Ejemplo: una cafetería con otras tres en la cuadra sube el café de 2,50 a 3,00 y pasa de 400 a 280 cafés; el ingreso cae de 1 000 a 840.

Cómo aplicarlo: antes de subir un precio, preguntate cuántos sustitutos tiene tu cliente a mano.`
const sessions: (NewSession & { courseId: number })[] = []
const MAPA = `# Elasticidad
## Precio
- |E| > 1 elástica
- |E| < 1 inelástica
## Ingreso total
- Elástica: subir precio → baja
## Determinantes
- Sustitutos
- Lujo vs. necesidad`
const DIAGRAMA = `flowchart LR
  A[Sube el precio] --> B{¿Demanda elástica?}
  B -- Sí --> C[Cae mucho la cantidad] --> D[Baja el ingreso total]
  B -- No --> E[Cae poco la cantidad] --> F[Sube el ingreso total]`

const ITEMS: (Item & { correcta?: string })[] = [
  { id: 501, tipo: 'mc', enunciado: 'Una cafetería enfrenta una demanda con elasticidad −2. Si sube el precio, su ingreso total…', opciones: ['Sube', 'Baja', 'No cambia', 'Depende del costo'], correcta: 'Baja', fragment_id: 21 },
  { id: 502, tipo: 'mc', enunciado: '¿Qué mide la elasticidad precio de la demanda?', opciones: ['El cambio % de la cantidad ante un cambio de 1 % del precio', 'El precio máximo que paga el consumidor', 'La pendiente de la oferta', 'El ingreso total'], correcta: 'El cambio % de la cantidad ante un cambio de 1 % del precio', fragment_id: 11 },
  { id: 503, tipo: 'mc', enunciado: 'Un bien con muchos sustitutos suele tener una demanda…', opciones: ['Inelástica', 'Elástica', 'Perfectamente inelástica', 'Sin relación'], correcta: 'Elástica', fragment_id: 31 },
  { id: 504, tipo: 'oral', enunciado: 'Explícame con tus palabras por qué una aerolínea baja sus precios en temporada baja.', fragment_id: 21 },
  { id: 505, tipo: 'razonamiento', enunciado: 'Lucía tiene una cafetería frente a la universidad, con otras tres en la misma cuadra. En marzo subió el precio del café de 2,50 a 3,00 (+20 %) y pasó de vender 400 a 280 cafés al día (−30 %). ¿Fue buena decisión subir el precio? Justifica con el concepto y con los números.', fragment_id: 12 },
  { id: 601, tipo: 'mc', enunciado: 'El excedente del consumidor es…', opciones: ['Lo que habría pagado menos lo que pagó', 'El precio menos el costo', 'La cantidad sobrante', 'El ingreso total'], correcta: 'Lo que habría pagado menos lo que pagó', fragment_id: 13 },
]
const itemModule = (id: number) => (id >= 600 ? 2 : 1)

// Cada artefacto pasa por pending → running → ready en sucesivas consultas; el diagrama del módulo 2 falla.
const artifactCalls = new Map<string, number>()
const reviews = new Map<number, ReviewDue>()

const listeners = new Set<(e: SourceEvent) => void>()
const emit = (e: SourceEvent) => listeners.forEach((l) => l(e))
const notFound = () => { throw new ApiError(404, 'No encontrado') }
const kindOf = (f: File): Source['kind'] =>
  f.type === 'application/pdf' || f.name.endsWith('.pdf') ? 'pdf'
    : f.type.startsWith('image/') ? 'image'
      : f.type.startsWith('audio/') || /\.(mp3|m4a|wav|webm|ogg)$/i.test(f.name) ? 'audio'
        : 'docx'

export const mockApi: Api = {
  async listSources() { await wait(); return clone(sources) },
  async uploadSource(file) {
    await wait(400)
    if (file.size > 50 * 1024 * 1024) throw new ApiError(413, 'El archivo supera el límite de subida')
    const s: Source = { id: nextId++, filename: file.name, kind: kindOf(file), status: 'queued', marks_count: 0 }
    sources.push(s)
    const fails = /error/i.test(file.name)
    const steps: [number, Partial<Source>, number?][] = [
      [600, { status: 'processing' }, 10], [1500, {}, 45], [2600, {}, 80],
      [3600, fails ? { status: 'error', error: 'No pude leer este archivo' } : { status: 'ready', marks_count: 2 }],
    ]
    for (const [ms, patch, progress] of steps) {
      setTimeout(() => { Object.assign(s, patch); emit({ tipo: 'source', id: s.id, status: s.status, progress }) }, ms)
    }
    return clone(s)
  },
  async createNote(n) {
    await wait()
    const s: Source = { id: nextId++, filename: `Nota · ${n.fecha}`, kind: 'note', status: 'ready', marks_count: 1 }
    sources.push(s)
    fragments.push(frag({ id: nextId++, source_id: s.id, kind: 'note', origin: 'user', confirmed_by_user: true,
      text: [n.pensamiento, n.cita && `«${n.cita}»`, n.fuente].filter(Boolean).join(' · ') }))
    return clone(s)
  },
  async deleteSource(id) {
    await wait()
    const i = sources.findIndex((s) => s.id === id)
    if (i < 0) notFound()
    sources.splice(i, 1)
  },
  sourceFileUrl(id) { return fileUrl(sources.find((s) => s.id === id)?.kind ?? 'pdf') },
  async getFragment(id) { await wait(100); return clone(fragments.find((f) => f.id === id) ?? notFound()) },
  async patchFragment(id, patch) {
    await wait()
    const f = fragments.find((x) => x.id === id) ?? notFound()
    Object.assign(f, patch)
    return clone(f)
  },
  async createCourse(c) {
    await wait()
    const id = nextId++
    courses.push({ ...c, id, modules: [], examen_fecha: c.examen_fecha ?? null })
    return { id }
  },
  async proposal(courseId) {
    await wait(900)
    const c = courses.find((x) => x.id === courseId) ?? notFound()
    const variant = (artifactCalls.get(`prop${courseId}`) ?? 0) % 2
    artifactCalls.set(`prop${courseId}`, variant + 1)
    const modules: Module[] = variant === 0
      ? clone(PROPOSAL_A)
      : [
        { id: 1, orden: 1, titulo: 'Elasticidad: definición y determinantes', fragment_ids: [11, 31, 41] },
        { id: 3, orden: 2, titulo: 'Elasticidad e ingreso total', fragment_ids: [12, 21] },
        { id: 2, orden: 3, titulo: 'Excedente', fragment_ids: [13] },
      ]
    c.modules = modules
    return { modules: clone(modules) }
  },
  async saveModules(courseId, modules) {
    await wait()
    const c = courses.find((x) => x.id === courseId) ?? notFound()
    c.modules = modules.map((m) => ({ ...m, id: m.id ?? nextId++ }))
    return clone(c.modules)
  },
  async getCourse(courseId) {
    await wait()
    return clone(courses.find((x) => x.id === courseId) ?? notFound())
  },
  async listCourses() {
    await wait()
    return courses.map((c) => ({ id: c.id, titulo: c.titulo, examen_fecha: c.examen_fecha ?? null })).reverse()
  },
  async addSources(courseId, ids) {
    await wait()
    const c = courses.find((x) => x.id === courseId) ?? notFound()
    const nuevas = ids.filter((i) => !c.source_ids?.includes(i))
    c.source_ids = [...(c.source_ids ?? []), ...nuevas]
    for (const i of nuevas) c.modules.push({ id: nextId++, orden: c.modules.length + 1, titulo: sources.find((s) => s.id === i)?.filename ?? 'Material nuevo', fragment_ids: [] })
    return clone(c)
  },
  async grantConsent(courseId) {
    await wait()
    const c = courses.find((x) => x.id === courseId) ?? notFound()
    c.sin_consentimiento = false
    return clone(c)
  },
  async createSession(courseId, s) {
    await wait()
    sessions.push({ ...s, courseId })
    return { id: sessions.length }
  },
  // shortcut: el plan del mock es fijo (modo según la fecha, módulos en orden); el real está en backend/estudio/plan.py.
  async hoy(courseId): Promise<Hoy> {
    await wait()
    const c = courses.find((x) => x.id === courseId) ?? notFound()
    const dias = c.examen_fecha ? Math.ceil((Date.parse(c.examen_fecha) - Date.now()) / 86_400_000) : null
    const modo = dias === null || dias > 21 ? 'largo' : dias <= 7 ? 'corto' : 'medio'
    const last = sessions.filter((s) => s.courseId === courseId && s.nota).at(-1)
    const mod = c.modules[sessions.filter((s) => s.courseId === courseId).length % Math.max(1, c.modules.length)]
    const due = [...reviews.values()].find((r) => Date.parse(r.due_at) <= Date.now())
    const item = due && ITEMS.find((i) => i.id === due.item_id)
    return {
      modo, dias, sin_habito: (c.minutos_dia ?? 45) <= 10, minutos: c.minutos_dia ?? 45,
      formato: c.preferencia === 'escuchar' ? 'narracion' : c.preferencia === 'ver' ? 'mapa' : 'resumen',
      retomar: last ? { texto: last.nota!, module_id: last.module_id ?? null, propia: true }
        : { texto: mod ? `Seguís en el módulo ${mod.orden}: ${mod.titulo}.` : 'Todavía no hay módulos.', module_id: mod?.id ?? null, propia: false },
      module_id: mod?.id ?? null,
      diagnostico: modo === 'corto' && !sessions.some((s) => s.courseId === courseId) ? c.modules.map((m) => m.id) : [],
      simulacro: dias !== null && dias <= 1,
      repaso: item ? { ...clone({ ...item, correcta: undefined }), module_id: itemModule(item.id), fsrs_state: due!.fsrs_state } : null,
      modulos: c.modules.map((m, i) => ({ id: m.id, orden: m.orden, titulo: m.titulo, nivel: i === 0 ? 'alta' : 'media',
        senales: i === 0 ? ['aparece en 3 fuentes', '1 marca en el material'] : ['sin señales: estimación neutra'], dominio: null, sesiones: 0 })),
    }
  },
  async getArtifact<T extends ArtifactTipo>(moduleId: number, tipo: T): Promise<Artifact<T>> {
    await wait(150)
    const key = `${moduleId}/${tipo}`
    const n = (artifactCalls.get(key) ?? 0) + 1
    artifactCalls.set(key, n)
    if (tipo === 'resumen' && n === 1) artifactCalls.set(key, (n + 1))
    if (n === 1) return { estado: 'pending' }
    if (n === 2) return { estado: 'running' }
    if (tipo === 'diagrama' && moduleId !== 1) return { estado: 'error' }
    const r = RESUMEN[moduleId] ?? { markdown: '_Este módulo todavía no tiene resumen de ejemplo._', citas: [] }
    const payloads = {
      resumen: { markdown: r.markdown },
      narracion: { audio_url: fileUrl('audio') },
      mapa: { markdown: MAPA },
      diagrama: { mermaid: DIAGRAMA },
      examen: {},
      ejemplos: { markdown: EJEMPLOS },
    }
    const citas = tipo === 'resumen' ? clone(r.citas) : tipo === 'ejemplos' ? [{ fragment_id: 12, inicio: 0, fin: 37, verificada: 'si' as const }] : []
    return { estado: 'ready', payload: payloads[tipo] as Artifact<T>['payload'], citas }
  },
  async getMarks(moduleId) {
    await wait()
    const ids = moduleId === 2 ? [] : [12, 31, 41]
    return clone(fragments.filter((f) => ids.includes(f.id) || (f.kind === 'note' && f.id >= 100)))
  },
  async getItems(moduleId, tipo) {
    await wait()
    return ITEMS.filter((i) => i.tipo === tipo && itemModule(i.id) === moduleId)
      .map(({ correcta: _c, ...i }) => clone(i))
  },
  // shortcut: el mock no genera preguntas nuevas; el real las pide al LLM (POST /items/more).
  async moreItems() {
    await wait()
    return []
  },
  async answer(itemId, body) {
    await wait(700)
    const it = ITEMS.find((i) => i.id === itemId) ?? notFound()
    if (it.tipo === 'mc' && 'respuesta' in body) {
      const ok = body.respuesta === it.correcta
      return { correcta: ok, respuesta_correcta: it.correcta, fragment_id: it.fragment_id,
        feedback: ok ? 'Bien: lo explica tu material.' : `Tu material dice otra cosa: la respuesta es «${it.correcta}».` }
    }
    if (it.tipo === 'oral') {
      const transcripcion = 'transcripcion' in body ? body.transcripcion
        : 'Ehh… porque en temporada baja hay menos gente que quiere viajar, entonces la demanda es más… elástica, la gente puede elegir otra fecha u otro transporte.'
      const ingreso = /ingreso/i.test(transcripcion)
      return {
        transcripcion, puntaje: ingreso ? 1 : 0.67, feedback: ingreso ? 'Cubriste los tres criterios.' : 'Te faltó conectar con el ingreso total.',
        criterios: [
          { nombre: 'Usa el concepto de elasticidad', estado: /el[aá]stic/i.test(transcripcion) ? 'cumple' : 'falta', evidencia: 'Dijiste: «la demanda es más… elástica».' },
          { nombre: 'Da un motivo de por qué es elástica', estado: 'cumple', evidencia: 'Dijiste: «puede elegir otra fecha u otro transporte» (sustitutos).' },
          { nombre: 'Conecta con el ingreso total', estado: ingreso ? 'cumple' : 'parcial', evidencia: ingreso ? undefined : 'Te faltó decir que, al ser elástica, bajar el precio aumenta el ingreso total.', fragment_id: 21 },
        ],
      }
    }
    const txt = 'respuesta' in body ? body.respuesta : ''
    const numeros = /840|1\s?000/.test(txt)
    return {
      puntaje: numeros ? 1 : 0.67, nivel: numeros ? 'solido' : 'en_camino',
      feedback: numeros ? 'Sólido: concepto, contexto y números.' : 'Para llegar a «Sólido», cierra con los números del ingreso.',
      criterios: [
        { nombre: 'Identifica la demanda como elástica (|E| = 30/20 = 1,5)', estado: /el[aá]stic/i.test(txt) ? 'cumple' : 'falta' },
        { nombre: 'Usa el contexto: hay sustitutos cerca', estado: /cafeter|sustitut/i.test(txt) ? 'cumple' : 'falta' },
        { nombre: 'Calcula el ingreso total: bajó de 1 000 a 840 al día', estado: numeros ? 'cumple' : 'falta', fragment_id: 12 },
      ],
    }
  },
  async reviewsDue() {
    await wait()
    const now = Date.now()
    return clone([...reviews.values()].filter((r) => Date.parse(r.due_at) <= now))
  },
  async putReview(itemId, fsrs_state) {
    await wait(100)
    const due = (fsrs_state as { due?: string | Date })?.due
    reviews.set(itemId, { item_id: itemId, due_at: new Date(due ?? Date.now()).toISOString(), fsrs_state })
    return {}
  },
  subscribe(onEvent) {
    listeners.add(onEvent)
    return () => listeners.delete(onEvent)
  },
}
