import { match, usePath } from './lib/router.ts'
import { Link, Topbar } from './components/common.tsx'
import { useQuery } from '@tanstack/react-query'
import { api } from './api/index.ts'
import { Status } from './components/common.tsx'
import { Inicio } from './screens/Inicio.tsx'
import { Hoy, lastCourse } from './screens/Hoy.tsx'
import { Material } from './screens/Material.tsx'
import { Formato } from './screens/Formato.tsx'
import { Propuesta } from './screens/Propuesta.tsx'
import { Curso } from './screens/Curso.tsx'
import { Examen } from './screens/Examen.tsx'
import { Reto } from './screens/Reto.tsx'
import { Oral } from './screens/Oral.tsx'
import { Razonamiento } from './screens/Razonamiento.tsx'
import { Resultado } from './screens/Resultado.tsx'

export function App() {
  const path = usePath()
  let m: Record<string, string> | null
  if (path === '/') return <Home />
  if (path === '/nuevo') return <Inicio />
  if ((m = match('/curso/:id/hoy', path))) return <Hoy courseId={+m.id} />
  if (path === '/material') return <Material />
  if (path === '/formato') return <Formato />
  if ((m = match('/curso/:id/propuesta', path))) return <Propuesta courseId={+m.id} />
  if ((m = match('/curso/:id/examen', path))) return <Examen courseId={+m.id} />
  if ((m = match('/curso/:id/reto', path))) return <Reto courseId={+m.id} />
  if ((m = match('/curso/:id/oral', path))) return <Oral courseId={+m.id} />
  if ((m = match('/curso/:id/razonamiento', path))) return <Razonamiento courseId={+m.id} />
  if ((m = match('/curso/:id/resultado', path))) return <Resultado courseId={+m.id} />
  if ((m = match('/curso/:id/m/:mid', path))) return <Curso courseId={+m.id} moduleId={+m.mid} />
  if ((m = match('/curso/:id', path))) return <Curso courseId={+m.id} />
  return (
    <>
      <Topbar />
      <main className="page"><h1>No encontré esta página</h1><Link to="/">Volver al inicio</Link></main>
    </>
  )
}

/** "Hoy" es el inicio cuando ya hay una materia (la última abierta); si no, subir material. */
function Home() {
  const q = useQuery({ queryKey: ['courses'], queryFn: api.listCourses })
  if (q.isPending) return <><Topbar /><main className="page"><Status /></main></>
  const ids = q.data?.map((c) => c.id) ?? []
  const last = lastCourse()
  if (!ids.length) return <Inicio />
  return <Hoy courseId={last && ids.includes(last) ? last : ids[0]} />
}
