import { httpApi } from './http.ts'
import { mockApi } from './mock.ts'

export const MOCK = import.meta.env?.VITE_MOCK === '1' // `?.`: los tests corren en node sin Vite
export const api = MOCK ? mockApi : httpApi
export * from './types.ts'
