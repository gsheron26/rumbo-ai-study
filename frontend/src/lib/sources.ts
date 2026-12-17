// Lista de fuentes + estado en vivo por SSE (solo eventos de tipo `source`).
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Source } from '../api/index.ts'

export function useSources() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['sources'], queryFn: api.listSources })
  const [progress, setProgress] = useState<Record<number, number>>({})

  useEffect(
    () =>
      api.subscribe((e) => {
        if (e.tipo !== 'source') return
        if (e.progress !== undefined) setProgress((p) => ({ ...p, [e.id]: e.progress! }))
        qc.setQueryData<Source[]>(['sources'], (old) =>
          old?.map((s) => (s.id === e.id ? { ...s, status: e.status as Source['status'] } : s)),
        )
        // Al terminar, refrescamos para traer marks_count/error del backend.
        if (e.status === 'ready' || e.status === 'error') qc.invalidateQueries({ queryKey: ['sources'] })
      }),
    [qc],
  )
  return { ...q, progress }
}
