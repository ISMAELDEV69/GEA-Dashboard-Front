import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle, CheckCircle2, FileSpreadsheet, GraduationCap, Loader2, Upload, Users,
} from 'lucide-react'
import PageLayout from '../components/ui/PageLayout'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import {
  AREAS_BOLSA_CAPA,
  TIPOS_RECLUTADOR_CAPA,
  adjudicarPostulantesPoolBulk,
  crearNotificacion,
  fetchNominasGrupoCapa,
  findGrupoCapacidad,
  invalidateCache,
  isAreaBolsaCapa,
  saveGrupoCapacitacion,
  tipoReclutadorFromAreaCapa,
  tipoReclutadoFromAreaCapa,
  parseSheetMatrixCandidates,
} from '../lib/dataService'
import {
  cleanDocumento,
  NOMINA_DB_FIELDS,
  parseFechaNacimiento,
  parseEdadValue,
  normalizeTiempoExperiencia,
  extractPhonesFromText,
} from '../lib/nominaConsolidadoSchema'
import { inferSegmento } from '../lib/capacidadRysSync'
import { supabase } from '../lib/supabase'

const EMPTY_FORM = {
  codigo: '',
  campana_nombre: '',
  segmento: '',
  area_traslado: 'RECUPERADO',
  semana_label: '',
  semana_trabajo: '',
  modalidad: 'PRESENCIAL',
  periodo: '',
  periodo_ingreso_op: '',
  fecha_registro: '',
  fecha_inicio_ojt: '',
  fecha_ingreso_op: '',
}

function normHeader(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
}

async function parseCapaExcel(file) {
  if (!file) return []
  const { getXLSX } = await import('../lib/exportExcel')
  const XLSX = await getXLSX()
  const data = await file.arrayBuffer()
  const wb = XLSX.read(data, { type: 'array', cellText: true, cellDates: true })

  let bestRows = []

  // 1. Probar primero con el motor oficial de Nómina Pool (el mismo que usa Bolsa de Postulantes) en cada pestaña
  for (const sheetName of (wb.SheetNames || [])) {
    const worksheet = wb.Sheets[sheetName]
    if (!worksheet) continue
    const matrix = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, dateNF: 'yyyy-mm-dd', defval: '' })
    if (!matrix || matrix.length < 2) continue

    try {
      const parsed = await parseSheetMatrixCandidates(matrix, { limitLast2Months: false })
      if (parsed && parsed.length > bestRows.length) {
        bestRows = parsed
      }
    } catch (e) {
      console.warn('Error parseando hoja con parseSheetMatrixCandidates:', sheetName, e)
    }
  }

  // 2. Si parseSheetMatrixCandidates no detectó filas (ej. formato tabular plano sin Google Form headers), escanear por columnas
  if (bestRows.length === 0) {
    for (const sheetName of (wb.SheetNames || [])) {
      const worksheet = wb.Sheets[sheetName]
      if (!worksheet) continue
      const matrix = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, dateNF: 'yyyy-mm-dd', defval: '' })
      if (!matrix || matrix.length < 2) continue

      // Buscar la fila de encabezados en las primeras 20 filas
      let headerRowIdx = -1
      let colMap = {}

      for (let r = 0; r < Math.min(matrix.length, 20); r++) {
        const row = matrix[r] || []
        const hasDocHeader = row.some(cell => {
          const s = normHeader(cell)
          return s.includes('DNI') || s.includes('DOCUMENTO') || s.includes('NRO DE DNI') || s.includes('CE') || s.includes('CEDULA')
        })
        if (hasDocHeader) {
          headerRowIdx = r
          row.forEach((cell, cIdx) => {
            const h = normHeader(cell)
            if (h.includes('DNI') || h.includes('DOCUMENTO') || h.includes('CE') || h.includes('CEDULA')) {
              if (colMap.doc === undefined) colMap.doc = cIdx
            } else if (h.includes('APELLIDO PATERNO') || h === 'PATERNO') {
              colMap.ape_pat = cIdx
            } else if (h.includes('APELLIDO MATERNO') || h === 'MATERNO') {
              colMap.ape_mat = cIdx
            } else if (h.includes('APELLIDOS') || h.includes('APELLIDO')) {
              if (colMap.apellidos === undefined) colMap.apellidos = cIdx
            } else if (h.includes('NOMBRE COMPLETO') || h.includes('NOMBRES COMPLETOS') || h.includes('NOMBRE') || h.includes('NOMBRES')) {
              if (colMap.nombres === undefined) colMap.nombres = cIdx
            } else if (h.includes('CELULAR REFERENCIA') || h.includes('TELEFONO REFERENCIA') || h.includes('TEL REF') || h.includes('CEL REF')) {
              if (colMap.cel_ref === undefined) colMap.cel_ref = cIdx
            } else if (h.includes('CELULAR') || h.includes('TELEFONO') || h.includes('MOVIL') || h.includes('CEL')) {
              if (colMap.cel === undefined) colMap.cel = cIdx
            } else if (h.includes('CORREO') || h.includes('EMAIL') || h.includes('MAIL')) {
              if (colMap.correo === undefined) colMap.correo = cIdx
            } else if (h.includes('GENERO') || h === 'SEXO') {
              if (colMap.genero === undefined) colMap.genero = cIdx
            } else if (h.includes('FECHA DE NACIMIENTO') || h.includes('FECHA NACIMIENTO') || h.includes('FEC NAC') || h.includes('F NAC')) {
              if (colMap.fecha_nacimiento === undefined) colMap.fecha_nacimiento = cIdx
            } else if (h === 'EDAD' || h.startsWith('EDAD ') || h.includes('EDAD (') || h === 'AGE') {
              if (colMap.edad === undefined) colMap.edad = cIdx
            } else if (h.includes('ESTADO CIVIL') || h.includes('CIVIL')) {
              if (colMap.estado_civil === undefined) colMap.estado_civil = cIdx
            } else if (h.includes('HIJOS') || h.includes('NUMERO DE HIJOS') || h.includes('N HIJOS')) {
              if (colMap.n_hijos === undefined) colMap.n_hijos = cIdx
            } else if (h.includes('NIVEL ACADEMICO') || h.includes('GRADO') || h.includes('ESTUDIOS') || h.includes('NIVEL DE ESTUDIOS')) {
              if (colMap.nivel_academico === undefined) colMap.nivel_academico = cIdx
            } else if (h.includes('CARRERA') || h.includes('PROFESION')) {
              if (colMap.carrera === undefined) colMap.carrera = cIdx
            } else if (h.includes('NACIONALIDAD') || h.includes('PAIS')) {
              if (colMap.nacionalidad === undefined) colMap.nacionalidad = cIdx
            } else if (h.includes('LUGAR DE RESIDENCIA') || h.includes('LUGAR RESIDENCIA') || h.includes('DEPARTAMENTO')) {
              if (colMap.lugar_residencia === undefined) colMap.lugar_residencia = cIdx
            } else if (h.includes('DISTRITO DE RESIDENCIA') || h.includes('DISTRITO RESIDENCIA') || h.includes('DISTRITO')) {
              if (colMap.distrito_residencia === undefined) colMap.distrito_residencia = cIdx
            } else if (h.includes('DIRECCION DE DOMICILIO') || h.includes('DIRECCION DOMICILIO') || h.includes('DIRECCION') || h.includes('DOMICILIO')) {
              if (colMap.direccion_domicilio === undefined) colMap.direccion_domicilio = cIdx
            } else if (h.includes('TIPO DE EXPERIENCIA') || (h.includes('EXPERIENCIA') && h.includes('ORIENTADO'))) {
              if (colMap.exp_tipo_campana === undefined) colMap.exp_tipo_campana = cIdx
            } else if (h.includes('CALL CENTER') || h.includes('EXP CALL')) {
              if (colMap.exp_call_center === undefined) colMap.exp_call_center = cIdx
            } else if (h.includes('TIEMPO') && h.includes('EXPERIENCIA')) {
              if (h.includes('OTRA') || colMap.exp_tiempo_call !== undefined) {
                if (colMap.exp_tiempo_otra === undefined) colMap.exp_tiempo_otra = cIdx
              } else {
                colMap.exp_tiempo_call = cIdx
              }
            } else if (h.includes('OTRA EXPERIENCIA')) {
              if (colMap.exp_otra === undefined) colMap.exp_otra = cIdx
            } else if (h.includes('FUENTE') || h.includes('MEDIO')) {
              if (colMap.fuente_oferta === undefined) colMap.fuente_oferta = cIdx
            } else if (h.includes('SEDE')) {
              if (colMap.sede === undefined) colMap.sede = cIdx
            } else if (h.includes('MODALIDAD')) {
              if (colMap.modalidad === undefined) colMap.modalidad = cIdx
            } else if (h.includes('CONDICION')) {
              if (colMap.condicion === undefined) colMap.condicion = cIdx
            } else if (h.includes('HORARIO')) {
              if (colMap.horario_gestion === undefined) colMap.horario_gestion = cIdx
            } else if (h.includes('DESCANSO')) {
              if (colMap.descanso === undefined) colMap.descanso = cIdx
            }
          })
          break
        }
      }

      if (headerRowIdx >= 0 && colMap.doc !== undefined) {
        const rowsFound = []
        for (let r = headerRowIdx + 1; r < matrix.length; r++) {
          const row = matrix[r]
          if (!row || !row.length) continue
          const doc = cleanDocumento(row[colMap.doc])
          if (!doc || doc.length < 5) continue

          let apePat = colMap.ape_pat !== undefined ? String(row[colMap.ape_pat] || '').trim() : ''
          let apeMat = colMap.ape_mat !== undefined ? String(row[colMap.ape_mat] || '').trim() : ''
          let nom = colMap.nombres !== undefined ? String(row[colMap.nombres] || '').trim() : ''

          if (!apePat && colMap.apellidos !== undefined) {
            const fullApe = String(row[colMap.apellidos] || '').trim().split(/\s+/)
            apePat = fullApe[0] || ''
            apeMat = fullApe.slice(1).join(' ') || ''
          }

          const rawFnVal = colMap.fecha_nacimiento !== undefined ? row[colMap.fecha_nacimiento] : null
          const rawEdadVal = colMap.edad !== undefined ? row[colMap.edad] : null
          const parsedFn = parseFechaNacimiento(rawFnVal, rawEdadVal) || ''
          const parsedEdad = parseEdadValue(rawEdadVal, parsedFn)
          const rawCel = colMap.cel !== undefined ? row[colMap.cel] : ''
          const rawRef = colMap.cel_ref !== undefined ? row[colMap.cel_ref] : ''
          const celObj = extractPhonesFromText(rawCel)
          const refObj = extractPhonesFromText(rawRef)
          const expTCall = colMap.exp_tiempo_call !== undefined ? (normalizeTiempoExperiencia(row[colMap.exp_tiempo_call]) || String(row[colMap.exp_tiempo_call] || '').trim()) : ''
          const expTOtra = colMap.exp_tiempo_otra !== undefined ? (normalizeTiempoExperiencia(row[colMap.exp_tiempo_otra]) || String(row[colMap.exp_tiempo_otra] || '').trim()) : ''

          rowsFound.push({
            documento: doc,
            apellido_paterno: apePat,
            apellido_materno: apeMat,
            nombres: nom,
            celular: celObj.primary || '',
            celular_referencia: refObj.primary || celObj.secondary || '',
            correo: colMap.correo !== undefined ? String(row[colMap.correo] || '').trim() : '',
            genero: colMap.genero !== undefined ? String(row[colMap.genero] || '').trim() : '',
            fecha_nacimiento: parsedFn,
            edad: parsedEdad !== null ? String(parsedEdad) : '',
            estado_civil: colMap.estado_civil !== undefined ? String(row[colMap.estado_civil] || '').trim() : '',
            n_hijos: colMap.n_hijos !== undefined ? String(row[colMap.n_hijos] || '').trim() : '',
            nivel_academico: colMap.nivel_academico !== undefined ? String(row[colMap.nivel_academico] || '').trim() : '',
            carrera: colMap.carrera !== undefined ? String(row[colMap.carrera] || '').trim() : '',
            nacionalidad: colMap.nacionalidad !== undefined ? String(row[colMap.nacionalidad] || '').trim() : '',
            lugar_residencia: colMap.lugar_residencia !== undefined ? String(row[colMap.lugar_residencia] || '').trim() : '',
            distrito_residencia: colMap.distrito_residencia !== undefined ? String(row[colMap.distrito_residencia] || '').trim() : '',
            direccion_domicilio: colMap.direccion_domicilio !== undefined ? String(row[colMap.direccion_domicilio] || '').trim() : '',
            exp_call_center: colMap.exp_call_center !== undefined ? String(row[colMap.exp_call_center] || '').trim() : '',
            exp_tipo_campana: colMap.exp_tipo_campana !== undefined ? String(row[colMap.exp_tipo_campana] || '').trim() : '',
            exp_tiempo_call: expTCall,
            exp_tiempo_campana: expTCall,
            exp_otra: colMap.exp_otra !== undefined ? String(row[colMap.exp_otra] || '').trim() : '',
            exp_tiempo_otra: expTOtra,
            fuente_oferta: colMap.fuente_oferta !== undefined ? String(row[colMap.fuente_oferta] || '').trim() : '',
            sede: colMap.sede !== undefined ? String(row[colMap.sede] || '').trim() : '',
            modalidad: colMap.modalidad !== undefined ? String(row[colMap.modalidad] || '').trim() : '',
            condicion: colMap.condicion !== undefined ? String(row[colMap.condicion] || '').trim() : '',
            horario_gestion: colMap.horario_gestion !== undefined ? String(row[colMap.horario_gestion] || '').trim() : '',
            descanso: colMap.descanso !== undefined ? String(row[colMap.descanso] || '').trim() : '',
          })
        }

        if (rowsFound.length > bestRows.length) {
          bestRows = rowsFound
        }
      }
    }
  }

  // 3. Normalizar, estructurar nombres/apellidos y deduplicar por DNI preservando todos los campos
  const seen = new Set()
  const cleanList = []
  for (const item of bestRows) {
    const doc = cleanDocumento(item.documento)
    if (!doc || seen.has(doc)) continue
    seen.add(doc)

    let apePat = item.apellido_paterno || ''
    let apeMat = item.apellido_materno || ''
    let nom = item.nombres || ''

    // Si los nombres vienen concatenados con apellidos (ej. "MONTOYA MANCHE ENRIQUE")
    if (!apePat && !apeMat && nom) {
      const parts = nom.trim().split(/\s+/)
      if (parts.length >= 3) {
        apePat = parts[0]
        apeMat = parts[1]
        nom = parts.slice(2).join(' ')
      } else if (parts.length === 2) {
        apePat = parts[0]
        nom = parts[1]
      }
    }

    cleanList.push({
      ...item,
      documento: doc,
      apellido_paterno: apePat,
      apellido_materno: apeMat,
      nombres: nom,
      celular: item.celular || ''
    })
  }

  return cleanList
}

function getPeriodoVal(g) {
  return String(g?.periodo || g?.periodo_ingreso_op || '').trim() || 'SIN PERIODO'
}

function getSemanaVal(g) {
  if (!g) return 'SIN SEMANA'
  const s = g.semana_label || (g.semana_trabajo ? `SEM ${g.semana_trabajo}` : (g.semana ? `SEM ${g.semana}` : ''))
  if (!s) return 'SIN SEMANA'
  const num = String(s).replace(/\D/g, '')
  return num ? `SEM ${num}` : String(s).trim().toUpperCase()
}

function matchSemana(valA, valB) {
  if (!valA || !valB) return false
  const numA = parseInt(String(valA).replace(/\D/g, ''), 10)
  const numB = parseInt(String(valB).replace(/\D/g, ''), 10)
  if (!Number.isNaN(numA) && !Number.isNaN(numB)) return numA === numB
  return String(valA).trim().toUpperCase() === String(valB).trim().toUpperCase()
}

function getSegmentoVal(g) {
  const seg = g?.segmento || inferSegmento(g?.campana || g?.campana_nombre || '')
  return String(seg || '').trim().toUpperCase()
}

export function matchSegmento(segA, segB) {
  if (!segA || !segB) return false
  const a = String(segA).trim().toUpperCase()
  const b = String(segB).trim().toUpperCase()
  if (a === b) return true

  // Variantes de Inbound Perú (PEI = Perú Inbound)
  const isInbound = (s) => (
    s === 'CLARO PEI' || s === 'CLARO PE INBOUND' || s === 'CLARO PERU INBOUND' || s === 'CLARO PERU' || s === 'CLARO INBOUND'
  )
  if (isInbound(a) && isInbound(b)) {
    if (!a.includes('OUT') && !b.includes('OUT') && !a.includes('RETENCION') && !b.includes('RETENCION')) {
      return true
    }
  }

  // Variantes de Outbound Perú (PEO = Perú Outbound)
  const isOutbound = (s) => (
    s === 'CLARO PEO' || s === 'CLARO PE OUT' || s === 'CLARO PERU OUT' || s === 'CLARO OUT' || s === 'CLARO OUTBOUND'
  )
  if (isOutbound(a) && isOutbound(b)) {
    return true
  }

  // Variantes de Retenciones
  if (a.includes('RETENCION') && b.includes('RETENCION')) {
    return true
  }

  return false
}

function getCampanaVal(g) {
  return String(g?.campana || g?.campana_nombre || g?.campaign || '').trim().toUpperCase()
}

function getCodigoVal(g) {
  return String(g?.codigo || g?.grupo_codigo || '').trim().toUpperCase()
}

function grupoKey(g) {
  return `${getCampanaVal(g)}|${getCodigoVal(g)}`
}


export default function BolsaCapa({ grupos = [], campanas = [], postulantes = [], userProfile = null, onRefresh }) {
  const fileRef = useRef(null)
  const [form, setForm] = useState({ ...EMPTY_FORM })
  const [savingGrupo, setSavingGrupo] = useState(false)
  const [selectedKey, setSelectedKey] = useState('')
  const [people, setPeople] = useState([])
  const [selectedDnis, setSelectedDnis] = useState(new Set())
  const [fileName, setFileName] = useState('')
  const [adjudicating, setAdjudicating] = useState(false)
  const [message, setMessage] = useState(null)
  const [duplicate, setDuplicate] = useState(null)
  const [tipoReclutador, setTipoReclutador] = useState('RECUPERADO')
  const [roster, setRoster] = useState([])
  const [loadingRoster, setLoadingRoster] = useState(false)

  const [filtroPeriodo, setFiltroPeriodo] = useState('')
  const [filtroSemana, setFiltroSemana] = useState('')
  const [filtroSegmento, setFiltroSegmento] = useState('')
  const [filtroCampana, setFiltroCampana] = useState('')

  // ── Selectores en cascada para "1. CREAR GRUPO DE CAPA" (origen: capacidad_rys / grupos) ──
  const formPeriodos = useMemo(() => {
    return [...new Set((grupos || []).map(getPeriodoVal).filter((p) => p && p !== 'SIN PERIODO'))].sort().reverse()
  }, [grupos])

  const formSemanas = useMemo(() => {
    if (!form.periodo) return []
    const filtered = (grupos || []).filter((g) => getPeriodoVal(g) === form.periodo)
    return [...new Set(filtered.map(getSemanaVal).filter((s) => s && s !== 'SIN SEMANA'))].sort((a, b) => {
      return (parseInt(String(a).replace(/\D/g, ''), 10) || 0) - (parseInt(String(b).replace(/\D/g, ''), 10) || 0)
    })
  }, [grupos, form.periodo])

  const formSegmentos = useMemo(() => {
    if (!form.periodo || !form.semana_label) return []
    const filtered = (grupos || []).filter((g) => (
      getPeriodoVal(g) === form.periodo
      && matchSemana(getSemanaVal(g), form.semana_label)
    ))
    return [...new Set(filtered.map(getSegmentoVal).filter(Boolean))].sort()
  }, [grupos, form.periodo, form.semana_label])

  const formCampanas = useMemo(() => {
    if (!form.periodo || !form.semana_label || !form.segmento) return []
    const fromGrupos = (grupos || []).filter((g) => (
      getPeriodoVal(g) === form.periodo
      && matchSemana(getSemanaVal(g), form.semana_label)
      && matchSegmento(getSegmentoVal(g), form.segmento)
    )).map(getCampanaVal)

    const fromCatalog = (campanas || [])
      .filter((c) => {
        const seg = String(c.segmento || inferSegmento(c.nombre || c.campana || '')).trim().toUpperCase()
        return matchSegmento(seg, form.segmento)
      })
      .map((c) => String(c.nombre || c.campana || '').trim().toUpperCase())

    return [...new Set([...fromGrupos, ...fromCatalog].filter(Boolean))].sort()
  }, [grupos, campanas, form.periodo, form.semana_label, form.segmento])

  const handleSelectPeriodoForm = (val) => {
    setForm((prev) => ({
      ...prev,
      periodo: val,
      periodo_ingreso_op: val,
      semana_label: '',
      semana_trabajo: '',
      segmento: '',
      campana_nombre: '',
    }))
    setDuplicate(null)
  }

  const handleSelectSemanaForm = (val) => {
    const semanaNum = parseInt(String(val).replace(/\D/g, ''), 10) || null
    setForm((prev) => ({
      ...prev,
      semana_label: val,
      semana_trabajo: semanaNum || '',
      segmento: '',
      campana_nombre: '',
    }))
    setDuplicate(null)
  }

  const handleSelectSegmentoForm = (val) => {
    setForm((prev) => ({
      ...prev,
      segmento: val,
      campana_nombre: '',
    }))
    setDuplicate(null)
  }

  const handleSelectCampanaForm = (campanaName) => {
    const nextCampana = String(campanaName || '').trim().toUpperCase()
    const match = (grupos || []).find((g) => (
      getPeriodoVal(g) === form.periodo
      && matchSemana(getSemanaVal(g), form.semana_label)
      && getSegmentoVal(g) === form.segmento
      && getCampanaVal(g) === nextCampana
    )) || (grupos || []).find((g) => getCampanaVal(g) === nextCampana)

    const rawMod = match?.modalidad ? String(match.modalidad).toUpperCase().trim() : ''

    setForm((prev) => {
      const resolvedMod = rawMod === 'VIRTUAL' ? 'REMOTO' : (rawMod || prev.modalidad || 'PRESENCIAL')
      return {
        ...prev,
        campana_nombre: nextCampana,
        modalidad: resolvedMod,
        fecha_registro: match?.fecha_registro ? String(match.fecha_registro).slice(0, 10) : prev.fecha_registro,
        fecha_inicio_ojt: match?.fecha_inicio_ojt ? String(match.fecha_inicio_ojt).slice(0, 10) : prev.fecha_inicio_ojt,
        fecha_ingreso_op: match?.fecha_ingreso_op ? String(match.fecha_ingreso_op).slice(0, 10) : prev.fecha_ingreso_op,
      }
    })
    setDuplicate(null)
  }

  // ── Todos los grupos disponibles en la plataforma (capacidad_rys, recuperados, traslados) ──
  const capaGrupos = useMemo(() => {
    return (grupos || [])
      .slice()
      .sort((a, b) => {
        const isBolsaA = isAreaBolsaCapa(a.area_traslado) ? 1 : 0
        const isBolsaB = isAreaBolsaCapa(b.area_traslado) ? 1 : 0
        if (isBolsaB !== isBolsaA) return isBolsaB - isBolsaA
        return String(getPeriodoVal(b)).localeCompare(String(getPeriodoVal(a)))
      })
  }, [grupos])

  const selectedGrupo = useMemo(() => {
    return capaGrupos.find((g) => grupoKey(g) === selectedKey) || null
  }, [capaGrupos, selectedKey])

  const periodos = useMemo(
    () => [...new Set(capaGrupos.map(getPeriodoVal).filter((p) => p && p !== 'SIN PERIODO'))].sort().reverse(),
    [capaGrupos]
  )

  const semanas = useMemo(() => {
    if (!filtroPeriodo) return []
    const filtered = capaGrupos.filter((g) => getPeriodoVal(g) === filtroPeriodo)
    return [...new Set(filtered.map(getSemanaVal).filter((s) => s && s !== 'SIN SEMANA'))].sort((a, b) => {
      return (parseInt(String(a).replace(/\D/g, ''), 10) || 0) - (parseInt(String(b).replace(/\D/g, ''), 10) || 0)
    })
  }, [capaGrupos, filtroPeriodo])

  const segmentos = useMemo(() => {
    if (!filtroPeriodo || !filtroSemana) return []
    const filtered = capaGrupos.filter((g) => getPeriodoVal(g) === filtroPeriodo && matchSemana(getSemanaVal(g), filtroSemana))
    return [...new Set(filtered.map(getSegmentoVal).filter(Boolean))].sort()
  }, [capaGrupos, filtroPeriodo, filtroSemana])

  const campanasFiltro = useMemo(() => {
    if (!filtroPeriodo || !filtroSemana) return []
    let filtered = capaGrupos.filter((g) => (
      getPeriodoVal(g) === filtroPeriodo
      && matchSemana(getSemanaVal(g), filtroSemana)
    ))
    if (filtroSegmento) {
      filtered = filtered.filter((g) => matchSegmento(getSegmentoVal(g), filtroSegmento))
    }
    return [...new Set(filtered.map(getCampanaVal).filter(Boolean))].sort()
  }, [capaGrupos, filtroPeriodo, filtroSemana, filtroSegmento])

  const gruposFiltro = useMemo(() => {
    if (!filtroPeriodo || !filtroSemana || !filtroCampana) return []
    const seen = new Set()
    return capaGrupos.filter((g) => {
      if (
        getPeriodoVal(g) !== filtroPeriodo
        || !matchSemana(getSemanaVal(g), filtroSemana)
        || getCampanaVal(g) !== filtroCampana
      ) return false
      if (filtroSegmento && !matchSegmento(getSegmentoVal(g), filtroSegmento)) return false
      const key = grupoKey(g)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [capaGrupos, filtroPeriodo, filtroSemana, filtroSegmento, filtroCampana])

  const applyGrupoFilters = useCallback((g) => {
    if (!g) return
    setFiltroPeriodo(getPeriodoVal(g))
    setFiltroSemana(getSemanaVal(g))
    setFiltroSegmento(getSegmentoVal(g))
    setFiltroCampana(getCampanaVal(g))
    setSelectedKey(grupoKey(g))
    setTipoReclutador(tipoReclutadorFromAreaCapa(g.area_traslado))
  }, [])

  const loadRoster = useCallback(async (g) => {
    if (!g) {
      setRoster([])
      return
    }
    setLoadingRoster(true)
    try {
      const rows = await fetchNominasGrupoCapa({
        codigo: getCodigoVal(g),
        campana: getCampanaVal(g),
      })
      if (rows.length) {
        setRoster(rows)
      } else {
        const local = (postulantes || []).filter((p) => (
          String(p.grupo_codigo || '').trim().toUpperCase() === getCodigoVal(g)
          && String(p.campana || p.campaign || '').trim().toUpperCase() === getCampanaVal(g)
          && p.activo !== false
        ))
        setRoster(local)
      }
    } catch {
      const local = (postulantes || []).filter((p) => (
        String(p.grupo_codigo || '').trim().toUpperCase() === getCodigoVal(g)
        && String(p.campana || p.campaign || '').trim().toUpperCase() === getCampanaVal(g)
        && p.activo !== false
      ))
      setRoster(local)
    } finally {
      setLoadingRoster(false)
    }
  }, [postulantes])

  useEffect(() => {
    loadRoster(selectedGrupo)
  }, [selectedGrupo, loadRoster])

  useEffect(() => {
    if (semanas.length === 1 && !filtroSemana && filtroPeriodo) setFiltroSemana(semanas[0])
  }, [semanas, filtroSemana, filtroPeriodo])

  useEffect(() => {
    if (segmentos.length === 1 && !filtroSegmento && filtroSemana) setFiltroSegmento(segmentos[0])
  }, [segmentos, filtroSegmento, filtroSemana])

  useEffect(() => {
    if (campanasFiltro.length === 1 && !filtroCampana && filtroSemana) setFiltroCampana(campanasFiltro[0])
  }, [campanasFiltro, filtroCampana, filtroSemana])

  useEffect(() => {
    if (gruposFiltro.length === 1 && !selectedKey && filtroCampana) {
      setSelectedKey(grupoKey(gruposFiltro[0]))
      setTipoReclutador(tipoReclutadorFromAreaCapa(gruposFiltro[0].area_traslado))
    }
  }, [gruposFiltro, selectedKey, filtroCampana])

  const setField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    setDuplicate(null)
  }

  const handleSaveGrupo = async (e) => {
    e.preventDefault()
    setMessage(null)
    const codigo = String(form.codigo || '').trim().toUpperCase()
    const campana = String(form.campana_nombre || '').trim().toUpperCase()
    if (!codigo || !campana || !form.area_traslado) {
      setMessage({ tone: 'error', text: 'Código, campaña y área son obligatorios.' })
      return
    }

    setSavingGrupo(true)
    try {
      const found = await findGrupoCapacidad({ codigo, campana })
      if (found.exact) {
        setDuplicate(found.exact)
        applyGrupoFilters(found.exact)
        setMessage({
          tone: 'ok',
          text: `Grupo ${found.exact.codigo} (${found.exact.campana}) listo. Ya puedes cargar o agregar más asesores en el panel de la derecha.`,
        })
        return
      }

      const semanaNum = parseInt(String(form.semana_trabajo || form.semana_label).replace(/\D/g, ''), 10) || null
      const periodo = form.periodo || form.periodo_ingreso_op || null
      const created = await saveGrupoCapacitacion({
        ...form,
        codigo,
        campana_nombre: campana,
        segmento: form.segmento || inferSegmento(campana),
        area_traslado: String(form.area_traslado).trim().toUpperCase(),
        semana_trabajo: semanaNum,
        semana_label: form.semana_label || (semanaNum ? `SEM ${semanaNum}` : ''),
        periodo,
        periodo_ingreso_op: form.periodo_ingreso_op || periodo,
        fecha_ingreso_op: form.fecha_ingreso_op || null,
        rq_solicitado: 0,
        rq_ftes_solicitado: 0,
        creado_por_email: userProfile?.email || null,
        creado_por_nombre: userProfile?.nombre || null,
      })

      // Refrescar catálogo global para reflejarlo en Nóminas, Asignación de Formador, etc.
      await onRefresh?.()

      // Enviar alerta automática a administradores para que puedan validarlo
      try {
        const creatorName = userProfile?.nombre || userProfile?.email || 'Usuario de Capacitación'
        await crearNotificacion({
          tipo: 'apertura_grupo_capa',
          titulo: `Apertura de Grupo: ${codigo}`,
          mensaje: `${creatorName} aperturó el grupo ${codigo} para la campaña ${campana} (${form.area_traslado}). Pendiente de validación en Bolsa de Capa / Capacidad.`,
          datos: {
            codigo,
            campana,
            segmento: form.segmento || inferSegmento(campana),
            area_traslado: form.area_traslado,
            semana: form.semana_label || (semanaNum ? `SEM ${semanaNum}` : ''),
            periodo,
            usuario: creatorName,
            email: userProfile?.email || null,
            target_view: 'bolsa_capa',
          },
          rol_destinatario: 'admin',
        })
      } catch (errNotif) {
        console.warn('Error enviando alerta automática de apertura de grupo:', errNotif)
      }

      applyGrupoFilters({
        ...created,
        campana,
        codigo,
        area_traslado: form.area_traslado,
        segmento: form.segmento || inferSegmento(campana),
        periodo,
        periodo_ingreso_op: form.periodo_ingreso_op || periodo,
        semana_label: form.semana_label || (semanaNum ? `SEM ${semanaNum}` : ''),
        semana_trabajo: semanaNum,
      })
      setForm({ ...EMPTY_FORM, area_traslado: form.area_traslado })
      setMessage({ tone: 'ok', text: `Grupo ${codigo} creado con éxito y alerta enviada a los administradores para su validación.` })
    } catch (err) {
      setMessage({ tone: 'error', text: err?.message || 'No se pudo crear el grupo.' })
    } finally {
      setSavingGrupo(false)
    }
  }

  const useExisting = () => {
    if (!duplicate) return
    applyGrupoFilters(duplicate)
    setDuplicate(null)
    setMessage({ tone: 'ok', text: `Usando ${duplicate.codigo} · ${duplicate.campana}. Solo se agregarán personas nuevas.` })
  }

  // Detección exhaustiva de personas que ya están en el grupo (por DNI, Celular o Nombre completo)
  const existingMatches = useMemo(() => {
    const docs = new Set()
    const phones = new Set()
    const names = new Set()

    roster.forEach(r => {
      const d = cleanDocumento(r.documento)
      if (d && d.length >= 6) docs.add(d)

      const cel = String(r.celular || '').replace(/\D/g, '')
      if (cel && cel.length >= 7) phones.add(cel)

      const full = normHeader([r.apellido_paterno, r.apellido_materno, r.nombres].filter(Boolean).join(' ') || r.nombre_completo || '')
      if (full && full.length > 5) names.add(full)
    })

    return { docs, phones, names }
  }, [roster])

  const isPersonInGroup = useCallback((p) => {
    if (!p) return false
    const d = cleanDocumento(p.documento)
    if (d && existingMatches.docs.has(d)) return true

    const cel = String(p.celular || '').replace(/\D/g, '')
    if (cel && existingMatches.phones.has(cel)) return true

    const full = normHeader([p.apellido_paterno, p.apellido_materno, p.nombres].filter(Boolean).join(' ') || '')
    if (full && existingMatches.names.has(full)) return true

    return false
  }, [existingMatches])

  const handleExcel = async (file) => {
    setMessage(null)
    if (!file) return
    try {
      const rows = await parseCapaExcel(file)
      setPeople(rows)
      setFileName(file.name)

      // Pre-seleccionar automáticamente a los que NO están ya en la nómina
      const toSelect = new Set()
      rows.forEach(r => {
        if (!isPersonInGroup(r)) {
          toSelect.add(r.documento)
        }
      })
      // Si todos ya están o si no se detectaron duplicados, seleccionar todos para darle libertad al usuario
      if (toSelect.size === 0 && rows.length > 0) {
        rows.forEach(r => toSelect.add(r.documento))
      }
      setSelectedDnis(toSelect)

      if (!rows.length) {
        setMessage({ tone: 'warn', text: 'El Excel no trajo DNI válidos. Usa columnas DNI, nombres y apellidos.' })
      }
    } catch (err) {
      setPeople([])
      setSelectedDnis(new Set())
      setMessage({ tone: 'error', text: err?.message || 'Excel inválido.' })
    }
  }

  // Funciones de selección interactiva
  const toggleSelect = (doc) => {
    setSelectedDnis(prev => {
      const next = new Set(prev)
      if (next.has(doc)) next.delete(doc)
      else next.add(doc)
      return next
    })
  }

  const selectAll = () => {
    setSelectedDnis(new Set(people.map(p => p.documento)))
  }

  const deselectAll = () => {
    setSelectedDnis(new Set())
  }

  const selectOnlyNew = () => {
    const toSelect = new Set()
    people.forEach(p => {
      if (!isPersonInGroup(p)) toSelect.add(p.documento)
    })
    setSelectedDnis(toSelect)
  }

  const allSelected = people.length > 0 && selectedDnis.size === people.length
  const someSelected = selectedDnis.size > 0 && selectedDnis.size < people.length

  const handleAdjudicar = async () => {
    if (!selectedGrupo) {
      setMessage({ tone: 'error', text: 'Elige o crea un grupo de capa primero.' })
      return
    }
    const periodoNomina = String(selectedGrupo.periodo || '').trim()
    if (!periodoNomina) {
      setMessage({ tone: 'error', text: 'El grupo no tiene período de inicio en Capacidad. Completa ese dato antes de agregar personas a Nóminas.' })
      return
    }
    const seleccionados = people.filter((p) => selectedDnis.has(p.documento))
    if (!seleccionados.length) {
      setMessage({
        tone: 'warn',
        text: 'Selecciona al menos una persona con el checkbox para agregar al grupo.',
      })
      return
    }
    setAdjudicating(true)
    setMessage(null)
    try {
      const tipo = tipoReclutador
      const semanaNum = parseInt(String(selectedGrupo.semana_trabajo || selectedGrupo.semana_label || '').replace(/\D/g, ''), 10) || null
      const validFields = new Set([...NOMINA_DB_FIELDS, 'activo'])

      // ── Búsqueda de historial previo del postulante en la base de datos ──
      // Permite que TRASLADOS y RECUPERADOS hereden automáticamente correo, fecha de nacimiento,
      // estado civil, distrito, nivel académico, carrera, etc., de sus nóminas anteriores.
      const docsList = seleccionados.map(p => cleanDocumento(p.documento)).filter(Boolean)
      const histMap = new Map()

        // 1. Primero del prop 'postulantes' que ya tenemos en memoria
        ; (postulantes || []).forEach(post => {
          const d = cleanDocumento(post.documento)
          if (d && docsList.includes(d)) {
            const prev = histMap.get(d)
            if (!prev || (post.created_at && (!prev.created_at || post.created_at > prev.created_at))) {
              histMap.set(d, post)
            }
          }
        })

      // 2. Para asegurar completitud al 100%, consultar Supabase por estos DNIs
      try {
        if (supabase && docsList.length > 0) {
          const { data: dbRecords } = await supabase
            .from('nominas')
            .select('*')
            .in('documento', docsList)
            .order('created_at', { ascending: false })

          if (dbRecords && dbRecords.length > 0) {
            dbRecords.forEach(rec => {
              const d = cleanDocumento(rec.documento)
              if (d && !histMap.has(d)) {
                histMap.set(d, rec)
              } else if (d && histMap.has(d)) {
                const existing = histMap.get(d)
                const merged = { ...rec, ...existing }
                Object.keys(rec).forEach(k => {
                  if ((merged[k] === null || merged[k] === undefined || merged[k] === '') && rec[k] !== null && rec[k] !== undefined && rec[k] !== '') {
                    merged[k] = rec[k]
                  }
                })
                histMap.set(d, merged)
              }
            })
          }
        }
      } catch (errDb) {
        console.warn('No se pudo consultar historial adicional de nóminas:', errDb)
      }

      const postulantesPayload = seleccionados.map((p) => {
        const doc = cleanDocumento(p.documento)
        const hist = histMap.get(doc) || {}

        // Parámetros de la persona: preferir lo que viene del Excel p, luego historial hist
        const apellido_paterno = p.apellido_paterno || hist.apellido_paterno || null
        const apellido_materno = p.apellido_materno || hist.apellido_materno || null
        const nombres = p.nombres || hist.nombres || null
        const celular = p.celular || hist.celular || null

        const raw = {
          // Historial demográfico / biográfico heredado
          ...hist,
          // Datos del archivo Excel subido
          ...p,

          // Claves obligatorias y estandarizadas
          documento: doc,
          tipo_documento: p.tipo_documento || hist.tipo_documento || 'DNI ( DOCUMENTO NACIONAL DE IDENTIDAD)',
          apellido_paterno,
          apellido_materno,
          nombres,
          celular,
          celular_referencia: p.celular_referencia || hist.celular_referencia || null,
          correo: p.correo || hist.correo || null,
          genero: p.genero || hist.genero || null,
          fecha_nacimiento: p.fecha_nacimiento || hist.fecha_nacimiento || null,
          edad: p.edad || hist.edad || null,
          estado_civil: p.estado_civil || hist.estado_civil || null,
          n_hijos: (p.n_hijos !== undefined && p.n_hijos !== null && p.n_hijos !== '') ? p.n_hijos : (hist.n_hijos ?? 0),
          nivel_academico: p.nivel_academico || hist.nivel_academico || null,
          carrera: p.carrera || hist.carrera || null,
          nacionalidad: p.nacionalidad || hist.nacionalidad || 'PERUANA',
          lugar_residencia: p.lugar_residencia || hist.lugar_residencia || null,
          distrito_residencia: p.distrito_residencia || hist.distrito_residencia || null,
          direccion_domicilio: p.direccion_domicilio || hist.direccion_domicilio || null,
          exp_call_center: p.exp_call_center || hist.exp_call_center || null,
          exp_tipo_campana: p.exp_tipo_campana || hist.exp_tipo_campana || null,
          exp_tiempo_call: p.exp_tiempo_call || hist.exp_tiempo_call || null,
          exp_otra: p.exp_otra || hist.exp_otra || null,
          exp_tiempo_otra: p.exp_tiempo_otra || hist.exp_tiempo_otra || null,
          exp_tiempo_campana: p.exp_tiempo_campana || hist.exp_tiempo_campana || p.exp_tiempo_call || null,
          lugar_nacimiento: p.lugar_nacimiento || hist.lugar_nacimiento || null,
          celular_emergencia: p.celular_emergencia || hist.celular_emergencia || null,
          contacto_emergencia: p.contacto_emergencia || hist.contacto_emergencia || null,
          parentesco: p.parentesco || hist.parentesco || null,
          entidad: p.entidad || hist.entidad || null,
          doc_cv: p.doc_cv || hist.doc_cv || null,
          doc_dni_adjunto: p.doc_dni_adjunto || hist.doc_dni_adjunto || null,
          doc_certijoven: p.doc_certijoven || hist.doc_certijoven || null,
          doc_recibo_servicios: p.doc_recibo_servicios || hist.doc_recibo_servicios || null,
          doc_ficha_datos: p.doc_ficha_datos || hist.doc_ficha_datos || null,
          doc_autorizacion: p.doc_autorizacion || hist.doc_autorizacion || null,

          // Parámetros operativos y económicos del grupo seleccionado
          sede: p.sede || selectedGrupo.sede || hist.sede || 'JOCKEY',
          campana: getCampanaVal(selectedGrupo),
          segmento: selectedGrupo.segmento || inferSegmento(selectedGrupo.campana),
          grupo_codigo: getCodigoVal(selectedGrupo),
          periodo_reclutado: periodoNomina,
          semana_trabajo: semanaNum,
          modalidad: selectedGrupo.modalidad || hist.modalidad || 'PRESENCIAL',
          condicion: selectedGrupo.condicion || hist.condicion || 'FULL TIME',
          horario_gestion: selectedGrupo.horario_gestion || hist.horario_gestion || null,
          descanso: selectedGrupo.descanso || hist.descanso || null,
          fecha_inicio_capacitacion: selectedGrupo.fecha_inicio_capacitacion || selectedGrupo.fecha_registro || null,
          fecha_fin_capacitacion: selectedGrupo.fecha_fin_capacitacion || null,
          fecha_conexion_ojt: selectedGrupo.fecha_inicio_ojt || selectedGrupo.fecha_conexion_ojt || null,
          fecha_conexion_op: selectedGrupo.fecha_ingreso_op || selectedGrupo.fecha_conexion_op || null,
          pago_capacitacion: selectedGrupo.pago_capacitacion ?? hist.pago_capacitacion ?? null,
          tipo_contratacion: selectedGrupo.tipo_contratacion || hist.tipo_contratacion || 'RXH',
          razon_social: selectedGrupo.razon_social || hist.razon_social || 'GEA',
          remuneracion: selectedGrupo.remuneracion ?? hist.remuneracion ?? null,
          bono_variable: selectedGrupo.bono_variable ?? hist.bono_variable ?? null,
          bono_movilidad: selectedGrupo.bono_movilidad ?? hist.bono_movilidad ?? null,
          bono_bienvenida: selectedGrupo.bono_bienvenida ?? hist.bono_bienvenida ?? null,
          bono_permanencia: selectedGrupo.bono_permanencia ?? hist.bono_permanencia ?? null,
          bono_asistencia_perfecta: selectedGrupo.bono_asistencia_perfecta ?? hist.bono_asistencia_perfecta ?? null,
          cargo_contractual: selectedGrupo.cargo_contractual || hist.cargo_contractual || 'AGENTE TMK INBOUND',

          // Control de proceso de reclutamiento / bolsa de capa
          reclutador: tipo,
          fuente_oferta: selectedGrupo.area_traslado || tipo,
          status_dia_1: tipo === 'CAPACITACION' ? tipoReclutadoFromAreaCapa(selectedGrupo.area_traslado) : tipo,
          estado: 'RECLUTADO',
          observacion_reclutamiento: `BOLSA_CAPA:${tipo}`,
          marca_temporal: new Date().toISOString(),
          activo: true,
        }

        const clean = {}
        Object.entries(raw).forEach(([k, v]) => {
          if (validFields.has(k) && k !== 'id' && k !== 'created_at' && k !== 'updated_at') {
            clean[k] = v
          }
        })
        return clean
      })

      const result = await adjudicarPostulantesPoolBulk({
        targetGrupo: getCodigoVal(selectedGrupo),
        targetCampana: getCampanaVal(selectedGrupo),
        postulantes: postulantesPayload,
      })
      invalidateCache('postulantes')
      invalidateCache('all_consolidado')
      invalidateCache('nominas_dataset')
      window.dispatchEvent(new CustomEvent('gea-data-mutation', {
        detail: { grupo_codigo: getCodigoVal(selectedGrupo), campana: getCampanaVal(selectedGrupo) },
      }))
      const skipped = people.filter(p => isPersonInGroup(p)).length
      setPeople([])
      setSelectedDnis(new Set())
      setFileName('')
      if (fileRef.current) fileRef.current.value = ''
      const inserted = result?.inserted ?? postulantesPayload.length
      setMessage({
        tone: 'ok',
        text: `${inserted} persona(s) agregadas a ${getCodigoVal(selectedGrupo)} (${tipo}).${skipped ? ` ${skipped} ya estaban en el grupo.` : ''} Quedaron consolidadas en nóminas.`,
      })

      // Enviar alerta a administradores sobre nómina cargada
      try {
        const creatorName = userProfile?.nombre || userProfile?.email || 'Capacitación'
        await crearNotificacion({
          tipo: 'carga_nomina_capa',
          titulo: `Nómina registrada en ${getCodigoVal(selectedGrupo)}`,
          mensaje: `Se cargaron ${inserted} asesores en el grupo ${getCodigoVal(selectedGrupo)} (${getCampanaVal(selectedGrupo)} · ${tipo}) por ${creatorName}.`,
          datos: {
            codigo: getCodigoVal(selectedGrupo),
            campana: getCampanaVal(selectedGrupo),
            area_traslado: selectedGrupo.area_traslado || tipo,
            total_nuevos: inserted,
            usuario: creatorName,
            target_view: 'bolsa_capa',
          },
          rol_destinatario: 'admin',
        })
      } catch (errNotif) {
        console.warn('Error enviando alerta de nómina:', errNotif)
      }

      await loadRoster(selectedGrupo)
    } catch (err) {
      setMessage({ tone: 'error', text: err?.message || 'No se pudo adjudicar la nómina.' })
    } finally {
      setAdjudicating(false)
    }
  }

  const inputClass = 'w-full h-9 px-2.5 rounded-lg bg-[var(--bg-base)] border border-[var(--border-normal)] text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]'
  const labelClass = 'text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)] mb-1 block'

  return (
    <PageLayout>
      <PageHeader
        title="Bolsa de Capa"
        subtitle="Crea el GPE o elige uno ya creado para agregar más asesores. La nómina entra al consolidado. No pasa por reclutamiento."
      />

      <div className="p-4 md:px-6 space-y-4 overflow-auto">
        {message && (
          <div className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm ${message.tone === 'ok'
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
            : message.tone === 'warn'
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}>
            {message.tone === 'ok' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertCircle size={16} className="mt-0.5 shrink-0" />}
            <span>{message.text}</span>
            {duplicate && (
              <button type="button" onClick={useExisting} className="ml-auto text-xs font-bold underline shrink-0">
                Usar grupo existente
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Card>
            <div className="p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[var(--text-muted)]">
                <GraduationCap size={14} />
                1. Crear grupo de capa
              </div>
              <form onSubmit={handleSaveGrupo} className="grid grid-cols-2 gap-3">
                {/* 1. Periodo */}
                <div className="col-span-1">
                  <label className={labelClass}>Periodo</label>
                  <select
                    className={inputClass}
                    value={form.periodo}
                    onChange={(e) => handleSelectPeriodoForm(e.target.value)}
                    required
                  >
                    <option value="">Seleccione Periodo</option>
                    {formPeriodos.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>

                {/* 2. Semana */}
                <div className="col-span-1">
                  <label className={labelClass}>Semana</label>
                  <select
                    className={inputClass}
                    value={form.semana_label}
                    disabled={!form.periodo}
                    onChange={(e) => handleSelectSemanaForm(e.target.value)}
                    required
                  >
                    <option value="">{form.periodo ? 'Seleccione Semana' : 'Elija Periodo primero'}</option>
                    {formSemanas.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>

                {/* 3. Segmento */}
                <div className="col-span-1">
                  <label className={labelClass}>Segmento</label>
                  <select
                    className={inputClass}
                    value={form.segmento}
                    disabled={!form.semana_label}
                    onChange={(e) => handleSelectSegmentoForm(e.target.value)}
                    required
                  >
                    <option value="">{form.semana_label ? 'Seleccione Segmento' : 'Elija Semana primero'}</option>
                    {formSegmentos.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>

                {/* 4. Campaña */}
                <div className="col-span-1">
                  <label className={labelClass}>Campaña</label>
                  <select
                    className={inputClass}
                    value={form.campana_nombre}
                    disabled={!form.segmento}
                    onChange={(e) => handleSelectCampanaForm(e.target.value)}
                    required
                  >
                    <option value="">{form.segmento ? 'Seleccione Campaña' : 'Elija Segmento primero'}</option>
                    {formCampanas.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>

                {/* 5. Código GPE */}
                <div className="col-span-1">
                  <label className={labelClass}>Código GPE</label>
                  <input
                    className={inputClass}
                    value={form.codigo}
                    onChange={(e) => setField('codigo', e.target.value)}
                    placeholder="GPE-2026..."
                    required
                  />
                </div>

                {/* 6. Área */}
                <div className="col-span-1">
                  <label className={labelClass}>Área</label>
                  <select className={inputClass} value={form.area_traslado} onChange={(e) => setField('area_traslado', e.target.value)}>
                    {AREAS_BOLSA_CAPA.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>

                {/* 7. Modalidad */}
                <div className="col-span-1">
                  <label className={labelClass}>Modalidad</label>
                  <select
                    className={inputClass}
                    value={form.modalidad === 'VIRTUAL' ? 'REMOTO' : form.modalidad}
                    onChange={(e) => setField('modalidad', e.target.value)}
                  >
                    <option value="PRESENCIAL">PRESENCIAL</option>
                    <option value="REMOTO">REMOTO</option>
                    <option value="HIBRIDO">HIBRIDO</option>
                  </select>
                </div>

                {/* 8. Fecha inicio */}
                <div className="col-span-1">
                  <label className={labelClass}>Fecha inicio</label>
                  <input type="date" className={inputClass} value={form.fecha_registro} onChange={(e) => setField('fecha_registro', e.target.value)} />
                </div>

                {/* 9. Fecha OJT */}
                <div className="col-span-1">
                  <label className={labelClass}>Fecha OJT</label>
                  <input type="date" className={inputClass} value={form.fecha_inicio_ojt} onChange={(e) => setField('fecha_inicio_ojt', e.target.value)} />
                </div>

                {/* 10. Fecha ingreso OP */}
                <div className="col-span-1">
                  <label className={labelClass}>Fecha ingreso OP</label>
                  <input type="date" className={inputClass} value={form.fecha_ingreso_op} onChange={(e) => setField('fecha_ingreso_op', e.target.value)} />
                </div>

                <div className="col-span-2">
                  <button
                    type="submit"
                    disabled={savingGrupo}
                    className="h-9 px-4 rounded-lg bg-[var(--accent)] text-[var(--text-on-accent)] text-xs font-bold disabled:opacity-60 cursor-pointer hover:brightness-110 transition-all flex items-center justify-center gap-1.5"
                  >
                    {savingGrupo ? 'Creando grupo…' : 'Crear grupo'}
                  </button>
                </div>
              </form>
            </div>
          </Card>

          <Card>
            <div className="p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[var(--text-muted)]">
                <FileSpreadsheet size={14} />
                2. Agregar asesores al grupo
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
                <div className="col-span-1">
                  <label className={labelClass}>Periodo</label>
                  <select
                    className={inputClass}
                    value={filtroPeriodo}
                    onChange={(e) => {
                      setFiltroPeriodo(e.target.value)
                      setFiltroSemana('')
                      setFiltroSegmento('')
                      setFiltroCampana('')
                      setSelectedKey('')
                    }}
                  >
                    <option value="">Seleccione Periodo</option>
                    {periodos.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Semana</label>
                  <select
                    className={inputClass}
                    value={filtroSemana}
                    disabled={!filtroPeriodo}
                    onChange={(e) => {
                      setFiltroSemana(e.target.value)
                      setFiltroSegmento('')
                      setFiltroCampana('')
                      setSelectedKey('')
                    }}
                  >
                    <option value="">{filtroPeriodo ? 'Seleccione Semana' : 'Seleccione Periodo primero'}</option>
                    {semanas.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Segmento</label>
                  <select
                    className={inputClass}
                    value={filtroSegmento}
                    disabled={!filtroSemana}
                    onChange={(e) => {
                      setFiltroSegmento(e.target.value)
                      setFiltroCampana('')
                      setSelectedKey('')
                    }}
                  >
                    <option value="">{filtroSemana ? 'Seleccione Segmento' : 'Seleccione Semana primero'}</option>
                    {segmentos.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Campaña</label>
                  <select
                    className={inputClass}
                    value={filtroCampana}
                    disabled={!filtroSemana}
                    onChange={(e) => {
                      const nextCamp = e.target.value
                      setFiltroCampana(nextCamp)
                      setSelectedKey('')
                      if (!filtroSegmento && nextCamp) {
                        const hit = capaGrupos.find((g) => (
                          getPeriodoVal(g) === filtroPeriodo
                          && matchSemana(getSemanaVal(g), filtroSemana)
                          && getCampanaVal(g) === nextCamp
                        ))
                        if (hit) setFiltroSegmento(getSegmentoVal(hit))
                      }
                    }}
                  >
                    <option value="">
                      {!filtroSemana
                        ? 'Seleccione Semana primero'
                        : campanasFiltro.length === 0
                          ? 'Sin campañas en esta semana'
                          : `Seleccione Campaña (${campanasFiltro.length})`}
                    </option>
                    {campanasFiltro.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Grupo (GPE)</label>
                  <select
                    className={inputClass}
                    value={selectedKey}
                    disabled={!filtroCampana}
                    onChange={(e) => {
                      const key = e.target.value
                      setSelectedKey(key)
                      const hit = capaGrupos.find((g) => grupoKey(g) === key)
                      if (hit) {
                        setTipoReclutador(tipoReclutadorFromAreaCapa(hit.area_traslado))
                      }
                    }}
                  >
                    <option value="">
                      {!filtroCampana
                        ? 'Seleccione Campaña primero'
                        : gruposFiltro.length === 0
                          ? 'Sin grupos en este filtro'
                          : `Seleccione Grupo (${gruposFiltro.length})`}
                    </option>
                    {gruposFiltro.map((g) => (
                      <option key={grupoKey(g)} value={grupoKey(g)}>
                        {getCodigoVal(g)}{g.area_traslado && g.area_traslado !== 'RECLUTAMIENTO' ? ` · [${g.area_traslado}]` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedGrupo && (
                <p className="text-xs text-[var(--text-muted)]">
                  {loadingRoster ? 'Cargando nómina…' : `Este grupo ya tiene ${roster.length} persona(s) en el consolidado. El Excel solo agrega DNI nuevos.`}
                </p>
              )}

              <div>
                <label className={labelClass}>Reclutador</label>
                <select
                  className={inputClass}
                  value={tipoReclutador}
                  onChange={(e) => setTipoReclutador(e.target.value)}
                >
                  {TIPOS_RECLUTADOR_CAPA.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <p className="text-[10px] text-[var(--text-muted)] mt-1">Así queda en nómina y consolidado para este lote.</p>
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) handleExcel(f)
                    e.target.value = ''
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="h-9 px-3 rounded-lg border border-[var(--border-normal)] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Upload size={14} /> Subir Excel
                </button>
                <span className="text-xs text-[var(--text-muted)] truncate">{fileName || 'DNI, nombres, apellidos, celular'}</span>
              </div>
              <div className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                <Users size={13} />
                <span className="font-semibold text-[var(--text-primary)]">{selectedDnis.size} seleccionados</span>
                {people.length > 0 && (
                  <span>
                    de {people.length} en el archivo ({people.filter(p => !isPersonInGroup(p)).length} nuevos
                    {people.some(p => isPersonInGroup(p)) ? `, ${people.filter(p => isPersonInGroup(p)).length} ya en nómina` : ''})
                  </span>
                )}
                {people.length ? ` · tipo ${tipoReclutador}` : ''}
              </div>
              <button
                type="button"
                disabled={adjudicating || !selectedGrupo || selectedDnis.size === 0}
                onClick={handleAdjudicar}
                className="h-9 px-4 rounded-lg bg-[var(--accent)] text-[var(--text-on-accent)] text-xs font-bold disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer shadow-sm hover:opacity-95"
              >
                {adjudicating && <Loader2 size={14} className="animate-spin" />}
                Agregar {selectedDnis.size > 0 ? selectedDnis.size : ''} al grupo y consolidar
              </button>
            </div>
          </Card>
        </div>

        {people.length > 0 && (
          <Card>
            <div className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                    Vista previa Excel ({people.length} postulantes)
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    <strong className="text-[var(--accent)] font-bold">{selectedDnis.size}</strong> de {people.length} seleccionados para agregar
                  </p>
                </div>

                {/* Acciones de selección masiva */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={selectAll}
                    className="px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--accent)] hover:text-white transition-all text-[11px] font-semibold cursor-pointer"
                  >
                    Seleccionar todos
                  </button>
                  <button
                    type="button"
                    onClick={selectOnlyNew}
                    className="px-2.5 py-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/20 transition-all text-[11px] font-semibold cursor-pointer"
                  >
                    Solo nuevos ({people.filter(p => !isPersonInGroup(p)).length})
                  </button>
                  <button
                    type="button"
                    onClick={deselectAll}
                    className="px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-all text-[11px] font-semibold cursor-pointer"
                  >
                    Deseleccionar
                  </button>
                </div>
              </div>

              <div className="overflow-auto max-h-72 border border-[var(--border-subtle)] rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] uppercase text-[var(--text-muted)] bg-[var(--bg-elevated)] sticky top-0 z-10 border-b border-[var(--border-subtle)]">
                    <tr>
                      <th className="py-2 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          ref={el => { if (el) el.indeterminate = someSelected }}
                          onChange={() => (allSelected ? deselectAll() : selectAll())}
                          className="w-4 h-4 rounded accent-[var(--accent)] cursor-pointer"
                          title="Seleccionar / Deseleccionar todos"
                        />
                      </th>
                      <th className="py-2 pr-2">DNI</th>
                      <th className="py-2 pr-2">Apellidos</th>
                      <th className="py-2 pr-2">Nombres</th>
                      <th className="py-2 pr-2">Celular</th>
                      <th className="py-2 pr-3">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] font-mono">
                    {people.map((p) => {
                      const inGroup = isPersonInGroup(p)
                      const isSelected = selectedDnis.has(p.documento)
                      return (
                        <tr
                          key={p.documento}
                          onClick={() => toggleSelect(p.documento)}
                          className={`cursor-pointer transition-colors ${isSelected
                            ? 'bg-[var(--accent)]/10 text-[var(--text-primary)] font-medium'
                            : inGroup
                              ? 'opacity-60 bg-transparent text-[var(--text-muted)]'
                              : 'hover:bg-[var(--bg-elevated)]/50'
                            }`}
                        >
                          <td className="py-2 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelect(p.documento)}
                              className="w-4 h-4 rounded accent-[var(--accent)] cursor-pointer"
                            />
                          </td>
                          <td className="py-2 pr-2 font-bold">{p.documento}</td>
                          <td className="py-2 pr-2 font-sans">{p.apellido_paterno} {p.apellido_materno}</td>
                          <td className="py-2 pr-2 font-sans">{p.nombres}</td>
                          <td className="py-2 pr-2">{p.celular || '—'}</td>
                          <td className="py-2 pr-3 font-sans">
                            {inGroup ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                                Ya en nómina
                              </span>
                            ) : isSelected ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                                Listo para agregar
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-500/10 text-slate-400">
                                No seleccionado
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </Card>
        )}

        {selectedGrupo && roster.length > 0 && (
          <Card>
            <div className="p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)] mb-2">
                Nómina consolidada · {getCodigoVal(selectedGrupo)} · {roster.length} personas
              </p>
              <div className="overflow-auto max-h-72">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] uppercase text-[var(--text-muted)]">
                    <tr>
                      <th className="py-1.5 pr-2">DNI</th>
                      <th className="py-1.5 pr-2">Nombre</th>
                      <th className="py-1.5 pr-2">Celular</th>
                      <th className="py-1.5">Reclutador</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {roster.slice(0, 120).map((p) => (
                      <tr key={`${p.documento}-${p.created_at || ''}`}>
                        <td className="py-1.5 pr-2 font-mono">{p.documento}</td>
                        <td className="py-1.5 pr-2">{[p.apellido_paterno, p.apellido_materno, p.nombres].filter(Boolean).join(' ')}</td>
                        <td className="py-1.5 pr-2 font-mono">{p.celular || '—'}</td>
                        <td className="py-1.5">{p.reclutador || p.status_dia_1 || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Card>
        )}

        <p className="text-[11px] text-[var(--text-muted)]">
          Sesión: {userProfile?.nombre || userProfile?.nombre_completo || 'capa'}. Quienes ya están en el GPE no se vuelven a insertar.
        </p>
      </div>
    </PageLayout>
  )
}
