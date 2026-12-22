// © 2026 3DENT®. Todos los derechos reservados.
// Licencias por equipo de 3DENT® Studio y 3DENT® Ceph (base D1 `LICENCIAS`). Cada programa se autoriza aparte: el mismo
// equipo con los dos aparece dos veces, cada uno con su código y su prueba.
// POST /api/licencia { hw, n, programa, pc, version, inicio }: el programa pregunta al abrir (`inicio`) y cada minuto mientras está
// en prueba. Un equipo nuevo queda «pendiente», con 12 horas de uso en total: solo cuenta el tiempo con el programa abierto
// (lo que pasó desde el aviso anterior, con un tope por si la computadora estuvo suspendida).
// La respuesta va firmada (Ed25519) con el número al azar `n` del pedido; el programa la comprueba con la clave pública y
// guarda la de «autorizado» para abrir sin internet. El par de claves se arma solo la primera vez y la privada queda en la base.

export const PRUEBA = 12 * 3600
export const PROGRAMAS = { studio: '3DENT® Studio', ceph: '3DENT® Ceph' }
const TOPE_AVISO = 180
const ALTAS_POR_DIA = 30
const LETRAS = 'ACDEFGHJKMNPQRTUVWXY34679' // sin las que se confunden (0/O, 1/I/L, 2/Z, 5/S, 8/B)

export const ahora = () => Math.floor(Date.now() / 1000)
export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
export const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export const json = (cuerpo, status = 200, extra = {}) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } })

let lista = null
export function preparar(env) {
  lista ??= env.LICENCIAS.batch([
    `CREATE TABLE IF NOT EXISTS equipos (hw TEXT NOT NULL, programa TEXT NOT NULL, codigo TEXT NOT NULL UNIQUE, estado TEXT NOT NULL DEFAULT 'pendiente',
      nombre TEXT NOT NULL DEFAULT '', nota TEXT NOT NULL DEFAULT '', pc TEXT NOT NULL DEFAULT '', version TEXT NOT NULL DEFAULT '',
      usado INTEGER NOT NULL DEFAULT 0, alta INTEGER NOT NULL, visto INTEGER NOT NULL, cambio INTEGER, PRIMARY KEY (hw, programa))`,
    'CREATE TABLE IF NOT EXISTS claves (id INTEGER PRIMARY KEY CHECK (id = 1), privada TEXT NOT NULL, publica TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS intentos (origen TEXT NOT NULL, tipo TEXT NOT NULL, cuando INTEGER NOT NULL)'
  ].map((q) => env.LICENCIAS.prepare(q))).catch((e) => { lista = null; throw e })
  return lista
}

export async function claves(env) {
  const leer = () => env.LICENCIAS.prepare('SELECT privada, publica FROM claves WHERE id = 1').first()
  const hay = await leer()
  if (hay) return hay
  const par = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  const privada = b64(await crypto.subtle.exportKey('pkcs8', par.privateKey))
  const publica = b64(await crypto.subtle.exportKey('raw', par.publicKey))
  await env.LICENCIAS.prepare('INSERT OR IGNORE INTO claves (id, privada, publica) VALUES (1, ?, ?)').bind(privada, publica).run()
  return leer()
}

// Intentos por origen (altas de equipos y claves equivocadas): cuántos hubo en ese lapso
export async function contar(env, origen, tipo, lapso) {
  await env.LICENCIAS.prepare('DELETE FROM intentos WHERE cuando < ?').bind(ahora() - 86400).run()
  const r = await env.LICENCIAS.prepare('SELECT COUNT(*) AS c FROM intentos WHERE origen = ? AND tipo = ? AND cuando > ?').bind(origen, tipo, ahora() - lapso).first()
  return r.c
}
export const anotar = (env, origen, tipo) =>
  env.LICENCIAS.prepare('INSERT INTO intentos (origen, tipo, cuando) VALUES (?, ?, ?)').bind(origen, tipo, ahora()).run()
export const origenDe = (request) => request.headers.get('CF-Connecting-IP') || 'local'

const codigoNuevo = () => {
  // descarta los valores que harían más probables algunas letras
  let c = ''
  while (c.length < 4) { const [x] = crypto.getRandomValues(new Uint8Array(1)); if (x < 250) c += LETRAS[x % LETRAS.length] }
  return c
}

const texto = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '')

export async function licencia(request, env) {
  if (!env.LICENCIAS) return json({ error: 'sin base' }, 503)
  let d
  try { d = await request.json() } catch { return json({ error: 'pedido' }, 400) }
  const { hw, n, programa } = d || {}
  if (typeof hw !== 'string' || !/^[0-9a-f]{64}$/.test(hw) || typeof n !== 'string' || !/^[0-9a-f]{32}$/.test(n) || !Object.hasOwn(PROGRAMAS, programa)) return json({ error: 'pedido' }, 400)
  const pc = texto(d.pc, 60), version = texto(d.version, 20), t = ahora()
  await preparar(env)
  const leer = () => env.LICENCIAS.prepare('SELECT * FROM equipos WHERE hw = ? AND programa = ?').bind(hw, programa).first()
  let e = await leer()
  if (!e) {
    const origen = origenDe(request)
    if (await contar(env, origen, 'alta', 86400) >= ALTAS_POR_DIA) return json({ error: 'demasiados equipos' }, 429)
    await anotar(env, origen, 'alta')
    // si el código ya lo tiene otro equipo, se prueba con otro
    for (let i = 0; i < 20 && !e; i++) {
      await env.LICENCIAS.prepare('INSERT OR IGNORE INTO equipos (hw, programa, codigo, pc, version, alta, visto) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(hw, programa, codigoNuevo(), pc, version, t, t).run()
      e = await leer()
    }
    if (!e) return json({ error: 'sin código' }, 503)
  } else {
    const suma = e.estado === 'pendiente' && !d.inicio ? Math.max(0, Math.min(t - e.visto, TOPE_AVISO)) : 0
    e.usado = Math.min(PRUEBA, e.usado + suma)
    await env.LICENCIAS.prepare('UPDATE equipos SET usado = ?, visto = ?, pc = ?, version = ? WHERE hw = ? AND programa = ?').bind(e.usado, t, pc, version, hw, programa).run()
  }
  const resta = PRUEBA - e.usado
  const estado = e.estado === 'pendiente' ? (resta > 0 ? 'prueba' : 'terminada') : e.estado
  const doc = JSON.stringify({ hw, n, programa, estado, codigo: e.codigo, resta, t })
  const { privada } = await claves(env)
  const clave = await crypto.subtle.importKey('pkcs8', deB64(privada), 'Ed25519', false, ['sign'])
  return json({ doc, firma: b64(await crypto.subtle.sign('Ed25519', clave, new TextEncoder().encode(doc))) })
}
