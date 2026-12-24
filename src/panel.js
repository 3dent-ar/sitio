// © 2026 3DENT®. Todos los derechos reservados.
// Panel de equipos de 3DENT® Studio y 3DENT® Ceph: aprobar, bloquear, eliminar y anotar de quién es cada uno.
// La dirección y la clave NO están en este código (el repositorio es público): son los secretos PANEL_RUTA y PANEL_CLAVE del
// Worker en Cloudflare. Sin los dos, el panel no existe (404). Cambiar la clave cierra las sesiones abiertas.
import { PROGRAMAS, PRUEBA, ahora, anotar, b64, claves, contar, json, origenDe, preparar, restaDe } from './licencias.js'

const SESION = 30 * 86400
const ESTADOS = { autorizar: 'autorizado', bloquear: 'bloqueado' }
const enc = new TextEncoder()

const rutaDe = (env) => String(env.PANEL_RUTA || '').trim().replace(/^\/+|\/+$/g, '')

async function iguales(a, b) {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))))
  let dif = 0
  for (let i = 0; i < x.length; i++) dif |= x[i] ^ y[i]
  return dif === 0
}

export async function esPanel(pathname, env) {
  const ruta = rutaDe(env)
  if (ruta.length < 6 || !env.PANEL_CLAVE || !env.LICENCIAS) return false
  let p
  try { p = decodeURIComponent(pathname) } catch { return false }
  p = p.replace(/^\/+/, '').replace(/\/(entrar|salir|equipos|equipo)?$/, '')
  return iguales(p, ruta)
}

async function firmaSesion(env, vence) {
  const { privada } = await claves(env)
  const k = await crypto.subtle.importKey('raw', enc.encode(privada + '\n' + env.PANEL_CLAVE), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64(await crypto.subtle.sign('HMAC', k, enc.encode('sesion:' + vence))).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c])
}
async function conSesion(request, env) {
  const m = /(?:^|;\s*)panel=(\d+)\.([\w-]+)/.exec(request.headers.get('Cookie') || '')
  return !!m && Number(m[1]) > ahora() && iguales(m[2], await firmaSesion(env, m[1]))
}

export async function panel(request, env) {
  await preparar(env)
  const url = new URL(request.url)
  const accion = /\/(entrar|salir|equipos|equipo)$/.exec(url.pathname)?.[1] || ''
  const base = '/' + encodeURI(rutaDe(env))
  const cookie = (valor, dura) => `panel=${valor}; Path=${base}; Max-Age=${dura}; HttpOnly; SameSite=Strict${url.protocol === 'https:' ? '; Secure' : ''}`

  if (!accion && request.method === 'GET') return pagina(base, await conSesion(request, env))
  // Los cambios solo se aceptan desde la misma página
  if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) return json({ error: 'origen' }, 403)

  if (accion === 'entrar' && request.method === 'POST') {
    const origen = origenDe(request)
    if (await contar(env, origen, 'clave', 900) >= 8) return json({ error: 'Demasiados intentos. Probá de nuevo en 15 minutos.' }, 429)
    const d = await request.json().catch(() => null)
    if (!await iguales(String(d?.clave ?? ''), String(env.PANEL_CLAVE))) {
      await anotar(env, origen, 'clave')
      return json({ error: 'La clave no es correcta.' }, 401)
    }
    const vence = ahora() + SESION
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(`${vence}.${await firmaSesion(env, vence)}`, SESION) })
  }
  if (accion === 'salir' && request.method === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) })
  if (!await conSesion(request, env)) return json({ error: 'sesión' }, 401)

  if (accion === 'equipos' && request.method === 'GET') {
    const { results } = await env.LICENCIAS.prepare('SELECT hw, programa, codigo, estado, nombre, nota, pc, version, usado, alta, visto, cambio, usuario, comenzo, pidio, reclamo FROM equipos ORDER BY alta DESC').all()
    return json({ equipos: results.map((e) => ({ ...e, resta: restaDe(e), total: PRUEBA })) })
  }
  if (accion === 'equipo' && request.method === 'POST') {
    const d = await request.json().catch(() => null)
    if (typeof d?.hw !== 'string' || typeof d.programa !== 'string') return json({ error: 'pedido' }, 400)
    let r = null
    // al bloquear se borra el pedido anterior: cada bloqueo permite pedir una vez
    if (Object.hasOwn(ESTADOS, d.accion ?? '')) r = await env.LICENCIAS.prepare(`UPDATE equipos SET estado = ?, cambio = ?${d.accion === 'bloquear' ? ', reclamo = NULL' : ''} WHERE hw = ? AND programa = ?`).bind(ESTADOS[d.accion], ahora(), d.hw, d.programa).run()
    // si vuelve a conectarse entra como equipo nuevo, con otro código y la prueba entera
    else if (d.accion === 'eliminar') r = await env.LICENCIAS.prepare('DELETE FROM equipos WHERE hw = ? AND programa = ?').bind(d.hw, d.programa).run()
    else if (typeof d.nombre === 'string') r = await env.LICENCIAS.prepare('UPDATE equipos SET nombre = ? WHERE hw = ? AND programa = ?').bind(d.nombre.trim().slice(0, 80), d.hw, d.programa).run()
    else if (typeof d.nota === 'string') r = await env.LICENCIAS.prepare('UPDATE equipos SET nota = ? WHERE hw = ? AND programa = ?').bind(d.nota.trim().slice(0, 500), d.hw, d.programa).run()
    if (!r) return json({ error: 'pedido' }, 400)
    return r.meta.changes ? json({ ok: true }) : json({ error: 'No se encontró el equipo.' }, 404)
  }
  return json({ error: 'pedido' }, 404)
}

function pagina(base, dentro) {
  const nonce = b64(crypto.getRandomValues(new Uint8Array(16)))
  return new Response(HTML.replaceAll('%NONCE%', nonce).replace('%DATOS%', () => JSON.stringify({ base, dentro, programas: PROGRAMAS }).replace(/</g, '\\u003c')), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': `default-src 'none'; img-src 'self'; connect-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
    }
  })
}

const HTML = `<!doctype html>
<!-- © 2026 3DENT®. Todos los derechos reservados. -->
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Equipos · 3DENT®</title>
<link rel="icon" type="image/png" sizes="32x32" href="/img/favicon-32.png">
<style nonce="%NONCE%">
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:#0E0E0E;color:#ECECEC;font:15px/1.45 "Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
button,input{font:inherit;color:inherit}
button{height:44px;padding:0 18px;border:1px solid #6B6B6B;border-radius:10px;background:transparent;font-weight:600;cursor:pointer}
button:hover{border-color:#BDBDBD}
button:disabled{opacity:.5;cursor:default}
button.principal{background:#FFF;border-color:#FFF;color:#0E0E0E;font-weight:700}
button.principal:hover{background:#DADADA}
input{width:100%;height:44px;padding:0 12px;border:1px solid #6B6B6B;border-radius:10px;background:#0E0E0E;font-size:16px}
input::placeholder{color:#8F8F8F}
:focus-visible{outline:2px solid #FFF;outline-offset:2px}
#clave-pantalla{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:32px;padding:40px 20px}
#clave-pantalla img{width:200px}
#clave-pantalla form{display:flex;flex-direction:column;gap:14px;width:100%;max-width:360px;padding:28px;background:#171717;border:1px solid #2E2E2E;border-radius:16px}
#clave-pantalla label{font-weight:600}
.error{margin:0;color:#FFB4A8;font-size:14px}
#panel{max-width:1080px;margin:0 auto;padding:28px 20px 48px;display:flex;flex-direction:column;gap:24px}
header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px}
header div{display:flex;align-items:center;gap:18px}
header img{width:104px}
h1{margin:0;font-size:24px}
nav{display:flex;flex-wrap:wrap;gap:8px}
nav button{border-color:#3A3A3A;padding:0 16px}
nav button[aria-pressed=true]{background:#ECECEC;border-color:#ECECEC;color:#0E0E0E}
#lista{display:flex;flex-direction:column;gap:12px}
.equipo{display:flex;flex-wrap:wrap;align-items:center;gap:16px 24px;padding:18px 20px;background:#171717;border:1px solid #2E2E2E;border-radius:14px}
.quien{flex:0 0 124px;display:flex;flex-direction:column;align-items:flex-start;gap:10px}
.programa{padding:3px 9px;border:1px solid #6B6B6B;border-radius:7px;font-size:13px;font-weight:600;white-space:nowrap}
.codigo{font-size:28px;line-height:1;letter-spacing:.08em}
.campos{flex:1 1 240px;min-width:0;display:flex;flex-direction:column;gap:8px}
.usuario{font-size:17px;overflow-wrap:anywhere}
.pedido{align-self:flex-start;padding:2px 9px;border-radius:7px;background:#ECECEC;color:#0E0E0E;font-size:13px;font-weight:700}
.gris{color:#A3A3A3;font-size:13px;overflow-wrap:anywhere}
.datos{flex:1 1 180px;display:flex;flex-direction:column;gap:4px;font-size:14px}
.acciones{display:flex;flex-wrap:wrap;gap:8px}
.vacio{margin:0;padding:40px 20px;text-align:center;color:#A3A3A3;border:1px dashed #3A3A3A;border-radius:14px}
#aviso{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);padding:10px 16px;border-radius:10px;background:#ECECEC;color:#0E0E0E;font-weight:600}
</style>
</head>
<body>
<main id="clave-pantalla" hidden>
  <img src="/img/logo-3dent.svg" alt="3DENT®">
  <form id="entrar">
    <label for="clave">Clave de administrador</label>
    <input id="clave" type="password" autocomplete="current-password" required>
    <p class="error" id="error" role="alert" hidden></p>
    <button class="principal">Entrar</button>
  </form>
</main>
<main id="panel" hidden>
  <header><div><img src="/img/logo-3dent.svg" alt="3DENT®"><h1>Equipos</h1></div><button type="button" id="salir">Salir</button></header>
  <nav id="solapas" aria-label="Estado"></nav>
  <div id="lista"></div>
</main>
<div id="aviso" role="status" hidden></div>
<script nonce="%NONCE%">
{
  const { base, dentro, programas } = %DATOS%
  const $ = (id) => document.getElementById(id)
  const SOLAPAS = [['pendiente', 'Pendientes'], ['autorizado', 'Autorizados'], ['bloqueado', 'Bloqueados']]
  let solapa = 'pendiente', equipos = [], reloj = null, avisoT = null

  const el = (tag, props = {}, ...hijos) => { const e = Object.assign(document.createElement(tag), props); e.append(...hijos); return e }
  const pedir = async (accion, cuerpo) => {
    const r = await fetch(base + '/' + accion, cuerpo === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
    const d = await r.json().catch(() => ({}))
    if (r.status === 401 && accion !== 'entrar') { mostrar(false); throw new Error('Entrá de nuevo con la clave.') }
    if (!r.ok) throw new Error(d.error || 'No se pudo completar. Probá de nuevo.')
    return d
  }
  const avisar = (t) => { $('aviso').textContent = t; $('aviso').hidden = false; clearTimeout(avisoT); avisoT = setTimeout(() => { $('aviso').hidden = true }, 2500) }

  const hora = (s) => new Date(s * 1000).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })
  const cuando = (s) => {
    const dia = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const d = new Date(s * 1000), dif = Math.round((dia(new Date()) - dia(d)) / 86400000)
    return dif === 0 ? 'hoy, ' + hora(s) : dif === 1 ? 'ayer, ' + hora(s) : d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ', ' + hora(s)
  }
  const hhmm = (s) => { const m = Math.ceil(s / 60); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') }
  const corto = (hw) => hw.slice(0, 16).toUpperCase().match(/.{4}/g).join('-')

  function campo(e, clave, etiqueta, guia, max) {
    const i = el('input', { type: 'text', value: e[clave], placeholder: guia, maxLength: max })
    i.setAttribute('aria-label', etiqueta + ' del equipo ' + e.codigo + ', ' + programas[e.programa])
    i.addEventListener('change', async () => {
      try { await pedir('equipo', { hw: e.hw, programa: e.programa, [clave]: i.value }); e[clave] = i.value.trim(); avisar('Guardado') } catch (x) { avisar(x.message) }
    })
    i.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') i.blur() })
    return i
  }
  const HECHO = { autorizar: 'Equipo autorizado', bloquear: 'Equipo bloqueado', eliminar: 'Equipo eliminado' }
  function boton(e, accion, texto, principal) {
    const b = el('button', { type: 'button', textContent: texto, className: principal ? 'principal' : '' })
    b.addEventListener('click', async () => {
      if (accion === 'eliminar' && !confirm('¿Eliminar el equipo ' + e.codigo + ' de ' + programas[e.programa] + '? Se borran su nombre y su nota. Si vuelve a conectarse, entra como equipo nuevo, con la prueba entera.')) return
      b.disabled = true
      try { await pedir('equipo', { hw: e.hw, programa: e.programa, accion }); await traer(true); avisar(HECHO[accion]) } catch (x) { avisar(x.message); b.disabled = false }
    })
    return b
  }
  function pintar() {
    $('solapas').replaceChildren(...SOLAPAS.map(([id, nombre]) => {
      const b = el('button', { type: 'button', textContent: nombre + ' ' + equipos.filter((e) => e.estado === id).length })
      b.setAttribute('aria-pressed', id === solapa)
      b.addEventListener('click', () => { solapa = id; pintar() })
      return b
    }))
    // en Pendientes y en Bloqueados, primero los que mandaron un pedido
    const lista = equipos.filter((e) => e.estado === solapa)
    const pedido = (e) => (e.estado === 'pendiente' ? e.pidio : e.estado === 'bloqueado' ? e.reclamo : null) || 0
    lista.sort((a, b) => pedido(b) - pedido(a))
    $('lista').replaceChildren(...lista.map((e) => {
      const uso = 'Último uso: ' + cuando(e.visto)
      const datos = e.estado === 'pendiente'
        ? [e.resta === 0 ? 'Prueba terminada' : e.comenzo || e.resta < e.total ? 'Quedan ' + hhmm(e.resta) + ' hs de prueba' : 'Sin comenzar la prueba', 'Primera vez: ' + cuando(e.alta), uso]
        : [uso, (e.estado === 'bloqueado' ? 'Bloqueado: ' : 'Autorizado: ') + cuando(e.cambio || e.alta)]
      const acciones = el('div', { className: 'acciones' })
      if (e.estado !== 'autorizado') acciones.append(boton(e, 'autorizar', e.estado === 'bloqueado' ? 'Desbloquear' : 'Autorizar', true))
      if (e.estado !== 'bloqueado') acciones.append(boton(e, 'bloquear', 'Bloquear', false))
      acciones.append(boton(e, 'eliminar', 'Eliminar', false))
      return el('section', { className: 'equipo' },
        el('div', { className: 'quien' }, el('b', { className: 'codigo', textContent: e.codigo }), el('span', { className: 'programa', textContent: programas[e.programa] })),
        el('div', { className: 'campos' }, ...(e.usuario ? [el('b', { className: 'usuario', textContent: e.usuario })] : []),
          ...(pedido(e) ? [el('span', { className: 'pedido', textContent: (e.estado === 'bloqueado' ? 'Pidió autorización ' : 'Pidió activación ') + cuando(pedido(e)) })] : []), campo(e, 'nombre', 'Nombre', 'Nombre del equipo', 80), campo(e, 'nota', 'Nota', 'Nota (por ejemplo, quién lo usa)', 500),
          el('span', { className: 'gris', textContent: [e.pc, corto(e.hw), e.version && 'versión ' + e.version].filter(Boolean).join(' · ') })),
        el('div', { className: 'datos' }, ...datos.map((t, i) => el('span', { textContent: t, className: i ? 'gris' : '' }))),
        acciones)
    }))
    if (!lista.length) $('lista').append(el('p', { className: 'vacio', textContent: 'No hay equipos en esta lista.' }))
  }
  async function traer(siempre) {
    // no se redibuja mientras se está escribiendo un nombre o una nota
    const d = await pedir('equipos')
    if (!siempre && $('lista').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return
    equipos = d.equipos
    pintar()
  }
  function mostrar(si) {
    $('panel').hidden = !si; $('clave-pantalla').hidden = si
    clearInterval(reloj)
    if (si) { traer(true).catch((x) => avisar(x.message)); reloj = setInterval(() => { if (!document.hidden) traer().catch(() => {}) }, 30000) }
    else { $('lista').replaceChildren(); $('clave').focus() }
  }
  $('entrar').addEventListener('submit', async (ev) => {
    ev.preventDefault()
    $('error').hidden = true
    try { await pedir('entrar', { clave: $('clave').value }); $('clave').value = ''; mostrar(true) } catch (x) { $('error').textContent = x.message; $('error').hidden = false }
  })
  $('salir').addEventListener('click', async () => { await pedir('salir', {}).catch(() => {}); mostrar(false) })
  mostrar(dentro)
}
</script>
</body>
</html>
`
