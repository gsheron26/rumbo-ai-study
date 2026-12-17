// Documento del iframe aislado (ver components/Sandbox.tsx).
export type Kind = 'mapa' | 'diagrama'

const RENDER: Record<Kind, string> = {
  diagrama: `
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral' });
    mermaid.render('d', DATA).then(({ svg }) => { root.innerHTML = svg; done(); }).catch(fail);`,
  mapa: `
    const { root: tree } = new markmap.Transformer().transform(DATA);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.style.width = '100%'; svg.style.height = '520px';
    root.appendChild(svg);
    markmap.Markmap.create(svg, { duration: 0 }, tree);
    done();`,
}

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"
// Escapar "<" evita que el contenido cierre la etiqueta <script> del srcdoc.
const safeScript = (js: string) => js.replace(/<\/(script)/gi, '<\\/$1')

export function buildDoc(kind: Kind, libs: string[], data: string) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>body{margin:0;padding:12px;font-family:system-ui,sans-serif;background:#fff}#root svg{max-width:100%;height:auto}</style>
</head><body><div id="root"></div>
${libs.map((l) => `<script>${safeScript(l)}</script>`).join('\n')}
<script>
const root = document.getElementById('root');
const DATA = ${JSON.stringify(data).replace(/</g, '\\u003c')};
const done = () => parent.postMessage({ h: document.documentElement.scrollHeight }, '*');
const fail = (e) => { root.textContent = 'No pude dibujar esto: ' + (e && e.message || e); parent.postMessage({ error: String(e && e.message || e) }, '*'); };
try { ${RENDER[kind]} } catch (e) { fail(e); }
</script></body></html>`
}
