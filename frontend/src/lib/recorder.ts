// Grabación con MediaRecorder. El mime cambia según el navegador, así que la extensión del archivo lo sigue.
import { useEffect, useRef, useState } from 'react'

export interface Recording { blob: Blob; filename: string; url: string }

const extFor = (mime: string) => (mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm')

export function useRecorder() {
  const rec = useRef<MediaRecorder | null>(null)
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const done = useRef<(r: Recording) => void>(() => {})

  useEffect(() => {
    if (!recording) return
    const t = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [recording])

  useEffect(() => () => rec.current?.stream.getTracks().forEach((t) => t.stop()), [])

  async function start() {
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const r = new MediaRecorder(stream)
      const chunks: Blob[] = []
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(chunks, { type: r.mimeType || 'audio/webm' })
        const filename = `grabacion-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${extFor(blob.type)}`
        done.current({ blob, filename, url: URL.createObjectURL(blob) })
      }
      rec.current = r
      r.start()
      setSeconds(0)
      setRecording(true)
    } catch (e) {
      setError(e instanceof DOMException && e.name === 'NotAllowedError'
        ? 'No tengo permiso para usar el micrófono.'
        : 'No pude empezar a grabar en este navegador.')
    }
  }

  function stop(): Promise<Recording> {
    return new Promise((resolve) => {
      done.current = resolve
      rec.current?.stop()
      setRecording(false)
    })
  }

  return { recording, seconds, error, start, stop }
}
