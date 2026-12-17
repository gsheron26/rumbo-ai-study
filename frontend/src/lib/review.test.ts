import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Rating } from 'ts-fsrs'
import { ratingFor, schedule } from './review.ts'

test('rating según la respuesta', () => {
  assert.equal(ratingFor({ feedback: '', correcta: true }), Rating.Good)
  assert.equal(ratingFor({ feedback: '', correcta: false }), Rating.Again)
  assert.equal(ratingFor({ feedback: '', puntaje: 1 }), Rating.Good)
  assert.equal(ratingFor({ feedback: '', puntaje: 0.67 }), Rating.Hard)
  assert.equal(ratingFor({ feedback: '', puntaje: 0.2 }), Rating.Again)
  assert.equal(ratingFor({ feedback: '' }), Rating.Again)
})

test('un fallo vuelve antes que un acierto, y el estado sobrevive al JSON', () => {
  const now = new Date('2026-12-05T10:00:00Z')
  const ok = schedule(null, { feedback: '', correcta: true }, now)
  const bad = schedule(null, { feedback: '', correcta: false }, now)
  assert.ok(bad.due < ok.due)
  const revived = JSON.parse(JSON.stringify(ok))
  const later = new Date(ok.due.getTime() + 60_000)
  const again = schedule(revived, { feedback: '', correcta: true }, later)
  assert.ok(again.due > ok.due)
  assert.equal(again.reps, ok.reps + 1)
})
