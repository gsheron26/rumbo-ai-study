# Frontend de EstudioApp (Rumbo)

React + Vite + TypeScript + TanStack Query. Contrato: `../docs/contrato-api.md`.

```sh
npm install
npm run mock   # sin backend: datos de ejemplo en memoria (modo demo), http://127.0.0.1:5173
npm run dev    # con backend en 127.0.0.1:8000 (Vite reenvía /api)
npm test       # tests unitarios (node --test)
npm run build  # tsc + vite build
```

En modo demo, `/curso/1` abre un curso ya creado. Subir un archivo con "error" en el nombre simula un fallo de lectura.
Los datos del modo demo viven en memoria: al recargar, vuelven al estado inicial.
