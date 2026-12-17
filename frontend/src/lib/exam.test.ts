import { test } from 'node:test'
import assert from 'node:assert/strict'

// sessionStorage mínimo para node; la API real falla (sin servidor) y record() lo tolera.
const store = new Map<string, string>()
Object.assign(globalThis, {
  sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
})
const { record, saveExam, getExam, pickExam } = await import('./exam.ts')

test('re-corregir una respuesta no suma un repaso extra', async () => {
  const item = { id: 7, tipo: 'oral' as const, enunciado: 'x', fragment_id: 1, moduleId: 1 }
  saveExam({ courseId: 1, tipos: ['oral'], timer: null, items: [item], results: {}, due: {} })
  const first = await record(getExam(1)!, item, { feedback: '', puntaje: 0.2 })
  const second = await record(first, item, { feedback: '', puntaje: 1 })
  assert.equal(second.prev?.[7], null) // sigue programando desde el estado previo al examen
  assert.equal(second.results[7].puntaje, 1)
  assert.ok(second.due[7] > first.due[7]) // el acierto programa más lejos que el fallo, sin apilar
})

test('el examen se reparte entre módulos y respeta el cupo por tipo', () => {
  const mk = (m: number, tipo: 'mc' | 'oral' | 'razonamiento', n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: m * 100 + i + (tipo === 'mc' ? 0 : tipo === 'oral' ? 20 : 40), tipo, enunciado: '', fragment_id: 1, moduleId: m }))
  const mods = [1, 2, 3].map((m) => [...mk(m, 'mc', 10), ...mk(m, 'oral', 2), ...mk(m, 'razonamiento', 1)])
  const ex = pickExam([...mods, []], { mc: 10, oral: 2, razonamiento: 1 })
  const mc = ex.filter((i) => i.tipo === 'mc')
  assert.equal(mc.length, 10)
  assert.deepEqual(mc.slice(0, 3).map((i) => i.moduleId), [1, 2, 3]) // uno de cada módulo por turno
  assert.deepEqual(ex.filter((i) => i.tipo === 'oral').map((i) => i.moduleId), [1, 2])
  assert.equal(ex.filter((i) => i.tipo === 'razonamiento').length, 1)
})
