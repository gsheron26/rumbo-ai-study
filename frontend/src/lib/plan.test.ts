import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conPreferencia } from './plan.ts'

test('la preferencia pone su formato primero sin perder los demás', () => {
  assert.deepEqual(conPreferencia(['resumen', 'ejemplos'], 'escuchar'), ['narracion', 'resumen', 'ejemplos'])
  assert.deepEqual(conPreferencia(['mapa', 'resumen'], 'ver'), ['mapa', 'resumen'])
  assert.deepEqual(conPreferencia([], 'leer'), ['resumen'])
})
