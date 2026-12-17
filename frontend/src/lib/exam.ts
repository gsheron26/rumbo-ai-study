// Sesión de examen en curso (sessionStorage): qué se pidió, las preguntas y cómo fue cada una.
import { api, type AnswerResult, type Item, type ItemTipo } from '../api/index.ts'
import { schedule } from './review.ts'

export interface ExamItem extends Item { moduleId: number }
export interface Exam {
  courseId: number
  tipos: ItemTipo[] // en el orden del recorrido: mc → oral → razonamiento
  timer: number | null // segundos por pregunta de opción múltiple
  items: ExamItem[]
  results: Record<number, AnswerResult>
  due: Record<number, string> // próxima fecha de repaso por ítem (ISO)
  prev?: Record<number, unknown> // estado FSRS antes de este examen: re-corregir no suma otro repaso
}

const KEY = 'rumbo.exam'
export const ORDER: ItemTipo[] = ['mc', 'oral', 'razonamiento']
export const ROUTE: Record<ItemTipo, string> = { mc: 'reto', oral: 'oral', razonamiento: 'razonamiento' }

/** Reparte el examen entre módulos (uno de cada por turno) hasta el cupo de cada tipo. */
export function pickExam(byModule: ExamItem[][], cupo: Record<ItemTipo, number>): ExamItem[] {
  const out: ExamItem[] = []
  for (const tipo of ORDER) {
    const queues = byModule.map((items) => items.filter((i) => i.tipo === tipo))
    for (let k = 0; out.filter((i) => i.tipo === tipo).length < cupo[tipo] && queues.some((q) => q.length > k); k++) {
      for (const q of queues) if (q[k] && out.filter((i) => i.tipo === tipo).length < cupo[tipo]) out.push(q[k])
    }
  }
  return out
}

export function getExam(courseId: number): Exam | null {
  try {
    const e = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Exam | null
    return e?.courseId === courseId ? e : null
  } catch {
    return null
  }
}

export function saveExam(e: Exam) {
  try { sessionStorage.setItem(KEY, JSON.stringify(e)) } catch { /* sin storage: la sesión vive hasta recargar */ }
}

export function nextRoute(e: Exam, current: ItemTipo) {
  const next = e.tipos.find((t) => ORDER.indexOf(t) > ORDER.indexOf(current) && e.items.some((i) => i.tipo === t))
  return `/curso/${e.courseId}/${next ? ROUTE[next] : 'resultado'}`
}

/** Guarda el resultado y programa el próximo repaso con ts-fsrs. */
export async function record(e: Exam, item: ExamItem, result: AnswerResult): Promise<Exam> {
  // El resultado se guarda antes de cualquier espera, releyendo la sesión para no pisar respuestas concurrentes.
  const base = getExam(e.courseId) ?? e
  saveExam({ ...base, results: { ...base.results, [item.id]: result } })
  let prev = base.prev?.[item.id]
  if (!base.prev || !(item.id in base.prev)) {
    // shortcut: GET /reviews/due solo trae tarjetas vencidas; una no vencida se reprograma como nueva.
    const due = await api.reviewsDue().catch(() => [])
    prev = due.find((d) => d.item_id === item.id)?.fsrs_state ?? null
  }
  const card = schedule(prev, result)
  const latest = getExam(e.courseId) ?? base
  const next: Exam = {
    ...latest,
    due: { ...latest.due, [item.id]: card.due.toISOString() },
    prev: { ...latest.prev, [item.id]: prev },
  }
  saveExam(next)
  await api.putReview(item.id, card).catch(() => { /* si falla, el repaso queda solo en esta sesión */ })
  return getExam(e.courseId) ?? next
}
