import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// BASIC_AUTH="usuario:clave" pide login a todo (app y /api) al compartir por túnel; sin la variable no cambia nada.
function basicAuth(cred: string | undefined): Plugin {
  const expected = cred && 'Basic ' + Buffer.from(cred).toString('base64')
  const mw: Connect.NextHandleFunction = (req, res, next) => {
    if (!expected || req.headers.authorization === expected) return next()
    res.statusCode = 401
    res.setHeader('WWW-Authenticate', 'Basic realm="Rumbo", charset="UTF-8"')
    res.end('Login requerido')
  }
  return {
    name: 'basic-auth',
    configureServer: s => { s.middlewares.use(mw) },
    configurePreviewServer: s => { s.middlewares.use(mw) },
  }
}

const allowedHosts = process.env.ALLOWED_HOSTS?.split(',') // p. ej. ".trycloudflare.com"

export default defineConfig({
  plugins: [basicAuth(process.env.BASIC_AUTH), react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    allowedHosts,
    // API_TARGET permite apuntar a otro backend (p. ej. otra sesión en 8001) sin tocar el default.
    proxy: { '/api': { target: process.env.API_TARGET ?? 'http://127.0.0.1:8000', changeOrigin: false } },
  },
  preview: { host: '127.0.0.1', allowedHosts },
})
