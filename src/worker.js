// © 2026 3DENT®. Todos los derechos reservados.
// Worker del sitio: responde /api/versiones y todo lo demás lo sirven los archivos estáticos.
// /api/versiones?repo=3dent-ar/...: lee las publicaciones de un repo de descargas (cada 5 min para todos los visitantes),
// así la página no depende del límite de pedidos de GitHub de cada visitante.
// /api/licencia y el panel de equipos de 3DENT® Studio: licencias.js y panel.js.
import { licencia } from './licencias.js'
import { esPanel, panel } from './panel.js'

const REPOS = ['3dent-ar/3dent-visor-descargas', '3dent-ar/3dent-ceph-descargas']

const json = (cuerpo, status, extra = {}) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } })

async function versiones(request, env) {
  const repo = new URL(request.url).searchParams.get('repo') || ''
  if (!REPOS.includes(repo)) return json({ error: 'repo' }, 400)
  const cab = { Accept: 'application/vnd.github+json', 'User-Agent': 'sitio-3dent' }
  if (env.GITHUB_TOKEN) cab.Authorization = 'Bearer ' + env.GITHUB_TOKEN
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, { headers: cab, cf: { cacheTtl: 300, cacheEverything: true } })
    if (!r.ok) throw new Error('GitHub ' + r.status)
    const todas = await r.json()
    const d = todas.map((x) => ({
      tag_name: x.tag_name, name: x.name, draft: x.draft, prerelease: x.prerelease, published_at: x.published_at,
      body: x.body, html_url: x.html_url,
      assets: (x.assets || []).map((a) => ({ name: a.name, browser_download_url: a.browser_download_url, size: a.size, updated_at: a.updated_at }))
    }))
    return json(d, 200, { 'Cache-Control': 'public, max-age=300' })
  } catch (e) {
    return json({ error: String(e.message || e) }, 502)
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/versiones' && request.method === 'GET') return versiones(request, env)
    if (pathname === '/api/licencia' && request.method === 'POST') return licencia(request, env)
    if (await esPanel(pathname, env)) return panel(request, env)
    return env.ASSETS.fetch(request)
  }
}
