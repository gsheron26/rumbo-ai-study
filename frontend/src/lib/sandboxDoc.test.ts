import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDoc } from './sandboxDoc.ts'

test('el contenido no puede cerrar el <script> ni saltarse la CSP', () => {
  const doc = buildDoc('diagrama', ['var s = "</script><b>x"'], 'A --> B</script><img src=x onerror=alert(1)>')
  assert.equal(doc.match(/<\/script>/gi)?.length, 2) // solo los dos <script> propios
  assert.ok(doc.includes("default-src 'none'"))
  assert.ok(!doc.includes('<img src=x'))
})
