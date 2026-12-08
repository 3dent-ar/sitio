// © 2026 3DENT®. Todos los derechos reservados.
// Lee las publicaciones de un repo de descargas desde el servidor (una vez cada 5 min y para todos los visitantes),
// así la página no depende del límite de pedidos de GitHub de cada visitante.
const REPOS = ['3dent-ar/3dent-visor-descargas', '3dent-ar/3dent-ceph-descargas']

module.exports = async (req, res) => {
  const repo = String(req.query.repo || '')
  if (!REPOS.includes(repo)) return res.status(400).json({ error: 'repo' })
  const cab = { Accept: 'application/vnd.github+json', 'User-Agent': 'sitio-3dent' }
  if (process.env.GITHUB_TOKEN) cab.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, { headers: cab })
    if (!r.ok) throw new Error('GitHub ' + r.status)
    const todas = await r.json()
    const d = todas.map((x) => ({
      tag_name: x.tag_name, name: x.name, draft: x.draft, prerelease: x.prerelease, published_at: x.published_at,
      body: x.body, html_url: x.html_url,
      assets: (x.assets || []).map((a) => ({ name: a.name, browser_download_url: a.browser_download_url, size: a.size, updated_at: a.updated_at }))
    }))
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600')
    res.status(200).json(d)
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) })
  }
}
