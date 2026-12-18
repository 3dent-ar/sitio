// © 2026 3DENT®. Todos los derechos reservados.
// Lee las publicaciones de un repo de descargas desde el servidor (una vez cada 5 min y para todos los visitantes),
// así la página no depende del límite de pedidos de GitHub de cada visitante.
// Versión para Cloudflare Pages (Pages Function). Ruta: /api/versiones?repo=3dent-ar/...
const REPOS = ['3dent-ar/3dent-visor-descargas', '3dent-ar/3dent-ceph-descargas']

export async function onRequestGet({ request, env }) {
  const repo = new URL(request.url).searchParams.get('repo') || ''
  const json = (cuerpo, status, extra = {}) =>
    new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } })
  if (!REPOS.includes(repo)) return json({ error: 'repo' }, 400)
  const cab = { Accept: 'application/vnd.github+json', 'User-Agent': 'sitio-3dent' }
  if (env.GITHUB_TOKEN) cab.Authorization = 'Bearer ' + env.GITHUB_TOKEN
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, { headers: cab })
    if (!r.ok) throw new Error('GitHub ' + r.status)
    const todas = await r.json()
    const d = todas.map((x) => ({
      tag_name: x.tag_name, name: x.name, draft: x.draft, prerelease: x.prerelease, published_at: x.published_at,
      body: x.body, html_url: x.html_url,
      assets: (x.assets || []).map((a) => ({ name: a.name, browser_download_url: a.browser_download_url, size: a.size, updated_at: a.updated_at }))
    }))
    return json(d, 200, { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600' })
  } catch (e) {
    return json({ error: String(e.message || e) }, 502)
  }
}
