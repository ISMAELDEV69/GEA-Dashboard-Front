import { inferSegmento, normalizeKey } from './capacidadRysSync.js'

export const TODOS_LOS_PERIODOS = 'todos'

const CAMPANA_HFC = 'HFC - FIJAMULTISKILL'
const ESTADOS_TERMINADOS = new Set(['CERRADO', 'FINALIZADO', 'CULMINADO', 'CANCELADO', 'ANULADO', 'BAJA'])

const normalizar = (value) => normalizeKey(value)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ')
const periodoDe = (grupo) => String(grupo.periodo || '').trim()
const semanaDe = (grupo) => {
  const semana = normalizar(grupo.semana_label || grupo.semana_trabajo || grupo.semana)
  const numero = semana.match(/\d+/)?.[0]
  return numero ? `SEM ${Number(numero)}` : semana
}
const campanaDe = (grupo) => {
  const campana = normalizar(grupo.campana).replace(/[–—]/g, '-')
  return /^HFC[ -]+(?:FIJA[ -]*)?MULTISKILL$/.test(campana) ? CAMPANA_HFC : campana
}

export function segmentoAsignacion(grupo) {
  const segmento = normalizar(grupo.segmento)
  if (segmento) return segmento
  const campana = campanaDe(grupo)
  if (campana === CAMPANA_HFC || campana === 'RETENCIONES FIJA INBOUND') return 'CLARO PERU FIJA'
  return normalizar(campana && inferSegmento(campana))
}

export function filtrarAsignacionFormadores(grupos, {
  segmentoPerfil, segmentosAdicionales = [], periodo, segmento, campana, semana, fechaHoy
}) {
  const alcance = new Set([segmentoPerfil, ...segmentosAdicionales].map(normalizar).filter(Boolean))
  const visibles = alcance.size ? grupos.filter(grupo => alcance.has(segmentoAsignacion(grupo))) : grupos
  const periodos = [...new Set(visibles.map(periodoDe).filter(Boolean))].sort().reverse()
  const periodoHoy = fechaHoy.slice(0, 7).replace('-', '')
  const hoy = fechaHoy.slice(0, 10)
  const porPeriodo = periodo === TODOS_LOS_PERIODOS ? visibles : visibles.filter(grupo => {
    if (periodo) return periodoDe(grupo) === periodo
    if (ESTADOS_TERMINADOS.has(normalizar(grupo.estado))) return false
    const ingresoOp = String(grupo.fecha_ingreso_op || '')
    const inicio = String(grupo.fecha_registro || grupo.fecha || '')
    return /^\d{6}$/.test(periodoDe(grupo)) && periodoDe(grupo) >= periodoHoy
      || ingresoOp >= hoy || inicio >= hoy
  })

  const segmentos = [...new Set(porPeriodo.map(segmentoAsignacion).filter(Boolean))].sort()
  const segmentoActual = segmentos.includes(segmento) ? segmento : ''
  const porSegmento = porPeriodo.filter(grupo => !segmentoActual || segmentoAsignacion(grupo) === segmentoActual)
  const campanas = [...new Set(porSegmento.map(campanaDe).filter(Boolean))].sort()
  const campanaActual = campanas.includes(campana) ? campana : ''
  const porCampana = porSegmento.filter(grupo => !campanaActual || campanaDe(grupo) === campanaActual)
  const semanas = [...new Set(porCampana.map(semanaDe).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
  const semanaActual = semanas.includes(semana) ? semana : ''

  return {
    periodos, segmentos, campanas, semanas, segmentoActual, campanaActual, semanaActual,
    gruposFiltrados: porCampana.filter(grupo => !semanaActual || semanaDe(grupo) === semanaActual)
  }
}
