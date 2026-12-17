import type { Api, SourceEvent } from './types.ts'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined
  const res = await fetch(`/api${path}`, { headers, ...init })
  if (!res.ok) {
    let msg = res.statusText
    try {
      const body = await res.json()
      msg = body.detail ?? body.error ?? msg
    } catch { /* cuerpo no JSON */ }
    throw new ApiError(res.status, res.status === 413 ? 'El archivo supera el límite de subida' : String(msg))
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const httpApi: Api = {
  listSources: () => req('/sources'),
  uploadSource(file, consent) {
    const fd = new FormData()
    fd.append('file', file, file.name)
    fd.append('consent_external', String(consent))
    return req('/sources', { method: 'POST', body: fd })
  },
  createNote: (n) => req('/notes', json('POST', n)),
  deleteSource: (id) => req(`/sources/${id}`, { method: 'DELETE' }),
  sourceFileUrl: (id) => `/api/sources/${id}/file`,
  getFragment: (id) => req(`/fragments/${id}`),
  patchFragment: (id, patch) => req(`/fragments/${id}`, json('PATCH', patch)),
  createCourse: (c) => req('/courses', json('POST', c)),
  proposal: (id) => req(`/courses/${id}/proposal`, { method: 'POST' }),
  saveModules: (id, modules) => req(`/courses/${id}/modules`, json('PUT', modules)),
  getCourse: (id) => req(`/courses/${id}`),
  listCourses: () => req('/courses'),
  addSources: (id, source_ids) => req(`/courses/${id}/sources`, json('POST', { source_ids })),
  createSession: (id, s) => req(`/courses/${id}/sessions`, json('POST', s)),
  grantConsent: (id) => req(`/courses/${id}/consent`, { method: 'POST' }),
  hoy: (id) => req(`/courses/${id}/hoy`),
  getArtifact(moduleId, tipo, sourceIds, retry) {
    const q = new URLSearchParams()
    if (sourceIds) q.set('source_ids', sourceIds.join(','))
    if (retry) q.set('reintentar', 'true') // solo el botón Reintentar: un GET normal nunca vuelve a gastar
    const qs = q.toString()
    return req(`/modules/${moduleId}/artifacts/${tipo}${qs ? `?${qs}` : ''}`)
  },
  getMarks: (moduleId) => req(`/modules/${moduleId}/marks`),
  getItems: (moduleId, tipo) => req(`/modules/${moduleId}/items?tipo=${tipo}`),
  moreItems: (moduleId) => req(`/modules/${moduleId}/items/more`, { method: 'POST' }),
  answer(itemId, body) {
    if ('audio' in body) {
      const fd = new FormData()
      fd.append('audio', body.audio, body.filename)
      return req(`/items/${itemId}/answer`, { method: 'POST', body: fd })
    }
    return req(`/items/${itemId}/answer`, json('POST', body))
  },
  reviewsDue: () => req('/reviews/due'),
  putReview: (itemId, fsrs_state) => req(`/reviews/${itemId}`, json('PUT', { fsrs_state })),
  subscribe(onEvent) {
    const es = new EventSource('/api/events')
    es.onmessage = (m) => {
      try {
        onEvent(JSON.parse(m.data) as SourceEvent)
      } catch { /* evento malformado: se ignora */ }
    }
    return () => es.close()
  },
}
