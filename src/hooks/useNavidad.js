import { useEffect, useState } from 'react'

const CLAVE_PREFERENCIA = 'gea-navidad-decoracion'
const formatoLima = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function temporadaNavidad(ahora = new Date()) {
  const partes = Object.fromEntries(formatoLima.formatToParts(ahora).map(({ type, value }) => [type, value]))
  const { year, month, day } = partes
  return {
    fecha: `${year}-${month}-${day}`,
    disponible: month === '12' || (month === '01' && Number(day) <= 6),
  }
}

function preferenciaInicial() {
  try {
    return window.localStorage.getItem(CLAVE_PREFERENCIA) !== 'off'
  } catch {
    return true
  }
}

export default function useNavidad() {
  const [preferencia, setPreferencia] = useState(preferenciaInicial)
  const [temporada, setTemporada] = useState(() => temporadaNavidad())

  useEffect(() => {
    const actualizarFecha = () => {
      const actual = temporadaNavidad()
      setTemporada(anterior => anterior.fecha === actual.fecha ? anterior : actual)
    }
    const sincronizar = (event) => {
      if (event.key === CLAVE_PREFERENCIA || event.key === null) setPreferencia(preferenciaInicial())
    }
    const intervalo = window.setInterval(actualizarFecha, 60_000)
    document.addEventListener('visibilitychange', actualizarFecha)
    window.addEventListener('storage', sincronizar)
    return () => {
      window.clearInterval(intervalo)
      document.removeEventListener('visibilitychange', actualizarFecha)
      window.removeEventListener('storage', sincronizar)
    }
  }, [])

  function alternar() {
    const nueva = !preferencia
    setPreferencia(nueva)
    try {
      window.localStorage.setItem(CLAVE_PREFERENCIA, nueva ? 'on' : 'off')
    } catch {
      // La preferencia también funciona en esta sesión sin almacenamiento.
    }
  }

  return { ...temporada, activa: temporada.disponible && preferencia, alternar }
}
