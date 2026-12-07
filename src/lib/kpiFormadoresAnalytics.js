/**
 * Motor del tablero KPI formadores.
 * Cohorte = quienes llegaron a Día 1 de capacitación.
 * Deserción = solo bajas de capacitación (CT) y OJT.
 * Fuera: Baja Día 1 y descuentos.
 */

import { isBajaDia1, resolveFteWeight, parseFechaAsistencia } from './dataService'
import { esMinfull } from './condicionesLaborales'
import { isMotivoExcluidoDesercionFormacion } from './bajaDia1Rules'
import { normalize2026Period } from './dashboardAnalytics'

/** Periodo de ingreso OP: campo explícito o mes de fecha_ingreso_op. No usa periodo de capa. */
function resolvePeriodoIngreso(g) {
  if (!g) return null
  const direct = normalize2026Period(g.periodo_ingreso_op || g.periodo_ingreso || g.periodo_efectivo)
  if (direct) return direct
  if (g.fecha_ingreso_op) {
    const fromFecha = normalize2026Period(g.fecha_ingreso_op)
    if (fromFecha) return fromFecha
  }
  return null
}

function getGrupoPeriodo(g) {
  if (!g) return null
  const ingreso = resolvePeriodoIngreso(g)
  if (ingreso) return ingreso
  let per = normalize2026Period(g.periodo)
  if (per) return per
  const opDate = g.fecha_inicio_ojt || g.fecha_inicio || g.fecha_registro
  if (opDate) {
    per = normalize2026Period(opDate)
    if (per) return per
  }
  return null
}


export const MIN_PERIODO_FORMADOR = '202608'

export function currentOperativePeriodo() {
  const d = new Date()
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function recentOperativePeriodos(count = 4) {
  const d = new Date()
  const out = []
  for (let i = 0; i < count; i += 1) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1)
    const p = `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}`
    if (p >= MIN_PERIODO_FORMADOR) out.push(p)
  }
  return out
}

export function isPeriodoFormadorActivo(periodo) {
  const p = String(periodo || '').trim()
  return Boolean(p) && p >= MIN_PERIODO_FORMADOR
}

export const JUNK_FORMADORES = new Set([
  'ADMIN',
  'FORMADOR',
  'SIN ASIGNAR',
  'SIN FORMADOR',
  'POR ASIGNAR',
])

export function normKpi(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

export function num(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

export function pct(part, total, digits = 1) {
  if (!total) return 0
  const factor = 10 ** digits
  return Math.round((part / total) * 100 * factor) / factor
}

export function fmtNum(value, digits = 0) {
  const n = num(value)
  return n.toLocaleString('es-PE', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function isJunkFormador(name) {
  const n = normKpi(name)
  if (!n) return true
  if (JUNK_FORMADORES.has(n)) return true
  return false
}

export function matchName(candidate, target) {
  if (!target || target === 'ALL' || target === 'TODOS') return true
  const a = normKpi(candidate)
  const b = normKpi(target)
  if (!a || !b) return false
  if (a === b) return true
  if (a.length >= 8 && b.length >= 8 && (a.startsWith(b) || b.startsWith(a))) return true
  const aWords = a.split(/\s+/).filter((w) => w.length >= 3)
  const bWords = b.split(/\s+/).filter((w) => w.length >= 3)
  if (aWords.length >= 2 && bWords.length >= 2) {
    return aWords.filter((w) => bWords.includes(w)).length >= 2
  }
  return a.includes(b) || b.includes(a)
}

function cleanMod(value) {
  const n = normKpi(value)
  if (n.includes('REMOTE') || n.includes('REMOTO') || n.includes('VIRTUAL')) return 'REMOTO'
  if (n.includes('PRESENC') || n.includes('AULA') || n.includes('SALA')) return 'PRESENCIAL'
  return n || ''
}

function cleanCond(value) {
  const n = normKpi(value)
  if (esMinfull(value)) return 'MINFULL'
  if (n.includes('PART')) return 'PART TIME'
  if (n.includes('FULL')) return 'FULL TIME'
  return n || ''
}

const TIPO_STATUS_JUNK = new Set([
  'ASISTIO', 'ASISTIO', 'OK', 'COMPLETO', 'PENDIENTE', 'DESISTE', 'NO PROCEDE',
  'USUARIO CREADO', 'NULL', 'SI', 'A', 'B', 'I-OP', 'IOP', 'ACTIVO', 'CESADO',
])

function cleanTipo(value) {
  const raw = String(value || '').trim()
  const n = normKpi(raw)
  if (!n || n === '-' ) return ''
  if (n.includes('AGREGADO CAP') || n.includes('AGREGADO_CAP')) return 'AGREGADO CAP'
  if (n.includes('RECUPERADO CAP') || n.includes('RECUPERO CAP') || n.includes('RECUPERADO_CAP') || n.includes('RECUPERO_CAP')) return 'RECUPERADO CAP'
  if (n.includes('AGREGADO')) return 'AGREGADO'
  if (n.includes('RECUPERADO') || n.includes('RECUPERO')) return 'RECUPERADO'
  if (n.includes('OBSERVAD')) return 'OBSERVADO'
  if (n === 'APTO') return 'APTO'
  if (n === 'REGULAR') return 'REGULAR'
  if (TIPO_STATUS_JUNK.has(n) || n.includes('ASIST')) return ''
  return raw
}

function resolveTipo(postulante, records = []) {
  const sources = [
    postulante?.tipo_reclutado,
    postulante?.tipoReclutado,
    postulante?.status_dia_1,
    ...records.map((r) => r.tipo_reclutado || r.tipoReclutado),
  ]
  for (const source of sources) {
    const tipo = cleanTipo(source)
    if (tipo) return tipo
  }
  return 'Sin tipo'
}

function indexGrupos(grupos = []) {
  const byCodeCamp = new Map()
  const byCode = new Map()
  const codeCount = new Map()
  for (const g of grupos || []) {
    const code = normKpi(g.codigo || g.grupo_codigo || g.grupo_capacitacion)
    if (!code) continue
    const camp = normKpi(g.campana || g.campana_nombre)
    byCode.set(code, g)
    codeCount.set(code, (codeCount.get(code) || 0) + 1)
    if (camp) byCodeCamp.set(`${code}|${camp}`, g)
  }
  return { byCodeCamp, byCode, codeCount }
}

function findGrupo(index, code, camp) {
  const c = normKpi(code)
  if (!c) return null
  const campKey = normKpi(camp)
  if (campKey && index.byCodeCamp.has(`${c}|${campKey}`)) return index.byCodeCamp.get(`${c}|${campKey}`)
  // Solo usar byCode si el código es único (no repetido en varias campañas)
  if ((index.codeCount.get(c) || 0) <= 1) return index.byCode.get(c) || null
  return null
}

function mergeGrupoSources(grupos = [], campanasMetas = []) {
  const map = new Map()
  const put = (g) => {
    if (!g) return
    const code = normKpi(g.codigo || g.grupo_codigo || g.grupo_capacitacion)
    if (!code) return
    const camp = normKpi(g.campana || g.campana_nombre)
    const key = `${code}|${camp}`
    const prev = map.get(key) || {}
    const rawArea = String(g.area_traslado || prev.area_traslado || '').trim().toUpperCase()
    const isCancelado = String(g.estado || prev.estado || '').toUpperCase().includes('CANCEL')
    const isReclutamiento = !rawArea || rawArea === 'RECLUTAMIENTO'
    const rqQRaw = num(g.rq_solicitado ?? g.requerimiento)
    const rqFteRaw = num(g.rq_ftes_solicitado ?? g.rq_ftes)
    const rqQ = (!isCancelado && isReclutamiento) ? (rqQRaw > 0 ? rqQRaw : num(prev.rq_solicitado)) : 0
    const rqFte = (!isCancelado && isReclutamiento) ? (rqFteRaw > 0 ? rqFteRaw : num(prev.rq_ftes_solicitado)) : 0
    map.set(key, {
      ...prev,
      ...g,
      codigo: g.codigo || g.grupo_codigo || prev.codigo || prev.grupo_codigo,
      grupo_codigo: g.grupo_codigo || g.codigo || prev.grupo_codigo || prev.codigo,
      campana: g.campana || g.campana_nombre || prev.campana || prev.campana_nombre,
      area_traslado: g.area_traslado || prev.area_traslado,
      estado: g.estado || prev.estado,
      rq_solicitado: rqQ,
      rq_ftes_solicitado: rqFte,
      formador_nombre: g.formador_nombre || g.formador || prev.formador_nombre || prev.formador,
    })
  }
  ;(campanasMetas || []).forEach(put)
  ;(grupos || []).forEach(put)
  return Array.from(map.values())
}

function hasSiglaA(records = []) {
  return (records || []).some((r) => {
    const s = String(r.sigla || r.sigla_asistencia || '').toUpperCase().trim()
    return s === 'A'
  })
}

function isIngresoOp(record) {
  const s = String(record?.sigla || record?.sigla_asistencia || record?.estado || '').toUpperCase()
  return s.includes('I-OP') || s.includes('IOP') || s.includes('INGRESO A OPERACION')
}

function indexAsistencias(asistencias = []) {
  const map = new Map()
  for (const a of asistencias || []) {
    const doc = String(a.postulante_documento || a.documento || '').trim()
    if (!doc) continue
    const code = normKpi(a.codigo_grupo || a.grupo_codigo || a.grupo)
    if (!code) continue
    const camp = normKpi(a.campana)
    // Solo indexar con campaña para evitar contaminación cruzada entre grupos
    const key = camp ? `${doc}|${code}|${camp}` : `${doc}|${code}`
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(a)
  }
  return map
}

function recordsFor(index, doc, code, camp) {
  const c = normKpi(code)
  if (!c || !doc) return []
  const campKey = normKpi(camp)
  // Buscar con campaña primero; si no hay match, solo usar doc|code como último recurso
  // (sin campaña = registros sin campana, NO registros de otra campaña)
  if (campKey && index.has(`${doc}|${c}|${campKey}`)) return index.get(`${doc}|${c}|${campKey}`)
  // Solo caer a doc|code si NO existe ninguna clave con campaña para este doc+code
  // (evita traer asistencias de otros grupos/periodos)
  if (!campKey && index.has(`${doc}|${c}`)) return index.get(`${doc}|${c}`)
  return []
}

function isDescuento(row) {
  if (!row) return false
  if (row.isDescuento || row.is_descuento) return true
  const blob = `${row.estado || ''} ${row.motivo_baja || ''} ${row.motivo || ''} ${row.tipo_reclutado || ''} ${row.status_dia_1 || ''}`
  return blob.toUpperCase().includes('DESCUENTO')
}

function formadorName(grupo, records) {
  const fromGrupo = grupo?.formador_nombre || grupo?.formador || grupo?.nombre_formador || grupo?.responsable
  if (fromGrupo && !isJunkFormador(fromGrupo)) return String(fromGrupo).trim()
  for (const a of records) {
    const name = a.nombre_formador || a.formador_nombre || a.formador
    if (name && !isJunkFormador(name)) return String(name).trim()
  }
  return String(fromGrupo || '').trim()
}

function buildPeople(postulantes = [], asistencias = [], grupos = []) {
  const gIndex = indexGrupos(grupos)
  const aIndex = indexAsistencias(asistencias)
  const unique = new Map()

  // 1. Postulantes de nómina mapeados a su grupo
  const cohortPeople = new Map()
  for (const p of postulantes || []) {
    const doc = String(p.documento || p.postulante_documento || '').trim()
    if (!doc) continue
    const code = p.grupo_codigo || p.codigo_grupo || p.grupo
    const camp = p.campana
    const grupo = findGrupo(gIndex, code, camp)
    if (!grupo) continue
    const key = `${doc}|${normKpi(grupo.codigo || code)}|${normKpi(grupo.campana || camp)}`
    cohortPeople.set(key, { p, grupo, doc, code, camp })
  }

  // 2. Incorporar participantes que registraron asistencia en el aula aunque no figuren en nómina
  for (const a of asistencias || []) {
    const doc = String(a.postulante_documento || a.documento || '').trim()
    if (!doc) continue
    const code = a.codigo_grupo || a.grupo_codigo || a.grupo
    const camp = a.campana
    const grupo = findGrupo(gIndex, code, camp)
    if (!grupo) continue
    const key = `${doc}|${normKpi(grupo.codigo || code)}|${normKpi(grupo.campana || camp)}`
    if (!cohortPeople.has(key)) {
      cohortPeople.set(key, {
        p: {
          documento: doc,
          nombres: a.nombres || '',
          apellido_paterno: a.apellido_paterno || '',
          apellido_materno: a.apellido_materno || '',
          condicion: a.condicion_laboral || a.condicion || grupo.condicion || 'FULL TIME',
          campana: grupo.campana || camp,
          grupo_codigo: grupo.codigo || code,
          modalidad: grupo.modalidad,
          segmento: grupo.segmento,
        },
        grupo,
        doc,
        code,
        camp,
      })
    }
  }

  for (const { p, grupo, doc, code, camp } of cohortPeople.values()) {
    const records = recordsFor(aIndex, doc, code, camp)
    const formador = formadorName(grupo, records)
    const periodo = resolvePeriodoIngreso(grupo) || getGrupoPeriodo(grupo) || normalize2026Period(p.periodo_ingreso_op || p.periodo_reclutado) || ''
    const periodoReclutado = normalize2026Period(grupo.periodo || grupo.periodo_rys || p.periodo_reclutado || p.periodo) || ''
    if (!isPeriodoFormadorActivo(periodo) && !isPeriodoFormadorActivo(periodoReclutado)) continue
    const semana = Number(grupo.semana_trabajo || String(grupo.semana_label || p.semana_trabajo || '').replace(/\D/g, '') || 0) || null
    const fechaOjt = parseFechaAsistencia(grupo.fecha_inicio_ojt || p.fecha_conexion_ojt)
    const cond = cleanCond(p.condicion || p.condicion_laboral || records[0]?.condicion_laboral)
    const modalidad = cleanMod(grupo.modalidad || p.modalidad)
    const tipoReclutado = resolveTipo(p, records)

    // Ordenamiento cronológico estricto: fecha del día + hora de corte (o created_at / id)
    const sorted = [...records].sort((a, b) => {
      const da = parseFechaAsistencia(a.fecha_registro_asistencia || a.fecha_asistencia || a.fecha) || ''
      const db = parseFechaAsistencia(b.fecha_registro_asistencia || b.fecha_asistencia || b.fecha) || ''
      if (da !== db) return da.localeCompare(db)
      const ha = String(a.fecha_hora_registro || a.created_at || a.id || '')
      const hb = String(b.fecha_hora_registro || b.created_at || b.id || '')
      return ha.localeCompare(hb)
    })
    const last = sorted[sorted.length - 1]
    const descuento = isDescuento(p) || isDescuento(last)

    // 1. I-OP (Ingreso formal a operación)
    const iopRecord = sorted.find((r) => isIngresoOp(r))
    const tieneIngreso = Boolean(iopRecord) && !descuento
    const iop = tieneIngreso
    const iopDate = iopRecord
      ? parseFechaAsistencia(iopRecord.fecha_registro_asistencia || iopRecord.fecha_asistencia || iopRecord.fecha)
      : ''

    // 2. Presencia en aula / clase
    const hasAttendanceInClass = sorted.some((r) => {
      const s = String(r.sigla || r.sigla_asistencia || '').toUpperCase().trim()
      return s === 'A' || s === 'FJ' || s === 'I-OP' || s === 'CAPACITACION' || s === 'OJT'
    })
    const dia1InNomina = ['ASISTIO', 'SI', 'OK'].includes(String(p.dia_1 || '').toUpperCase().trim())

    // 3. Baja Día 1
    const txtEstado = String(last?.estado || '').toUpperCase()
    const txtMotivo = String(last?.motivo_baja || '').toUpperCase()
    const txtSigla = String(last?.sigla || last?.sigla_asistencia || '').toUpperCase().trim()
    const txtObs = String(last?.observacion_estado || '').toUpperCase()

    const isBajaDia1Record = txtMotivo.includes('BAJA DIA 1') || txtEstado.includes('BAJA DIA 1') || txtObs.includes('BAJA DIA 1') ||
      isBajaDia1(p.dia_1_obs || p.motivo_baja, p.status_dia_1 || p.sigla, p) ||
      (last && isBajaDia1(last.motivo_baja, last.sigla || last.sigla_asistencia, last))

    // Asistencia más allá del Día 1 inicial (Día 2 en adelante)
    const hasAttendanceBeyondDia1 = sorted.some((r) => {
      const s = String(r.sigla || r.sigla_asistencia || '').toUpperCase().trim()
      const d = parseFechaAsistencia(r.fecha_registro_asistencia || r.fecha_asistencia || r.fecha)
      const firstDate = parseFechaAsistencia(sorted[0]?.fecha_registro_asistencia || sorted[0]?.fecha_asistencia || sorted[0]?.fecha)
      return (s === 'A' || s === 'FJ' || s === 'I-OP') && d && firstDate && d > firstDate
    })

    // REGLA OFICIAL: Si es BAJA DIA 1 (incluso con presencia en C1 y falta en C2), exonera al formador
    const bajaD1 = !descuento && !tieneIngreso && isBajaDia1Record && !hasAttendanceBeyondDia1

    // Día 1 oficial (idéntico a Resumen Capacitación & Dotación)
    const dia1 = !descuento && !bajaD1 && (hasAttendanceInClass || dia1InNomina || tieneIngreso)

    // 4. Baja general en formación: último corte B, sin I-OP, sin Baja D1/sobredot/descuento
    let isBajaGeneral = false
    let fechaUltimaBaja = null
    let motivo = ''
    if (!descuento && !bajaD1 && !tieneIngreso) {
      const motivoExcluido = isMotivoExcluidoDesercionFormacion(txtMotivo, txtEstado, txtSigla)
      if (last && txtSigla === 'B' && !motivoExcluido) {
        isBajaGeneral = true
        fechaUltimaBaja = parseFechaAsistencia(last.fecha_registro_asistencia || last.fecha_asistencia || last.fecha)
        motivo = String(last.motivo_baja || last.motivo || 'BAJA').trim()
      }
    }

    // 5. OJT y clasificación deserción CT vs OJT (idéntico a Resumen Capacitación)
    const fechaOjtTarget = fechaOjt && fechaOjt !== 'No definida' ? fechaOjt : null
    const iopEnVentanaOjt = Boolean(tieneIngreso && (!fechaOjtTarget || !iopDate || iopDate >= fechaOjtTarget))
    const bajaEnOjt = Boolean(isBajaGeneral && (!fechaOjtTarget ? false : (!fechaUltimaBaja || fechaUltimaBaja >= fechaOjtTarget)))

    let attendedInOjt = false
    let isOjtDesertor = false
    let isCtDesertor = false

    if (dia1 || tieneIngreso) {
      attendedInOjt = sorted.some((r) => {
        const sigla = String(r.sigla || r.sigla_asistencia || '').toUpperCase().trim()
        const isPresence = sigla === 'A' || sigla === 'FJ' || sigla === 'OJT' || sigla === 'I-OP' || sigla === 'CAPACITACION' || sigla === 'ASISTIO'
        if (!isPresence) return false
        const rDate = parseFechaAsistencia(r.fecha_registro_asistencia || r.fecha_asistencia || r.fecha)
        if (fechaOjtTarget) return Boolean(rDate && rDate >= fechaOjtTarget)
        return sigla === 'OJT' || sigla === 'I-OP'
      }) || iopEnVentanaOjt

      if (attendedInOjt) {
        if (iopEnVentanaOjt) {
          // Graduado I-OP: no inflar deserción
        } else if (bajaEnOjt) {
          isOjtDesertor = true
        } else if (!isBajaGeneral) {
          // Asesor activo en OJT
        } else if (!isBajaDia1Record) {
          isCtDesertor = true
        }
      } else {
        if (isBajaGeneral && !isBajaDia1Record) {
          isCtDesertor = true
        }
      }
    }

    const ojt = Boolean(dia1 && (attendedInOjt || iop || isOjtDesertor))
    const bajaCt = isCtDesertor ? 1 : 0
    const bajaOjt = isOjtDesertor ? 1 : 0

    const segmento = String(grupo.segmento || p.segmento || 'SIN SEGMENTO').trim()
    const campana = String(grupo.campana || grupo.campana_nombre || camp || '').trim()
    const grupoCodigo = String(grupo.codigo || grupo.grupo_codigo || code || '').trim()
    const rqQ = num(grupo.rq_solicitado ?? grupo.requerimiento)
    const rqFte = num(grupo.rq_ftes_solicitado ?? grupo.rq_ftes)

    const row = {
      documento: doc,
      formador: formador || 'Sin formador',
      periodo,
      periodoReclutado,
      semana,
      segmento,
      campana,
      grupo: grupoCodigo,
      aulaKey: `${periodo}|${semana || ''}|${normKpi(segmento)}|${normKpi(campana)}|${normKpi(grupoCodigo)}`,
      rqQ,
      rqFte,
      modalidad,
      condicion: cond,
      tipoReclutado,
      dia1: dia1 ? 1 : 0,
      ojt: ojt ? 1 : 0,
      iop: iop ? 1 : 0,
      iopFtes: iop ? resolveFteWeight(cond, p.condicion, p.condicion_laboral) : 0,
      bajaCt,
      bajaOjt,
      motivo: (bajaCt || bajaOjt) ? motivo : '',
      etapaBaja: bajaOjt ? 'OJT' : (bajaCt ? 'CT' : ''),
    }

    const personKey = `${doc}|${row.aulaKey}`
    const prev = unique.get(personKey)
    if (!prev) {
      unique.set(personKey, row)
      continue
    }
    unique.set(personKey, {
      ...prev,
      dia1: Math.max(prev.dia1, row.dia1),
      ojt: Math.max(prev.ojt, row.ojt),
      iop: Math.max(prev.iop, row.iop),
      iopFtes: Math.max(prev.iopFtes, row.iopFtes),
      bajaCt: Math.max(prev.bajaCt, row.bajaCt),
      bajaOjt: Math.max(prev.bajaOjt, row.bajaOjt),
      motivo: row.motivo || prev.motivo,
      etapaBaja: row.etapaBaja || prev.etapaBaja,
    })
  }

  return Array.from(unique.values())
}

export function filterFormadorRows(rows, filters = {}) {
  const {
    periodo = 'ALL',
    periodoReclutado = 'ALL',
    semana = 'ALL',
    segmento = 'ALL',
    campana = 'ALL',
    grupo = 'ALL',
    formador = 'ALL',
    modalidad = 'ALL',
    condicion = 'ALL',
  } = filters

  const isAll = (v) => !v || v === 'ALL' || (Array.isArray(v) && (v.length === 0 || v.includes('ALL')))
  const toArray = (v) => Array.isArray(v) ? v : [v]

  return (rows || []).filter((row) => {
    if (!isPeriodoFormadorActivo(row.periodo) && !isPeriodoFormadorActivo(row.periodoReclutado)) return false

    if (!isAll(periodo)) {
      const arr = toArray(periodo).map(String)
      if (!arr.includes(String(row.periodo))) return false
    }

    if (!isAll(periodoReclutado)) {
      const arr = toArray(periodoReclutado).map(String)
      if (!arr.includes(String(row.periodoReclutado))) return false
    }

    if (!isAll(semana)) {
      const arr = toArray(semana).map(Number)
      if (!arr.includes(Number(row.semana))) return false
    }

    if (!isAll(segmento)) {
      const arr = toArray(segmento).map(normKpi)
      if (!arr.includes(normKpi(row.segmento))) return false
    }

    if (!isAll(campana)) {
      const arr = toArray(campana).map(normKpi)
      if (!arr.includes(normKpi(row.campana))) return false
    }

    if (!isAll(grupo)) {
      const arr = toArray(grupo).map(normKpi)
      if (!arr.includes(normKpi(row.grupo))) return false
    }

    if (!isAll(formador)) {
      const arr = toArray(formador)
      if (!arr.some((f) => matchName(row.formador, f))) return false
    }

    if (!isAll(modalidad)) {
      const arr = toArray(modalidad).map(cleanMod)
      if (!arr.includes(cleanMod(row.modalidad))) return false
    }

    if (!isAll(condicion)) {
      const arr = toArray(condicion).map(cleanCond)
      if (!arr.includes(cleanCond(row.condicion))) return false
    }

    return true
  })
}

export function buildFilterOptions(rows) {
  const periodos = new Set()
  const periodosReclutado = new Set()
  const semanas = new Set()
  const segmentos = new Map()
  const campanas = new Map()
  const grupos = new Map()
  const formadores = new Map()
  const modalidades = new Set()
  const condiciones = new Set()

  ;(rows || []).forEach((row) => {
    if (row.periodo) periodos.add(String(row.periodo).trim())
    if (row.periodoReclutado) periodosReclutado.add(String(row.periodoReclutado).trim())
    if (row.semana != null && String(row.semana).trim() !== '') semanas.add(Number(row.semana))
    if (row.segmento) {
      const clean = String(row.segmento).trim().replace(/\s+/g, ' ')
      const norm = normKpi(clean)
      if (norm && !segmentos.has(norm)) segmentos.set(norm, clean)
    }
    if (row.campana) {
      const clean = String(row.campana).trim().replace(/\s+/g, ' ')
      const norm = normKpi(clean)
      if (norm && !campanas.has(norm)) campanas.set(norm, clean)
    }
    if (row.grupo) {
      const clean = String(row.grupo).trim().replace(/\s+/g, ' ')
      const norm = normKpi(clean)
      if (norm && !grupos.has(norm)) grupos.set(norm, clean)
    }
    if (row.formador && !isJunkFormador(row.formador)) {
      const clean = String(row.formador).trim().replace(/\s+/g, ' ')
      const norm = normKpi(clean)
      if (norm && !formadores.has(norm)) formadores.set(norm, clean)
    }
    if (row.modalidad) {
      const mod = cleanMod(row.modalidad)
      if (mod) modalidades.add(mod)
    }
    if (row.condicion) {
      const cond = cleanCond(row.condicion)
      if (cond) condiciones.add(cond)
    }
  })

  return {
    periodos: Array.from(periodos).sort((a, b) => b.localeCompare(a)),
    periodosReclutado: Array.from(periodosReclutado).sort((a, b) => b.localeCompare(a)),
    semanas: Array.from(semanas).sort((a, b) => a - b),
    segmentos: Array.from(segmentos.values()).sort((a, b) => a.localeCompare(b)),
    campanas: Array.from(campanas.values()).sort((a, b) => a.localeCompare(b)),
    grupos: Array.from(grupos.values()).sort((a, b) => a.localeCompare(b)),
    formadores: Array.from(formadores.values()).sort((a, b) => a.localeCompare(b)),
    modalidades: Array.from(modalidades).filter(Boolean).sort(),
    condiciones: Array.from(condiciones).filter(Boolean).sort(),
  }
}

export function resolveLockedFormador(rows, userProfile) {
  const candidates = [
    userProfile?.nombre_completo,
    userProfile?.nombre,
    userProfile?.alias,
  ].filter(Boolean)
  const names = Array.from(new Set((rows || []).map((r) => String(r.formador || '').trim()).filter(Boolean)))
  for (const cand of candidates) {
    const hit = names.find((n) => matchName(n, cand))
    if (hit) return hit
  }
  return null
}

export function semaforoDesercion(pctValue) {
  const value = num(pctValue)
  if (value < 38.4) return 'VERDE'
  if (value <= 40) return 'AMBAR'
  return 'ROJO'
}

export function semaforoDotacion(pctValue) {
  const value = num(pctValue)
  if (value >= 95) return 'VERDE'
  if (value >= 80) return 'AMBAR'
  return 'ROJO'
}

export function semaforoIngresoOp(pctValue) {
  const value = num(pctValue)
  if (value >= 90) return 'VERDE'
  if (value >= 80) return 'AMBAR'
  return 'ROJO'
}

function semaforoAula(aula) {
  if (!aula.formador || isJunkFormador(aula.formador) || !aula.dia1) return 'CRITICO'
  return semaforoDesercion(aula.pctDesercion)
}

function semaforoCaida(row) {
  if (!row.dia1) return 'CRITICO'
  return semaforoDesercion(row.pctDesercion)
}

export function buildFormadorPeople(postulantes, asistencias, grupos, campanasMetas) {
  return buildPeople(postulantes, asistencias, mergeGrupoSources(grupos, campanasMetas))
}

function emptyTotals() {
  return { dia1: 0, ojt: 0, iop: 0, iopFtes: 0, desercion: 0, bajaCt: 0, bajaOjt: 0, rqQ: 0, rqFte: 0 }
}

function addPersonTotals(acc, row) {
  acc.dia1 += row.dia1
  acc.ojt += row.ojt
  acc.iop += row.iop
  acc.iopFtes += row.iopFtes
  acc.bajaCt += row.bajaCt
  acc.bajaOjt += row.bajaOjt
  acc.desercion += row.bajaCt + row.bajaOjt
}

function addUniqueRq(seen, acc, row) {
  const key = row.aulaKey
  if (!key || seen.has(key)) return
  seen.add(key)
  acc.rqQ += num(row.rqQ)
  acc.rqFte += num(row.rqFte)
}

function packGauge(acc, nombre = 'Corte') {
  const pctDot = acc.rqFte > 0 ? pct(acc.iopFtes, acc.rqFte) : (acc.iopFtes > 0 ? 100 : 0)
  const pctOp = acc.rqQ > 0 ? pct(acc.iop, acc.rqQ) : (acc.iop > 0 ? 100 : 0)
  return {
    nombre,
    ...acc,
    pctDesercion: pct(acc.desercion, acc.dia1),
    pctIngresoPers: pctOp,
    pctIngresoFte: pctDot,
    pctDotacion: pctDot,
    pctOjtD1: pct(acc.ojt, acc.dia1),
    pctD1Rq: pct(acc.dia1, acc.rqQ),
  }
}

export const GAUGE_METRICS = {
  desercion: {
    id: 'desercion',
    label: 'Deserción',
    valueKey: 'pctDesercion',
    partKey: 'desercion',
    totalKey: 'dia1',
    partLabel: 'bajas CT+OJT',
    totalLabel: 'Día 1 (sigla A)',
    matrixKey: 'pctDesercion',
    invert: true,
    semaforo: 'desercion',
  },
  ingresosPers: {
    id: 'ingresosPers',
    label: 'Ingresos pers.',
    valueKey: 'pctIngresoPers',
    partKey: 'iop',
    totalKey: 'rqQ',
    partLabel: 'I-OP pers.',
    totalLabel: 'RQ Q',
    matrixKey: 'pctOp',
    invert: false,
    semaforo: 'ingresoOp',
  },
  dotacion: {
    id: 'dotacion',
    label: 'Dotación',
    valueKey: 'pctDotacion',
    partKey: 'iopFtes',
    totalKey: 'rqFte',
    partLabel: 'I-OP FTE',
    totalLabel: 'RQ FTES',
    matrixKey: 'pctDotacion',
    invert: false,
    digits: 1,
    semaforo: 'dotacion',
  },
}

function emptyCell(key) {
  return {
    key,
    empty: true,
    dia1: 0,
    desercion: 0,
    iop: 0,
    iopFtes: 0,
    rqQ: 0,
    rqFte: 0,
    aulas: 0,
    pctDesercion: 0,
    pctDotacion: 0,
    pctOp: 0,
    pctFte: 0,
  }
}

function packMatrixCell(key, raw) {
  if (!raw) return emptyCell(key)
  const iopFtes = Math.round(num(raw.iopFtes) * 10) / 10
  const pctDot = raw.rqFte > 0 ? pct(raw.iopFtes, raw.rqFte) : (raw.iopFtes > 0 ? 100 : 0)
  const pctOp = raw.rqQ > 0 ? pct(raw.iop, raw.rqQ) : (raw.iop > 0 ? 100 : 0)
  return {
    key,
    empty: raw.dia1 === 0 && raw.iop === 0 && raw.desercion === 0 && iopFtes === 0,
    dia1: raw.dia1,
    desercion: raw.desercion,
    iop: raw.iop,
    iopFtes,
    rqQ: raw.rqQ,
    rqFte: raw.rqFte,
    aulas: raw.aulas || 0,
    pctDesercion: pct(raw.desercion, raw.dia1),
    pctDotacion: pctDot,
    pctOp,
    pctFte: pctDot,
  }
}

function buildTimeMatrix(people, axis, periodAxisType = 'periodo') {
  const colMap = new Map()
  const formadorTot = new Map()
  const formadorAulas = new Map()
  const cells = new Map()
  const cellRq = new Map()
  const cellAulas = new Map()

  people.forEach((row) => {
    if (isJunkFormador(row.formador)) return
    const colKey = axis === 'semana'
      ? (row.semana == null || String(row.semana).trim() === '' ? '' : String(row.semana))
      : (periodAxisType === 'inicio'
          ? String(row.periodoReclutado || row.periodo || '')
          : String(row.periodo || row.periodoReclutado || ''))
    if (!colKey) return

    if (!colMap.has(colKey)) {
      colMap.set(colKey, {
        key: colKey,
        label: axis === 'semana' ? `Sem ${colKey}` : colKey,
        sort: axis === 'semana' ? Number(colKey) : colKey,
      })
    }

    if (!formadorTot.has(row.formador)) {
      formadorTot.set(row.formador, { nombre: row.formador, dia1: 0, iop: 0, iopFtes: 0 })
      formadorAulas.set(row.formador, new Set())
    }
    const tot = formadorTot.get(row.formador)
    tot.dia1 += row.dia1
    tot.iop += row.iop
    tot.iopFtes += row.iopFtes
    if (row.aulaKey) formadorAulas.get(row.formador).add(row.aulaKey)

    const cellKey = `${row.formador}|${colKey}`
    if (!cells.has(cellKey)) cells.set(cellKey, { dia1: 0, desercion: 0, iop: 0, iopFtes: 0, rqQ: 0, rqFte: 0, aulas: 0 })
    const cell = cells.get(cellKey)
    cell.dia1 += row.dia1
    cell.desercion += row.bajaCt + row.bajaOjt
    cell.iop += row.iop
    cell.iopFtes += row.iopFtes
    if (!cellRq.has(cellKey)) cellRq.set(cellKey, new Set())
    addUniqueRq(cellRq.get(cellKey), cell, row)
    if (!cellAulas.has(cellKey)) cellAulas.set(cellKey, new Set())
    if (row.aulaKey) cellAulas.get(cellKey).add(row.aulaKey)
  })

  cellAulas.forEach((set, cellKey) => {
    const cell = cells.get(cellKey)
    if (cell) cell.aulas = set.size
  })

  const columns = Array.from(colMap.values()).sort((a, b) => {
    if (typeof a.sort === 'number' && typeof b.sort === 'number') return a.sort - b.sort
    return String(a.sort).localeCompare(String(b.sort))
  })

  const rows = Array.from(formadorTot.values())
    .sort((a, b) => b.dia1 - a.dia1 || b.iop - a.iop)
    .map((f) => ({
      nombre: f.nombre,
      aulas: formadorAulas.get(f.nombre)?.size || 0,
      iopFtes: f.iopFtes,
      cells: columns.map((col) => packMatrixCell(col.key, cells.get(`${f.nombre}|${col.key}`))),
    }))

  return { columns, rows }
}

export function buildFormadorModel(rows, options = {}) {
  const { periodAxisType = 'periodo' } = options
  const people = (rows || []).filter((r) => r.dia1 || r.iop)
  const corteAcc = emptyTotals()
  const corteRq = new Set()
  people.forEach((row) => {
    addPersonTotals(corteAcc, row)
    addUniqueRq(corteRq, corteAcc, row)
  })

  const pctDotacionTot = corteAcc.rqFte > 0 ? pct(corteAcc.iopFtes, corteAcc.rqFte) : (corteAcc.iopFtes > 0 ? 100 : 0)
  const pctIngresoPersTot = corteAcc.rqQ > 0 ? pct(corteAcc.iop, corteAcc.rqQ) : (corteAcc.iop > 0 ? 100 : 0)

  const totals = {
    ...corteAcc,
    pctOjtD1: pct(corteAcc.ojt, corteAcc.dia1),
    pctOpOjt: pct(corteAcc.iop, corteAcc.ojt),
    pctEfectividad: pct(corteAcc.iop, corteAcc.dia1),
    pctDesercion: pct(corteAcc.desercion, corteAcc.dia1),
    pctDesercionCt: pct(corteAcc.bajaCt, corteAcc.dia1),
    pctDesercionOjt: pct(corteAcc.bajaOjt, corteAcc.ojt),
    pctIngresoPers: pctIngresoPersTot,
    pctIngresoFte: pctDotacionTot,
    pctDotacion: pctDotacionTot,
  }

  const formadorMap = new Map()
  const formadorRq = new Map()
  people.forEach((row) => {
    if (isJunkFormador(row.formador)) return
    if (!formadorMap.has(row.formador)) {
      formadorMap.set(row.formador, { nombre: row.formador, ...emptyTotals(), aulas: 0 })
      formadorRq.set(row.formador, new Set())
    }
    const f = formadorMap.get(row.formador)
    addPersonTotals(f, row)
    addUniqueRq(formadorRq.get(row.formador), f, row)
  })
  const aulasPorFormador = new Map()
  people.forEach((row) => {
    if (isJunkFormador(row.formador)) return
    const key = `${row.formador}|${row.grupo}|${row.campana}|${row.semana}`
    if (!aulasPorFormador.has(key)) {
      aulasPorFormador.set(key, row.formador)
      const f = formadorMap.get(row.formador)
      if (f) f.aulas += 1
    }
  })

  const formadores = Array.from(formadorMap.values()).map((f) => {
    const pctDot = f.rqFte > 0 ? pct(f.iopFtes, f.rqFte) : (f.iopFtes > 0 ? 100 : 0)
    const pctOp = f.rqQ > 0 ? pct(f.iop, f.rqQ) : (f.iop > 0 ? 100 : 0)
    const packed = {
      ...f,
      pctDesercion: pct(f.desercion, f.dia1),
      pctEfectividad: pct(f.iop, f.dia1),
      pctIngresoPers: pctOp,
      pctIngresoFte: pctDot,
      pctDotacion: pctDot,
    }
    packed.semaforo = semaforoCaida(packed)
    return packed
  }).sort((a, b) => b.iop - a.iop || a.pctDesercion - b.pctDesercion)

  const alertasCaidas = formadores
    .filter((f) => f.desercion > 0)
    .slice()
    .sort((a, b) => {
      const order = { ROJO: 0, AMBAR: 1, VERDE: 2, CRITICO: 3 }
      return (order[a.semaforo] - order[b.semaforo]) || (b.pctDesercion - a.pctDesercion) || (b.desercion - a.desercion)
    })

  const gauges = {
    corte: packGauge(corteAcc, 'Corte'),
    formadores: Object.fromEntries(formadores.map((f) => [f.nombre, packGauge(f, f.nombre)])),
  }

  const weeklyMap = new Map()
  const periodMap = new Map()
  people.forEach((row) => {
    if (row.semana != null && String(row.semana).trim() !== '') {
      if (!weeklyMap.has(row.semana)) {
        weeklyMap.set(row.semana, { semana: row.semana, label: `Sem ${row.semana}`, dia1: 0, ojt: 0, iop: 0, desercion: 0 })
      }
      const w = weeklyMap.get(row.semana)
      w.dia1 += row.dia1
      w.ojt += row.ojt
      w.iop += row.iop
      w.desercion += row.bajaCt + row.bajaOjt
    }
    const pKey = periodAxisType === 'inicio' ? (row.periodoReclutado || row.periodo) : (row.periodo || row.periodoReclutado)
    if (pKey) {
      if (!periodMap.has(pKey)) {
        periodMap.set(pKey, { periodo: pKey, label: pKey, dia1: 0, ojt: 0, iop: 0, desercion: 0 })
      }
      const p = periodMap.get(pKey)
      p.dia1 += row.dia1
      p.ojt += row.ojt
      p.iop += row.iop
      p.desercion += row.bajaCt + row.bajaOjt
    }
  })

  const tipoMap = new Map()
  people.forEach((row) => {
    const t = row.tipoReclutado || 'Sin tipo'
    tipoMap.set(t, (tipoMap.get(t) || 0) + 1)
  })
  const tipos = Array.from(tipoMap.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)

  const motivoMap = new Map()
  people.forEach((row) => {
    if (!row.motivo || (!row.bajaCt && !row.bajaOjt)) return
    const key = `${row.etapaBaja}|${row.motivo}`
    if (!motivoMap.has(key)) {
      motivoMap.set(key, { nombre: row.motivo, etapa: row.etapaBaja, value: 0 })
    }
    motivoMap.get(key).value += 1
  })
  const motivos = Array.from(motivoMap.values()).sort((a, b) => b.value - a.value)

  const aulaMap = new Map()
  people.forEach((row) => {
    const key = `${row.grupo}|${row.campana}|${row.semana}|${row.periodo}`
    if (!aulaMap.has(key)) {
      aulaMap.set(key, {
        key,
        grupo: row.grupo,
        campana: row.campana,
        segmento: row.segmento,
        semana: row.semana,
        periodo: row.periodo,
        formador: row.formador,
        modalidad: row.modalidad,
        dia1: 0, ojt: 0, iop: 0, bajaCt: 0, bajaOjt: 0,
      })
    }
    const a = aulaMap.get(key)
    a.dia1 += row.dia1
    a.ojt += row.ojt
    a.iop += row.iop
    a.bajaCt += row.bajaCt
    a.bajaOjt += row.bajaOjt
  })
  const aulas = Array.from(aulaMap.values()).map((a) => {
    const desercion = a.bajaCt + a.bajaOjt
    const packed = {
      ...a,
      desercion,
      pctEfectividad: pct(a.iop, a.dia1),
      pctDesercion: pct(desercion, a.dia1),
    }
    packed.semaforo = semaforoAula(packed)
    return packed
  }).sort((a, b) => {
    const order = { CRITICO: 0, ROJO: 1, AMBAR: 2, VERDE: 3 }
    return (order[a.semaforo] - order[b.semaforo]) || (b.pctDesercion - a.pctDesercion)
  })

  const matrixWeek = buildTimeMatrix(people, 'semana')
  const matrixPeriod = buildTimeMatrix(people, 'periodo', 'periodo')
  const matrixPeriodoInicio = buildTimeMatrix(people, 'periodo', 'inicio')

  return {
    totals,
    gauges,
    formadores,
    alertasCaidas,
    weekly: Array.from(weeklyMap.values()).sort((a, b) => a.semana - b.semana),
    periods: Array.from(periodMap.values()).sort((a, b) => a.periodo.localeCompare(b.periodo)),
    matrixWeek,
    matrixPeriod,
    matrixPeriodoInicio,
    tipos,
    motivos,
    aulas,
    funnel: [
      { nombre: 'Día 1 capacitación', d1Show: totals.dia1 },
      { nombre: 'Pasaron a OJT', d1Show: totals.ojt },
      { nombre: 'Ingreso OP', d1Show: totals.iop },
    ],
    fuga: [
      { nombre: 'Partida · Día 1', d1Show: totals.dia1 },
      { nombre: 'Baja en capacitación', d1Show: totals.bajaCt },
      { nombre: 'Baja en OJT', d1Show: totals.bajaOjt },
      { nombre: 'Quedaron en operación', d1Show: totals.iop },
    ],
  }
}
