import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseInline, parseMarkdown } from './markdown.ts'

test('citas e inline', () => {
  assert.deepEqual(parseInline('Mide **cuánto** cambia.[^1][^2]'), [
    { t: 'text', v: 'Mide ' }, { t: 'strong', v: 'cuánto' }, { t: 'text', v: ' cambia.' },
    { t: 'cita', n: 1 }, { t: 'cita', n: 2 },
  ])
})

test('HTML crudo queda como texto', () => {
  const b = parseMarkdown('<script>alert(1)</script>')
  assert.deepEqual(b, [{ t: 'p', c: [{ t: 'text', v: '<script>alert(1)</script>' }] }])
})

test('bloques', () => {
  const b = parseMarkdown('## Título\n\nUna línea\nsigue.\n\n- a\n- b\n1. x')
  assert.equal(b.length, 4)
  assert.deepEqual(b[0], { t: 'h', level: 2, c: [{ t: 'text', v: 'Título' }] })
  assert.deepEqual(b[1], { t: 'p', c: [{ t: 'text', v: 'Una línea sigue.' }] })
  assert.equal(b[2].t === 'ul' && b[2].items.length, 2)
  assert.equal(b[3].t, 'ol')
})
