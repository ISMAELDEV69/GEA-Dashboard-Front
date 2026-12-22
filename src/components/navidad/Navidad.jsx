import { useEffect, useState } from 'react'
import { TreePine } from 'lucide-react'
import '../../styles/navidad.css'

const BOMBILLAS = Array.from({ length: 38 }, (_, index) => index)
const COPOS = Array.from({ length: 21 }, (_, index) => index)
const ADORNOS = [[42, 41], [54, 28], [57, 47], [39, 62], [64, 67], [49, 73], [51, 56], [33, 75], [69, 78]]
const bienvenidaVista = new Map()

export function ControlNavidad({ navidad }) {
  if (!navidad?.disponible) return null
  return (
    <button type="button" className="gea-navidad-toggle" aria-label="Decoración navideña"
      aria-pressed={navidad.activa} title={navidad.activa ? 'Apagar decoración navideña' : 'Encender decoración navideña'}
      onClick={navidad.alternar}>
      <TreePine size={16} aria-hidden="true" />
    </button>
  )
}

export function LucesNavidad({ navidad }) {
  if (!navidad?.activa) return null
  return (
    <div className="gea-navidad-luces" aria-hidden="true">
      {BOMBILLAS.map(index => <span key={index} style={{ '--orden': index }}><i /></span>)}
    </div>
  )
}

export function AdornoNavidad() {
  return (
    <svg className="gea-navidad-arbol-lateral" viewBox="0 0 80 80" width="38" height="38" aria-hidden="true" focusable="false">
      <circle cx="40" cy="40" r="39" fill="#faefd8" />
      <ellipse cx="40" cy="69" rx="30" ry="5" fill="#e9c895" />
      <path fill="#8c5033" d="M36 58h8v10h-8z" />
      <path fill="#183e35" d="M40 34c9 11 16 20 27 23-3 2-7 3-11 2l5 4c-7 1-13-1-18-4l-3 4-4-4c-6 3-12 5-18 4l5-4c-4 1-8 0-11-2 11-3 19-12 28-23Z" />
      <path fill="#244d42" d="M40 22c7 10 12 17 22 21-3 2-6 2-9 2l5 5c-7 1-14-2-18-6-5 4-12 7-18 6l5-5c-4 0-7 0-9-2 10-4 15-11 22-21Z" />
      <path fill="#2d5a4c" d="M40 12c4 9 9 15 16 19-3 2-6 2-9 1l3 4c-5 0-8-2-10-4-3 2-6 4-11 4l3-4c-3 1-6 1-8-1 7-4 12-10 16-19Z" />
      <path d="M29 34c6 0 13 2 22 5M24 49c8 0 13 5 29 6" fill="none" stroke="#d5a95f" strokeWidth="1.5" strokeLinecap="round" />
      <g fill="#b34a4a">
        <path className="gea-navidad-arbol-balanceo" d="M32 32h1v3.1a2.5 2.5 0 1 1-1 0Z" />
        <path className="gea-navidad-arbol-balanceo" d="M48 43h1v3.1a2.5 2.5 0 1 1-1 0Z" />
        <path className="gea-navidad-arbol-balanceo" d="M29 51h1v3.1a2.5 2.5 0 1 1-1 0Z" />
      </g>
      <g fill="#edc56a">
        <path className="gea-navidad-arbol-brillo" d="m40 5 1.5 4 4.5.2-3.5 2.8 1 4.2L40 14l-3.5 2.2 1-4.2L34 9.2l4.5-.2Z" />
        <path className="gea-navidad-arbol-brillo" d="m44 25 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1ZM39 43l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2Z" />
        <path className="gea-navidad-arbol-brillo" d="m15 31 1 3 3 1-3 1-1 3-1-3-3-1 3-1Zm50 7 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" />
      </g>
      <g>
        <path fill="#a74947" d="M12 62h14v10H12z" />
        <path fill="#3d6654" d="M27 65h13v8H27z" />
        <path fill="#d6a650" d="M47 61h14v11H47z" />
        <path fill="#376453" d="M59 66h10v7H59z" />
        <path d="M19 62c-6-6-7 0 0 0 7-6 8 0 0 0v10m14-7v8m21-12c-6-5-7 0 0 0 7-5 8 0 0 0v11m10-6v7" fill="none" stroke="#fae3a9" strokeWidth="1.6" strokeLinecap="round" />
      </g>
    </svg>
  )
}

function EscenaNavidad() {
  return (
    <div className="gea-navidad-escena" aria-hidden="true">
      <div className="gea-navidad-nieve">
        {COPOS.map(index => (
          <i key={index} style={{
            '--x': `${(index * 47 + 9) % 100}%`,
            '--y': `${(index * 31 + 5) % 94}%`,
            '--retraso': `${-index * 0.71}s`,
            '--duracion': `${8 + (index % 5) * 2}s`,
          }} />
        ))}
      </div>
      <div className="gea-navidad-arbol">
        <div className="gea-navidad-orbita" />
        <div className="gea-navidad-arbol-silueta" />
        <div className="gea-navidad-estrella" />
        {ADORNOS.map(([x, y], index) => <i className="gea-navidad-adorno" key={x} style={{ '--x': `${x}%`, '--y': `${y}%`, '--orden': index }} />)}
        <span className="gea-navidad-arbol-pie" />
      </div>
    </div>
  )
}

function SaludoGeito({ fecha, usuarioId }) {
  const clave = `gea-navidad-saludo:${usuarioId || 'portal'}`
  const [visible, setVisible] = useState(() => {
    if (bienvenidaVista.get(clave) === fecha) return false
    try {
      return window.localStorage.getItem(clave) !== fecha
    } catch {
      return true
    }
  })

  useEffect(() => {
    if (!visible) return
    bienvenidaVista.set(clave, fecha)
    try {
      window.localStorage.setItem(clave, fecha)
    } catch {
      // El saludo también se recuerda en memoria durante la sesión.
    }
    const timer = window.setTimeout(() => setVisible(false), 6500)
    return () => window.clearTimeout(timer)
  }, [clave, fecha, visible])

  return (
    <div className="gea-navidad-saludo" role="status">
      {visible && (
        <span className="gea-navidad-geito">
          <span className="gea-navidad-geito-retrato" aria-hidden="true">
            <span className="gea-navidad-geito-cara">
              <img src={`${import.meta.env.BASE_URL}mascot/geito.png`} width="30" height="45" alt="" />
            </span>
            <span className="gea-navidad-gorro" />
          </span>
          ¡Geíto te desea una feliz Navidad!
        </span>
      )}
    </div>
  )
}

export function BienvenidaNavidad({ fecha, usuarioId }) {
  return (
    <aside className="gea-navidad-banner" aria-labelledby="gea-navidad-titulo">
      <EscenaNavidad />
      <div className="gea-navidad-contenido">
        <h2 id="gea-navidad-titulo">Felices fiestas,<br />equipo GEA</h2>
        <SaludoGeito fecha={fecha} usuarioId={usuarioId} />
      </div>
    </aside>
  )
}
