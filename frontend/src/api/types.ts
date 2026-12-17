// Tipos del contrato de API v0 + propuesta v0.1 (docs/contrato-api.md). Fuente de verdad: ese archivo.

export type SourceKind = 'pdf' | 'docx' | 'image' | 'audio' | 'note'
export type SourceStatus = 'queued' | 'processing' | 'ready' | 'error'

export interface Source {
  id: number
  filename: string
  kind: SourceKind
  status: SourceStatus
  error?: string
  marks_count: number
}

export type FragmentKind =
  | 'text' | 'highlight' | 'underline' | 'strike' | 'ink' | 'handwriting' | 'comment' | 'transcript' | 'note'
export type FragmentOrigin = 'text_layer' | 'annotation' | 'color_mask' | 'vlm' | 'asr' | 'user'

export interface Fragment {
  id: number
  source_id: number // v0.1
  kind: FragmentKind
  page: number | null
  bbox: [number, number, number, number] | null // pt PDF, origen arriba-izq
  t_start: number | null
  t_end: number | null
  text: string
  color: string | null
  origin: FragmentOrigin
  confidence: number | null
  confirmed_by_user: boolean
}

export type Formato = 'resumen' | 'narracion' | 'mapa' | 'diagrama' | 'examen' | 'ejemplos'

export interface Module {
  id: number
  orden: number
  titulo: string
  fragment_ids: number[]
}

export type ModuleEdit = Omit<Module, 'id'> & { id?: number }

export type Preferencia = 'leer' | 'escuchar' | 'ver'

/** v0.2: configuración por materia, una vez. */
export interface CourseConfig {
  tipo_examen?: ItemTipo[] | null
  minutos_dia?: number | null
  preferencia?: Preferencia | null
  que_entra?: string | null
}

export interface Course extends CourseConfig {
  id: number
  titulo: string
  modules: Module[]
  examen_fecha?: string | null // v0.1 opcional
  formatos?: Formato[] // v0.1 opcional
  source_ids?: number[] // v0.1 opcional
  sin_consentimiento?: boolean // v0.2: alguna fuente se subió sin permiso para la IA
}

export interface NewCourse extends CourseConfig {
  titulo: string
  examen_fecha?: string
  source_ids: number[]
  formatos: Formato[]
}

export interface CourseSummary { id: number; titulo: string; examen_fecha: string | null }

export interface ModuloPlan {
  id: number
  orden: number
  titulo: string
  nivel: 'alta' | 'media' | 'baja' // estimación de que lo tomen, no garantía
  senales: string[]
  dominio: number | null
  sesiones: number
}

/** v0.2: GET /courses/{id}/hoy */
export interface Hoy {
  modo: 'corto' | 'medio' | 'largo'
  dias: number | null
  sin_habito: boolean
  minutos: number
  formato: 'resumen' | 'narracion' | 'mapa'
  retomar: { texto: string; module_id: number | null; propia: boolean }
  module_id: number | null
  diagnostico: number[]
  simulacro: boolean
  repaso: (Item & { module_id: number; fsrs_state: unknown }) | null
  modulos: ModuloPlan[]
}

export interface NewSession { tipo?: 'estudio' | 'simulacro'; module_id?: number | null; nota?: string; explicacion?: string }

export type ArtifactTipo = Formato
export type Estado = 'pending' | 'running' | 'ready' | 'error'

export interface Cita {
  fragment_id: number
  inicio: number
  fin: number
  verificada: 'si' | 'no' | 'parcial'
}

export interface Payloads {
  resumen: { markdown: string }
  narracion: { audio_url: string }
  mapa: { markdown: string }
  diagrama: { mermaid: string }
  examen: Record<string, unknown>
  ejemplos: { markdown: string }
}

export interface Artifact<T extends ArtifactTipo = ArtifactTipo> {
  estado: Estado
  payload?: Payloads[T]
  citas?: Cita[]
  error?: string
}

export type ItemTipo = 'mc' | 'oral' | 'razonamiento'

export interface Item {
  id: number
  tipo: ItemTipo
  enunciado: string
  opciones?: string[]
  fragment_id: number
  respondida?: boolean // v0.2: ya tiene un intento
}

export interface Criterio {
  nombre: string
  estado: 'cumple' | 'parcial' | 'falta'
  evidencia?: string
  fragment_id?: number
}

export interface AnswerResult {
  correcta?: boolean
  feedback: string
  transcripcion?: string
  puntaje?: number // 0..1 (el backend recibe 0-10 del modelo y lo normaliza)
  respuesta_correcta?: string // v0.1 (mc)
  fragment_id?: number // v0.1
  criterios?: Criterio[] // v0.1 (oral, razonamiento)
  nivel?: 'por_reforzar' | 'en_camino' | 'solido' // v0.1 (razonamiento)
}

export interface ReviewDue {
  item_id: number
  due_at: string
  fsrs_state?: unknown // v0.1
}

export interface NewNote {
  pensamiento: string
  cita?: string
  fuente?: string
  fecha: string
  consent_external?: boolean // v0.1 opcional
}

export interface SourceEvent {
  tipo: 'source' | 'artifact' | 'job'
  id: number
  status: string
  progress?: number // v0.1 opcional
}

export interface Api {
  listSources(): Promise<Source[]>
  uploadSource(file: File, consentExternal: boolean): Promise<Source>
  createNote(note: NewNote): Promise<Source>
  deleteSource(id: number): Promise<void>
  sourceFileUrl(id: number): string
  getFragment(id: number): Promise<Fragment>
  patchFragment(id: number, patch: { text?: string; confirmed_by_user?: boolean }): Promise<Fragment>
  createCourse(c: NewCourse): Promise<{ id: number }>
  proposal(courseId: number): Promise<{ modules: Module[] }>
  saveModules(courseId: number, modules: ModuleEdit[]): Promise<unknown>
  getCourse(courseId: number): Promise<Course>
  listCourses(): Promise<CourseSummary[]>
  addSources(courseId: number, sourceIds: number[]): Promise<Course>
  createSession(courseId: number, s: NewSession): Promise<{ id: number }>
  grantConsent(courseId: number): Promise<Course>
  hoy(courseId: number): Promise<Hoy>
  getArtifact<T extends ArtifactTipo>(moduleId: number, tipo: T, sourceIds?: number[], retry?: boolean): Promise<Artifact<T>>
  getMarks(moduleId: number): Promise<Fragment[]>
  getItems(moduleId: number, tipo: ItemTipo): Promise<Item[]>
  moreItems(moduleId: number): Promise<Item[]>
  answer(itemId: number, body: { respuesta: string } | { transcripcion: string } | { audio: Blob; filename: string }): Promise<AnswerResult>
  reviewsDue(): Promise<ReviewDue[]>
  putReview(itemId: number, fsrsState: unknown): Promise<unknown>
  subscribe(onEvent: (e: SourceEvent) => void): () => void
}
