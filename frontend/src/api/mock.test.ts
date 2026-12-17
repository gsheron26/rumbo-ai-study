import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePdf, mockApi } from './mock.ts'

test('el PDF de ejemplo lo abre pdf.js y el texto está donde dice el bbox', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const data = new Uint8Array(await makePdf().arrayBuffer())
  const doc = await pdfjs.getDocument({ data }).promise
  assert.equal(doc.numPages, 2)
  const page = await doc.getPage(1)
  const text = await page.getTextContent()
  const line = text.items.find((i) => 'str' in i && i.str.startsWith('Si |E|'))
  assert.ok(line && 'transform' in line)
  const f = await mockApi.getFragment(12)
  const yTop = 792 - line.transform[5] // pt desde arriba
  assert.ok(f.bbox && f.bbox[1] <= yTop && yTop <= f.bbox[3], `línea en y=${yTop}, bbox ${f.bbox}`)
})

test('los artefactos pasan por pending → running → ready, y hay un caso de error', async () => {
  const seq = [] as string[]
  for (let i = 0; i < 3; i++) seq.push((await mockApi.getArtifact(1, 'mapa')).estado)
  assert.deepEqual(seq, ['pending', 'running', 'ready'])
  for (let i = 0; i < 2; i++) await mockApi.getArtifact(2, 'diagrama')
  assert.equal((await mockApi.getArtifact(2, 'diagrama')).estado, 'error')
})
