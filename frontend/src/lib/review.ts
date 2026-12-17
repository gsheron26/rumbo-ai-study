// Repaso espaciado: ts-fsrs calcula en el front y el backend solo guarda el estado (contrato: PUT /reviews/{id}).
import { createEmptyCard, fsrs, Rating, type Card, type Grade } from 'ts-fsrs'
import type { AnswerResult } from '../api/types.ts'

const scheduler = fsrs()

export function ratingFor(r: AnswerResult): Grade {
  if (r.correcta !== undefined) return r.correcta ? Rating.Good : Rating.Again
  const p = r.puntaje ?? 0
  return p >= 0.9 ? Rating.Good : p >= 0.5 ? Rating.Hard : Rating.Again
}

/** El estado vuelve del JSON con fechas como texto: se reconvierten antes de programar. */
export function reviveCard(state: unknown, now = new Date()): Card {
  if (!state || typeof state !== 'object') return createEmptyCard(now)
  const c = state as Card
  return { ...c, due: new Date(c.due), last_review: c.last_review ? new Date(c.last_review) : undefined }
}

export function schedule(prev: unknown, result: AnswerResult, now = new Date()): Card {
  return scheduler.next(reviveCard(prev, now), now, ratingFor(result)).card
}
