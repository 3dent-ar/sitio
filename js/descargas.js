/*! © 2026 3DENT®. Todos los derechos reservados. */
// Descarga y versiones de cada programa: se leen de las publicaciones (Releases) de su repo público de descargas
// en GitHub. Los instaladores siguen estando en GitHub; esta página solo muestra la última versión y su historial.
// Uso: <script src="/js/descargas.js" data-repo="3dent-ar/3dent-visor-descargas"></script>
(function () {
  const yo = document.currentScript
  const repo = yo.dataset.repo
  const paginaReleases = `https://github.com/${repo}/releases`
  const boton = document.getElementById('descargar')
  const info = document.getElementById('descarga-info')
  const lista = document.getElementById('lista-versiones')

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const fecha = (iso) => new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })
  const mb = (n) => (n / 1048576).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' MB'

  // Solo la parte «Novedades» del texto de cada publicación (lo que sigue son las instrucciones de instalación)
  function novedades(cuerpo) {
    const t = (cuerpo || '').replace(/\r/g, '')
    const i = t.search(/^#{2,4}\s*Novedades/m)
    if (i < 0) return ''
    let resto = t.slice(i).replace(/^.*\n/, '')
    const fin = resto.search(/^---\s*$/m)
    if (fin >= 0) resto = resto.slice(0, fin)
    return resto.trim()
  }

  // Markdown mínimo: títulos, viñetas (con un nivel de sangría), negrita, código y párrafos
  function markdown(md) {
    const linea = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>')
    let html = '', abiertas = []
    const cerrar = (hasta) => { while (abiertas.length > hasta) { html += '</li></ul>'; abiertas.pop() } }
    for (const l of md.split('\n')) {
      const v = l.match(/^(\s*)[-*]\s+(.*)$/)
      if (v) {
        const nivel = Math.min(2, Math.floor(v[1].length / 2) + 1)
        if (nivel > abiertas.length) { while (abiertas.length < nivel) { html += '<ul><li>'; abiertas.push(1) } }
        else { cerrar(nivel); html += '</li><li>' }
        html += linea(v[2])
        continue
      }
      cerrar(0)
      const h = l.match(/^#{1,6}\s+(.*)$/)
      if (h) html += `<h4>${linea(h[1])}</h4>`
      else if (l.trim()) html += `<p>${linea(l)}</p>`
    }
    cerrar(0)
    return html
  }

  async function publicaciones() {
    const clave = 'releases2:' + repo
    try { const c = JSON.parse(sessionStorage.getItem(clave) || 'null'); if (c && Date.now() - c.t < 600000) return c.d } catch (_) {}
    // Primero el servidor del sitio (guarda la respuesta unos minutos); si falla, GitHub directo
    let todas
    try {
      const r = await fetch(`/api/versiones?repo=${encodeURIComponent(repo)}`)
      if (!r.ok) throw new Error('sitio ' + r.status)
      todas = await r.json()
    } catch (_) {
      const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, { headers: { Accept: 'application/vnd.github+json' } })
      if (!r.ok) throw new Error('GitHub ' + r.status)
      todas = await r.json()
    }
    // versión para Mac: publicación «mac» (prerelease) con el .dmg de nombre fijo
    const pm = todas.find((x) => x.tag_name === 'mac' && !x.draft)
    const dmg = pm && (pm.assets || []).find((a) => /\.dmg$/i.test(a.name))
    const mac = dmg ? { url: dmg.browser_download_url, tam: dmg.size, fecha: dmg.updated_at, v: ((pm.name || '').match(/(\d+\.\d+\.\d+)/) || [])[1] || '' } : null
    const d = todas
      .filter((x) => !x.draft && !x.prerelease && /^v\d/.test(x.tag_name))
      .map((x) => ({ v: x.tag_name.replace(/^v/, ''), fecha: x.published_at, cuerpo: x.body, url: x.html_url,
        exe: (x.assets || []).find((a) => /-setup\.exe$/i.test(a.name)) || (x.assets || []).find((a) => /\.exe$/i.test(a.name)) || null }))
      .map((x) => ({ ...x, exe: x.exe && { url: x.exe.browser_download_url, tam: x.exe.size, nombre: x.exe.name } }))
    const res = { d, mac }
    try { sessionStorage.setItem(clave, JSON.stringify({ t: Date.now(), d: res })) } catch (_) {}
    return res
  }

  // Botón de Mac (solo en las páginas que lo tienen y si hay versión para Mac); en una Mac, va primero
  function ponerMac(mac) {
    const bm = document.getElementById('descargar-mac'), im = document.getElementById('descarga-info-mac'), pasos = document.getElementById('instalar-mac')
    if (!bm || !mac) return
    bm.href = mac.url; bm.hidden = false; if (pasos) pasos.hidden = false
    if (im) { im.hidden = false; im.textContent = `${mac.v ? 'Versión ' + mac.v + ' · ' : ''}${mb(mac.tam)} · macOS 10.15 o más nuevo (Intel y Apple)` }
    if (/Mac/i.test(navigator.platform || navigator.userAgent) && boton) {
      const caja = boton.parentNode
      caja.insertBefore(im || bm, caja.firstChild); caja.insertBefore(bm, caja.firstChild)
      bm.classList.remove('secundario'); boton.classList.add('secundario')
    }
  }

  publicaciones().then(({ d, mac }) => {
    ponerMac(mac)
    const ultima = d.find((x) => x.exe) || d[0]
    if (ultima && boton) {
      boton.href = ultima.exe ? ultima.exe.url : ultima.url
      boton.removeAttribute('aria-disabled')
      boton.querySelector('.texto').textContent = 'Descargar para Windows'
      if (info) info.textContent = `Versión ${ultima.v} · ${fecha(ultima.fecha)}${ultima.exe ? ' · ' + mb(ultima.exe.tam) : ''} · Windows 10 y 11 (64 bits)`
    }
    if (lista) {
      lista.innerHTML = d.length ? d.map((x, i) => {
        const n = novedades(x.cuerpo)
        return `<details class="version" ${i === 0 ? 'open' : ''}><summary><b>Versión ${esc(x.v)}</b><span>${fecha(x.fecha)}</span>${i === 0 ? '<span class="ultima">Última</span>' : ''}</summary>
          <div class="texto">${n ? markdown(n) : '<p class="nota">Mejoras y arreglos.</p>'}</div></details>`
      }).join('') : '<p class="nota">Todavía no hay versiones publicadas.</p>'
    }
  }).catch(() => {
    // Sin conexión con GitHub: el botón lleva a la última publicación y el historial, a la lista completa
    const bm = document.getElementById('descargar-mac'), pasos = document.getElementById('instalar-mac')
    if (bm) { bm.hidden = false; if (pasos) pasos.hidden = false }
    if (boton) { boton.href = paginaReleases + '/latest'; boton.removeAttribute('aria-disabled'); boton.querySelector('.texto').textContent = 'Descargar para Windows' }
    if (info) info.textContent = 'Windows 10 y 11 (64 bits). Bajá el archivo terminado en «-setup.exe».'
    if (lista) lista.innerHTML = `<p class="nota">No se pudo cargar el historial. Podés verlo en <a href="${paginaReleases}" rel="noopener">GitHub</a>.</p>`
  })
})()
