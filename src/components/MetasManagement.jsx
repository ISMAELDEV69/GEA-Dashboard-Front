import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  Target, Users, Check, X,
  Loader2, AlertCircle, Edit, Save, Search, RotateCcw, FileUp
} from 'lucide-react'
import { fetchGruposConMetas, fetchReclutadoresFull, saveGrupoMetas, updateGrupoCapacidadField } from '../lib/dataService'
import { resolvePeriodoIngreso, normalize2026Period } from '../lib/dashboardAnalytics'
import { esAreaEquipoRyS, metasRecruiterKey, tipoParticipacionRyS } from '../lib/metasNomina'
import MetasCumplimientoDia1, { ParticipacionRyS } from './MetasCumplimientoDia1'
import MetasImportacionRyS from './MetasImportacionRyS'
import PageLayout from './ui/PageLayout'
import PageHeader from './ui/PageHeader'
import Card from './ui/Card'

const getGroupKey = grupo => JSON.stringify([
  grupo.grupo_codigo, grupo.campana_nombre || grupo.campana, grupo.periodo,
  grupo.semana_label || grupo.semana
])

// Normalizador oficial de segmento idéntico a ResumenCapacitacion y Capacidad R&S
const normalizeSegmento = (rawSeg, campana) => {
  let s = String(rawSeg || '').trim().toUpperCase()
  const c = String(campana || '').toUpperCase()

  if (c.includes('TUVES') || c.includes('CHILE') || s === 'CLARO CHILE' || s.includes('CHILE')) {
    return 'CLARO CHILE'
  }
  if (c.includes('LIPIGAS') || c.includes('LIMAGAS') || s === 'LIPIGAS' || s.includes('LIPIGAS')) {
    return 'LIPIGAS'
  }
  if (c.includes('CLARO POSTPAGO')) {
    return 'CLARO PERU'
  }
  if (c.includes('RETENCIONES FIJA') || c.includes('RETENCION FIJA') || c.includes('FIJA INBOUND')) {
    return 'CLARO PERU'
  }
  if (
    s === 'CLARO PERU RETENCIONES' ||
    s.includes('RETENCION') || 
    c.includes('RETENCION') || 
    c.includes('CONTACTADOS') || 
    c.includes('CONTENCI') || 
    c.includes('DESCUENTO') || 
    c.includes('BABYSTING') || 
    c.includes('CONSULTA PREVIA') || 
    c.includes('MI CLARO') || 
    c.includes('ENCUESTAS IZO') ||
    c.includes('CANAL DIGITAL') ||
    c.includes('WSP INBOUND')
  ) {
    return 'CLARO PERU RETENCIONES'
  }
  if (
    s === 'CLARO PERU OUT' ||
    s.includes('OUT') || 
    c.includes('OUT') || 
    c.includes('PREVENTIVA') || 
    c.includes('PORTA OUT') || 
    c.includes('RENO') || 
    c.includes('VENTAS') || 
    c.includes('CROSS') || 
    c.includes('MIGRACIONES') ||
    c.includes('UPGRADE') ||
    c.includes('VENTA')
  ) {
    return 'CLARO PERU OUT'
  }
  return 'CLARO PERU'
}

// Extracción canónica del periodo de inicio (Capacitación / Registro)
const getCapacidadPeriodo = (g) => {
  if (!g) return ''
  // 1. Priorizar periodo de inicio oficial de capacidad_rys o metas_equipos
  const pRaw = normalize2026Period(g.periodo || g.periodo_rys)
  if (pRaw) return pRaw
  if (g.periodo) {
    const clean = String(g.periodo).replace(/\D/g, '').slice(0, 6)
    if (clean && clean.length === 6) return clean
  }
  // 2. Extraer a partir de la fecha de inicio / fecha_registro
  const fIni = g.fecha_inicio || g.fecha_registro || g.fecha
  if (fIni) {
    const dStr = String(fIni).trim()
    const dmy = dStr.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/)
    if (dmy) {
      const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]
      const m = dmy[2].padStart(2, '0')
      return `${y}${m}`
    }
    const ymd = dStr.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/)
    if (ymd) {
      return `${ymd[1]}${ymd[2].padStart(2, '0')}`
    }
  }
  return ''
}

const isGrupoPeriodoMatch = (g, targetPeriodo) => {
  if (!targetPeriodo || targetPeriodo === 'Todos') return true
  const cleanTarget = String(targetPeriodo).trim()
  const pCap = getCapacidadPeriodo(g)
  if (pCap === cleanTarget) return true
  const pRaw = normalize2026Period(g.periodo || g.periodo_rys)
  if (pRaw === cleanTarget) return true
  if (String(g.periodo).trim() === cleanTarget) return true
  return false
}

const getSemanaStr = (g) => {
  if (!g) return ''
  const val = g.semana_label || g.semana || (g.semana_trabajo ? `SEM ${g.semana_trabajo}` : '')
  if (!val) return ''
  const clean = String(val).trim().toUpperCase()
  const num = parseInt(clean.replace(/\D/g, ''), 10)
  return (!isNaN(num) && num > 0) ? `SEM ${num}` : clean
}

const matchSemana = (valA, valB) => {
  const strB = String(valB || '').trim().toUpperCase()
  if (strB === 'TODOS' || strB === 'TODAS' || !strB) return true
  if (!valA) return false
  const numA = parseInt(String(valA).replace(/\D/g, ''), 10)
  const numB = parseInt(String(valB).replace(/\D/g, ''), 10)
  if (!isNaN(numA) && !isNaN(numB)) return numA === numB
  return String(valA).trim().toUpperCase() === String(valB).trim().toUpperCase()
}

const isGrupoSegmentoMatch = (g, targetSegmento) => {
  if (!targetSegmento || targetSegmento === 'Todos') return true
  const normG = normalizeSegmento(g.segmento, g.campana || g.campana_nombre)
  return normG === String(targetSegmento).trim().toUpperCase()
}

export default function MetasManagement({ currentRole }) {
  const [vista, setVista] = useState('asignacion')
  const canAssign = ['admin', 'jefe_rys', 'coordinador_rys'].includes(currentRole)
  const canImport = ['admin', 'jefe_rys'].includes(currentRole)
  const [grupos, setGrupos] = useState([])
  const [reclutadores, setReclutadores] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  
  // Filtros
  const [filterPeriodo, setFilterPeriodo] = useState('Todos')
  const [filterSemana, setFilterSemana] = useState('Todos')
  const [filterSegmento, setFilterSegmento] = useState('Todos')
  const [filterCampana, setFilterCampana] = useState('Todos')
  const [filterGrupo, setFilterGrupo] = useState('')

  // Modal State
  const [assignmentOpen, setAssignmentOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [assignmentCampaign, setAssignmentCampaign] = useState('')
  const [editingGrupoKey, setEditingGrupoKey] = useState(null)
  const editingGrupo = editingGrupoKey === null ? null : grupos.find(grupo => getGroupKey(grupo) === editingGrupoKey)
  const editable = canAssign && editingGrupo?.meta_dia_1_origen === 'capacidad'
  const [selectedRecs, setSelectedRecs] = useState([]) // Array of { reclutador_id, nombre_completo, meta_rq_individual, meta_dia_1_individual }
  const [originalTeam, setOriginalTeam] = useState([])
  const [draftVersion, setDraftVersion] = useState(null)
  const resultadosEquipo = [...(editingGrupo?.reclutadores_metas || []), ...(editingGrupo?.apoyos_nomina || [])]
  const resultadosPorReclutador = new Map(resultadosEquipo.map(rec => [metasRecruiterKey(rec), rec]))
  const reclutadoresSeleccionados = new Set(selectedRecs.map(metasRecruiterKey))
  const apoyosEnDetalle = resultadosEquipo.filter(rec =>
    rec.conteo_individual > 0 && !reclutadoresSeleccionados.has(metasRecruiterKey(rec)))
  const [recruiterSearch, setRecruiterSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveSuccess, setSaveSuccess] = useState(null)
  const [saveError, setSaveError] = useState(null)
  const loadRequest = useRef(0)
  const rosterLoaded = useRef(false)

  const loadData = useCallback(async (isInit = false, reloadTeam = !rosterLoaded.current) => {
    const request = ++loadRequest.current
    if (!isInit) {
      setLoading(true)
      setError(null)
    }
    try {
      // Forzar lectura fresca de grupos con metas
      const [gData, rData] = await Promise.all([
        fetchGruposConMetas(true),
        reloadTeam ? fetchReclutadoresFull() : null
      ])
      if (request !== loadRequest.current) return
      const recluGrupos = (gData || []).filter(g => esAreaEquipoRyS(g.area_traslado))
      setGrupos(recluGrupos)
      if (rData) {
        setReclutadores(rData.filter(r => r.activo))
        rosterLoaded.current = true
      }

      if (isInit && recluGrupos && recluGrupos.length > 0) {
        // Encontrar los periodos disponibles
        const allPers = new Set()
        recluGrupos.forEach(g => {
          const p = getCapacidadPeriodo(g)
          if (p) allPers.add(p)
          const pRaw = normalize2026Period(g.periodo)
          if (pRaw) allPers.add(pRaw)
        })
        const sortedPers = Array.from(allPers).filter(p => /^\d{6}$/.test(p)).sort((a, b) => b.localeCompare(a))
        
        // Priorizar el periodo 2026 más reciente (ej. 202604 o 202603) o el primero disponible
        const active2026 = sortedPers.find(p => p.startsWith('2026')) || sortedPers[0]
        if (active2026) {
          setFilterPeriodo(active2026)
        } else {
          setFilterPeriodo('Todos')
        }
        setFilterSemana('Todos')
        setFilterSegmento('Todos')
        setFilterCampana('Todos')
      }
    } catch (err) {
      if (request !== loadRequest.current) return
      console.error('Error al cargar metas:', err)
      setError(`Error al cargar metas de grupos y reclutadores: ${err.message || err}`)
    } finally {
      if (request === loadRequest.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData(true)
    const handleRefresh = () => loadData(false)
    // Los cambios de otra sesión se recogen con el módulo visible para evitar
    // recargar toda la nómina por cada marca de otro usuario.
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (document.querySelector('[data-keep-alive="metas"][aria-hidden="true"]')) return
      handleRefresh()
    }, 300_000 + Math.round(Math.random() * 30_000))
    window.addEventListener('gea-global-refresh', handleRefresh)
    window.addEventListener('gea-data-mutation', handleRefresh)
    return () => {
      loadRequest.current++
      window.clearInterval(refreshTimer)
      window.removeEventListener('gea-global-refresh', handleRefresh)
      window.removeEventListener('gea-data-mutation', handleRefresh)
    }
  }, [loadData])

  useEffect(() => {
    const prev = document.body.style.overflow
    if (assignmentOpen || importOpen) document.body.style.overflow = 'hidden'
    else document.body.style.overflow = prev
    return () => { document.body.style.overflow = prev }
  }, [assignmentOpen, importOpen])

  // ── Opciones de Filtro en Cascada (Alimentadas de Capacidad R&S) ──
  // Períodos: Lista TODOS los periodos existentes en Capacidad R&S (sin ser bloqueado por la semana)
  const periodosOptions = useMemo(() => {
    const set = new Set()
    grupos.forEach(g => {
      const p = getCapacidadPeriodo(g)
      if (p) set.add(p)
      const pRaw = normalize2026Period(g.periodo)
      if (pRaw) set.add(pRaw)
      if (g.periodo && String(g.periodo).trim()) set.add(String(g.periodo).trim())
    })
    const list = Array.from(set).filter(p => /^\d{6}$/.test(p) || p.length > 0).sort((a, b) => b.localeCompare(a))
    return ['Todos', ...list]
  }, [grupos])
  
  // Semanas: Muestra las semanas disponibles dentro del período seleccionado
  const semanasOptions = useMemo(() => {
    const subset = grupos.filter(g => isGrupoPeriodoMatch(g, filterPeriodo))
    const list = subset.map(g => getSemanaStr(g)).filter(Boolean)
    const unique = [...new Set(list)].sort((a, b) => {
      const numA = parseInt(a.replace(/\D/g, ''), 10) || 0
      const numB = parseInt(b.replace(/\D/g, ''), 10) || 0
      return numB - numA
    })
    return ['Todos', ...unique]
  }, [grupos, filterPeriodo])
  
  // Segmentos: Muestra los segmentos normalizados disponibles en el período y semana
  const segmentosOptions = useMemo(() => {
    const subset = grupos.filter(g => 
      isGrupoPeriodoMatch(g, filterPeriodo) &&
      matchSemana(getSemanaStr(g), filterSemana)
    )
    const list = subset.map(g => normalizeSegmento(g.segmento, g.campana || g.campana_nombre)).filter(Boolean)
    return ['Todos', ...new Set(list)].sort()
  }, [grupos, filterPeriodo, filterSemana])

  // Campañas: Muestra las campañas disponibles según período, semana y segmento
  const campanasOptions = useMemo(() => {
    const subset = grupos.filter(g => 
      isGrupoPeriodoMatch(g, filterPeriodo) &&
      matchSemana(getSemanaStr(g), filterSemana) &&
      isGrupoSegmentoMatch(g, filterSegmento)
    )
    const list = subset.map(g => g.campana_nombre || g.campana).filter(Boolean)
    return ['Todos', ...new Set(list)].sort()
  }, [grupos, filterPeriodo, filterSemana, filterSegmento])

  // Manejadores en cascada explícitos
  const handlePeriodoChange = (val) => {
    setFilterPeriodo(val)
    setFilterSemana('Todos')
    setFilterSegmento('Todos')
    setFilterCampana('Todos')
  }

  const handleSemanaChange = (val) => {
    setFilterSemana(val)
    setFilterSegmento('Todos')
    setFilterCampana('Todos')
  }

  const handleSegmentoChange = (val) => {
    setFilterSegmento(val)
    setFilterCampana('Todos')
  }

  const handleCampanaChange = (val) => {
    setFilterCampana(val)
  }

  // Aplicar filtros
  const filteredGrupos = useMemo(() => {
    return grupos.filter(g => {
      if (!isGrupoPeriodoMatch(g, filterPeriodo)) return false
      if (!matchSemana(getSemanaStr(g), filterSemana)) return false
      if (!isGrupoSegmentoMatch(g, filterSegmento)) return false
      if (filterCampana !== 'Todos' && String(g.campana_nombre || g.campana).trim() !== String(filterCampana).trim()) return false
      if (filterGrupo) {
        const q = filterGrupo.trim().toLowerCase()
        const searchString = `${g.grupo_codigo || ''} ${g.codigo || ''} ${g.campana_nombre || ''} ${g.campana || ''}`.toLowerCase()
        if (!searchString.includes(q)) return false
      }
      return true
    })
  }, [grupos, filterPeriodo, filterSemana, filterSegmento, filterCampana, filterGrupo])

  const officialGroups = grupos.filter(g =>
    g.meta_dia_1_origen === 'capacidad' && isGrupoPeriodoMatch(g, filterPeriodo)
  )
  const assignmentCampaigns = [...new Set(officialGroups.map(g => g.campana_nombre))].sort()
  const assignmentGroups = officialGroups.filter(g => g.campana_nombre === assignmentCampaign)
  const selectAssignmentGroup = (group) => {
    const team = (group?.reclutadores_metas || []).map(rec => ({ ...rec, tipo_asignacion: rec.tipo_asignacion || 'titular' }))
    setEditingGrupoKey(group ? getGroupKey(group) : null)
    setSelectedRecs(team)
    setOriginalTeam(team)
    setDraftVersion(group?.equipo_version || null)
    setRecruiterSearch('')
    setSaveSuccess(null)
    setSaveError(null)
  }
  const handleEditClick = (group) => {
    setAssignmentCampaign(group.campana_nombre)
    selectAssignmentGroup(group)
    setAssignmentOpen(true)
  }
  const openAssignment = () => {
    setAssignmentCampaign(assignmentCampaigns.includes(filterCampana) ? filterCampana : '')
    selectAssignmentGroup(null)
    setAssignmentOpen(true)
  }

  const handleToggleRecruiter = (rec) => {
    setSaveSuccess(null)
    const key = metasRecruiterKey(rec)
    if (reclutadoresSeleccionados.has(key)) {
      setSelectedRecs(prev => prev.filter(r => metasRecruiterKey(r) !== key))
    } else {
      setSelectedRecs(prev => [...prev, {
        reclutador_id: rec.id,
        nombre_completo: rec.nombre_completo,
        documento: rec.documento || null,
        alias: rec.alias || null,
        tipo_asignacion: 'titular',
        meta_rq_individual: 0,
        meta_dia_1_individual: 0
      }])
    }
  }

  const handleMetaChange = (key, field, value) => {
    setSaveSuccess(null)
    const val = field === 'tipo_asignacion' ? value : Math.max(0, parseInt(value, 10) || 0)
    setSelectedRecs(prev => prev.map(r => {
      if (metasRecruiterKey(r) === key) {
        return { ...r, [field]: val }
      }
      return r
    }))
  }

  const handleSave = async () => {
    if (!editable || saving) return
    if (selectedRecs.some(rec => !rec.reclutador_id)) {
      setSaveError('Vuelve a seleccionar en el directorio los reclutadores de la asignación anterior que no tienen un ID confirmado.')
      return
    }
    setSaving(true)
    setSaveSuccess(null)
    setSaveError(null)
    try {
      const assignments = selectedRecs.map(rec => {
        const actual = resultadosPorReclutador.get(metasRecruiterKey(rec))
        return {
          ...rec,
          conteo_individual: actual?.conteo_individual ?? 0,
          conectados_dia_1_individual: actual?.conectados_dia_1_individual ?? 0,
        }
      })
      const version = await saveGrupoMetas(editingGrupo.grupo_codigo, assignments, {
        version: draftVersion,
        periodo: editingGrupo.periodo,
        semana: editingGrupo.semana_label || editingGrupo.semana,
        campana: editingGrupo.campana_nombre || editingGrupo.campana,
        lista_actual: editingGrupo.lista_actual,
        conectados_dia_0: editingGrupo.conectados_dia_0,
        conectados_dia_1_grupal: editingGrupo.conectados_dia_1_grupal,
      })
      setDraftVersion(version)
      setOriginalTeam(selectedRecs)
      setSaveSuccess('Equipo y metas guardados')
    } catch (err) {
      console.error(err)
      setSaveError(err.message || 'No se pudo guardar el equipo.')
    } finally {
      setSaving(false)
    }
  }

  const originalByKey = new Map(originalTeam.map(rec => [metasRecruiterKey(rec), rec]))
  const added = selectedRecs.filter(rec => !originalByKey.has(metasRecruiterKey(rec)))
  const removed = originalTeam.filter(rec => !reclutadoresSeleccionados.has(metasRecruiterKey(rec)))
  const modified = selectedRecs.filter(rec => {
    const original = originalByKey.get(metasRecruiterKey(rec))
    return original && (rec.tipo_asignacion !== original.tipo_asignacion ||
      rec.meta_rq_individual !== original.meta_rq_individual || rec.meta_dia_1_individual !== original.meta_dia_1_individual)
  })
  const hasTeamChanges = added.length + removed.length + modified.length > 0

  // Cálculos para el modal
  const sumIndividualRQ = selectedRecs.reduce((acc, r) => acc + (r.meta_rq_individual || 0), 0)
  const sumIndividualDia1 = selectedRecs.reduce((acc, r) => acc + (Number(r.meta_dia_1_individual) || 0), 0)
  const metaDia1Grupal = editingGrupo?.meta_dia_1_grupal
  const saldoDia1 = metaDia1Grupal == null ? null : metaDia1Grupal - sumIndividualDia1
  let saldoDia1Label = 'Sin meta definida en Capacidad'
  if (saldoDia1 > 0) saldoDia1Label = `${saldoDia1} por repartir`
  if (saldoDia1 < 0) saldoDia1Label = `${Math.abs(saldoDia1)} por encima de la meta`
  if (saldoDia1 === 0) saldoDia1Label = 'Meta repartida'

  // Filtrado de reclutadores en modal
  const filteredReclutadores = reclutadores.filter(r => 
    r.nombre_completo.toLowerCase().includes(recruiterSearch.toLowerCase())
  )

  if (loading && grupos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-4">
        <Loader2 size={32} className="text-indigo-400 animate-spin" />
        <p className="text-sm text-slate-400">Cargando objetivos por grupo...</p>
      </div>
    )
  }

  return (
    <PageLayout className="space-y-6">
      {/* Title block */}
      <PageHeader
        title="Metas y Equipos de Campaña"
        subtitle="Asigna objetivos individuales de RQ y Día 1 a los grupos de Reclutamiento y Recuperado."
        icon={Target}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              Reclutamiento y Recuperado
            </span>
            {canAssign && (
              <button type="button" onClick={openAssignment} className="btn-primary inline-flex items-center gap-2">
                <Users size={16} /> Asignar equipo
              </button>
            )}
            {canImport && (
              <button type="button" onClick={() => setImportOpen(true)} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-normal)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-bold hover:bg-[var(--bg-muted)] disabled:opacity-50">
                <FileUp size={14} /> Importar Excel
              </button>
            )}
            <button
              type="button"
              onClick={() => loadData(false, true)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[var(--border-normal)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[var(--text-primary)] font-bold text-xs transition-all active:scale-95 cursor-pointer shadow-xs"
              title="Recargar grupos frescos de Capacidad R&S"
            >
              <RotateCcw size={14} className={loading ? 'animate-spin' : ''} />
              <span>Actualizar</span>
            </button>
          </div>
        }
      />

      {error && (
        <div className="flex items-center gap-2.5 p-4 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-rose-400 text-sm">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Filtros */}
      <Card>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="flex flex-col">
            <label className="text-[10px] uppercase font-bold text-[var(--text-secondary)] mb-1">Período</label>
            <select value={filterPeriodo} onChange={e => handlePeriodoChange(e.target.value)} className="form-input bg-[var(--input-bg)] border-[var(--input-border)] text-[var(--text-primary)] rounded-xl px-3 py-2 text-sm">
              {periodosOptions.map(o => <option key={o} value={o}>{o === 'Todos' ? 'Todos los Períodos' : o}</option>)}
            </select>
          </div>
          <div className="flex flex-col">
            <label className="text-[10px] uppercase font-bold text-[var(--text-secondary)] mb-1">Semana</label>
            <select value={filterSemana} onChange={e => handleSemanaChange(e.target.value)} className="form-input bg-[var(--input-bg)] border-[var(--input-border)] text-[var(--text-primary)] rounded-xl px-3 py-2 text-sm">
              {semanasOptions.map(o => <option key={o} value={o}>{o === 'Todos' ? 'Todas las Semanas' : o}</option>)}
            </select>
          </div>
          <div className="flex flex-col">
            <label className="text-[10px] uppercase font-bold text-[var(--text-secondary)] mb-1">Segmento</label>
            <select value={filterSegmento} onChange={e => handleSegmentoChange(e.target.value)} className="form-input bg-[var(--input-bg)] border-[var(--input-border)] text-[var(--text-primary)] rounded-xl px-3 py-2 text-sm">
              {segmentosOptions.map(o => <option key={o} value={o}>{o === 'Todos' ? 'Todos los Segmentos' : o}</option>)}
            </select>
          </div>
          <div className="flex flex-col">
            <label className="text-[10px] uppercase font-bold text-[var(--text-secondary)] mb-1">Campaña</label>
            <select value={filterCampana} onChange={e => handleCampanaChange(e.target.value)} className="form-input bg-[var(--input-bg)] border-[var(--input-border)] text-[var(--text-primary)] rounded-xl px-3 py-2 text-sm">
              {campanasOptions.map(o => <option key={o} value={o}>{o === 'Todos' ? 'Todas las Campañas' : o}</option>)}
            </select>
          </div>
          <div className="flex flex-col">
            <label className="text-[10px] uppercase font-bold text-[var(--text-secondary)] mb-1">Buscar Grupo</label>
            <input
              type="text"
              placeholder="Código del grupo..."
              value={filterGrupo}
              onChange={e => setFilterGrupo(e.target.value)}
              className="form-input bg-[var(--input-bg)] border-[var(--input-border)] text-[var(--text-primary)] rounded-xl px-3 py-2 text-sm"
            />
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Vistas de Metas y Equipos">
        {[['asignacion', 'Equipos y metas'], ['cumplimiento', 'Cumplimiento Día 1']].map(([value, label]) => (
          <button key={value} type="button" aria-pressed={vista === value} onClick={() => setVista(value)} className={`rounded-xl border px-3 py-1.5 text-sm font-semibold ${vista === value ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]' : 'border-[var(--border-normal)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'}`}>
            {label}
          </button>
        ))}
      </div>

      {vista === 'cumplimiento' ? (
        <MetasCumplimientoDia1 grupos={filteredGrupos} getPeriodo={getCapacidadPeriodo} getSemana={getSemanaStr} getGroupKey={getGroupKey} />
      ) : <>
      <div className="text-xs text-[var(--text-secondary)] font-medium">
        Mostrando {filteredGrupos.length} grupos
      </div>

      {/* Table Layout */}
      <Card noPadding className="w-full">
        <div className="w-full overflow-x-auto table-scroll">
          <table className="w-full text-left text-[11px] whitespace-nowrap border-collapse">
            <thead>
              {/* Header row 1: Week indicator */}
              <tr>
                <th colSpan="8" className="bg-[var(--accent)]/10 text-[var(--accent)] border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center uppercase tracking-widest font-black text-xs">
                  {filterSemana === 'Todos' ? 'TODAS LAS SEMANAS' : `SEMANA ${filterSemana}`}
                </th>
                <th colSpan="11" className="bg-[var(--table-head-bg)] border-b border-[var(--border-subtle)]"></th>
              </tr>
              {/* Header row 2: Column Names */}
              <tr className="bg-[var(--table-head-bg)] text-[var(--text-secondary)] font-bold uppercase tracking-wider text-[10px]">
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Grupo</th>
                <th scope="col" className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-left bg-orange-500/10 text-orange-600 dark:text-orange-400">Campaña</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Sede</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Modalidad</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Horario</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Fecha de Inicio</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Fecha Ingreso OP</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">RQ</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Responsable</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-amber-500/10 text-amber-600 dark:text-amber-400">RQ Individual</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-amber-500/10 text-amber-600 dark:text-amber-400">#</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">Lista Actual</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">Meta Día 0</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Día 0 grupal</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Día 0 individual</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-amber-500/10 text-amber-600 dark:text-amber-400">Meta Día 1 individual</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-orange-500/10 text-orange-600 dark:text-orange-400">Día 1 individual real</th>
                <th className="border-b border-r border-[var(--border-subtle)] px-3 py-2 text-center bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">Meta Día 1 grupal</th>
                <th className="border-b border-[var(--border-subtle)] px-3 py-2 text-center bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">Total Día 1</th>
              </tr>
            </thead>
          <tbody>
            {filteredGrupos.map(g => {
              const recsRaw = [...g.reclutadores_metas, ...(g.apoyos_nomina || [])]
              const recs = recsRaw.map(r => {
                 const recName = r.nombre_completo || '';
                 const parts = recName.split(' ');
                 let alias = r.alias || parts[0];
                 if (!r.alias) {
                   if (parts.length >= 3) {
                     alias = parts.slice(2).join(' '); // Nombres
                   } else if (parts.length === 2) {
                     alias = parts[1];
                   }
                 }

                 return { ...r, alias };
              });
              const rowCount = recs.length > 0 ? recs.length : 1
              const getTrafficColor = (current, target) => {
                if (target == null) return 'text-[var(--text-muted)]'
                if (target === 0 && current === 0) return 'text-[var(--text-muted)]'
                if (current >= target) return 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-bold'
                if (current > 0) return 'bg-amber-500/20 text-amber-600 dark:text-amber-400 font-bold'
                return 'bg-rose-500/20 text-rose-600 dark:text-rose-400 font-bold'
              }
              const baseRowClasses = "border-b border-[var(--border-subtle)] transition-colors hover:bg-[var(--bg-muted)]"

              return (
                <React.Fragment key={getGroupKey(g)}>
                  <tr className={baseRowClasses}>
                    {/* Left spanned columns */}
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-mono font-bold text-[var(--text-primary)]">
                      {g.grupo_codigo}
                    </td>
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] px-3 py-2 text-left align-middle text-[var(--text-primary)]">
                      <span className="block w-36 whitespace-normal [overflow-wrap:anywhere] font-bold leading-snug sm:w-44 xl:w-48">
                        {g.campana_nombre || g.campana || 'Sin campaña'}
                      </span>
                    </td>
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] p-1 text-center text-[var(--text-secondary)]">
                      <input
                        key={`sede-${g.grupo_codigo}-${g.sede}`}
                        type="text"
                        defaultValue={g.sede && g.sede !== '-' ? g.sede : ''}
                        placeholder="Ingresar..."
                        onBlur={async (e) => {
                          const val = e.target.value.trim() || '-';
                          if (val !== g.sede) {
                            try {
                              await updateGrupoCapacidadField(g.grupo_codigo, g.campana_nombre, 'sede', val === '-' ? null : val);
                              setGrupos(prev => prev.map(item => item.grupo_codigo === g.grupo_codigo && item.campana_nombre === g.campana_nombre ? { ...item, sede: val } : item));
                            } catch (err) {
                              console.error('Error al guardar sede:', err);
                            }
                          }
                        }}
                        onKeyDown={e => e.key === 'Enter' && e.target.blur()}
                        className="w-20 text-center bg-transparent hover:bg-black/5 dark:hover:bg-white/5 focus:bg-black/10 dark:focus:bg-white/10 border border-transparent hover:border-[var(--border-normal)] focus:border-[var(--accent)] rounded px-1 py-1 text-xs outline-none font-semibold text-[var(--text-primary)] transition-all placeholder:text-[var(--text-muted)] placeholder:font-normal placeholder:italic"
                        title="Haz clic para escribir la Sede y presiona Enter para guardar"
                      />
                    </td>
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center text-[var(--text-secondary)] truncate max-w-[80px]" title={g.modalidad}>
                      {g.modalidad || '-'}
                    </td>
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] p-1 text-center text-[var(--text-secondary)] font-mono">
                      <input
                        key={`horario-${g.grupo_codigo}-${g.horario}`}
                        type="text"
                        defaultValue={g.horario && g.horario !== '-' ? g.horario : ''}
                        placeholder="Ingresar..."
                        onBlur={async (e) => {
                          const val = e.target.value.trim() || '-';
                          if (val !== g.horario) {
                            try {
                              await updateGrupoCapacidadField(g.grupo_codigo, g.campana_nombre, 'rango_horario', val === '-' ? null : val);
                              setGrupos(prev => prev.map(item => item.grupo_codigo === g.grupo_codigo && item.campana_nombre === g.campana_nombre ? { ...item, horario: val } : item));
                            } catch (err) {
                              console.error('Error al guardar horario:', err);
                            }
                          }
                        }}
                        onKeyDown={e => e.key === 'Enter' && e.target.blur()}
                        className="w-24 text-center bg-transparent hover:bg-black/5 dark:hover:bg-white/5 focus:bg-black/10 dark:focus:bg-white/10 border border-transparent hover:border-[var(--border-normal)] focus:border-[var(--accent)] rounded px-1 py-1 text-xs font-mono outline-none text-[var(--text-primary)] transition-all placeholder:text-[var(--text-muted)] placeholder:font-normal placeholder:italic"
                        title="Haz clic para escribir el Horario y presiona Enter para guardar"
                      />
                    </td>
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center text-[var(--text-secondary)]">
                      {g.fecha_inicio ? new Date(g.fecha_inicio).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-'}
                    </td>
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center text-[var(--text-secondary)]">
                      {g.fecha_ingreso_op ? new Date(g.fecha_ingreso_op).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-'}
                    </td>
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold text-[var(--text-primary)]">
                      {g.rq_ftes_solicitado || g.rq_solicitado}
                    </td>

                    {/* Middle rows (First recruiter or empty) */}
                    {recs.length > 0 ? (
                      <>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center text-[var(--text-primary)] cursor-pointer hover:text-[var(--accent)] underline decoration-dashed underline-offset-2" onClick={() => handleEditClick(g)} title={recs[0].documento ? `DNI: ${recs[0].documento} (${recs[0].nombre_completo})` : recs[0].nombre_completo}>
                          <span>{recs[0].alias || recs[0].nombre_completo}</span>
                          <span className="block"><ParticipacionRyS tipo={tipoParticipacionRyS(recs[0])} /></span>
                          {recs[0].documento && (
                            <span className="block text-[9px] font-mono text-[var(--text-muted)] tracking-wider">[{recs[0].documento}]</span>
                          )}
                        </td>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold bg-[var(--bg-muted)] text-[var(--text-primary)]">
                          {recs[0].meta_rq_individual ?? '—'}
                        </td>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-black bg-amber-500/10 text-amber-600 dark:text-amber-400">
                          {recs[0].conteo_individual}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center text-[var(--text-muted)] italic cursor-pointer hover:text-[var(--accent)]" onClick={() => handleEditClick(g)}>
                          Asignar...
                        </td>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold bg-[var(--bg-muted)] text-[var(--text-muted)]">-</td>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-black bg-black/5 text-[var(--text-muted)]">-</td>
                      </>
                    )}

                    {/* Right spanned columns */}
                    <td rowSpan={rowCount} className={`border-r border-[var(--border-subtle)] px-2 py-1.5 text-center text-lg font-black ${g.lista_actual >= (g.rq_ftes_solicitado || g.rq_solicitado) ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-500'}`}>
                      {g.lista_actual}
                    </td>
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold text-[var(--text-primary)]">
                      {g.meta_dia_0_grupal}
                    </td>
                    <td rowSpan={rowCount} className={`border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold ${getTrafficColor(g.conectados_dia_0, g.meta_dia_0_grupal)}`}>
                      {g.conectados_dia_0}
                    </td>

                    {/* Middle rows continuation */}
                    {recs.length > 0 ? (
                      <>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold">
                          {recs[0].conectados_dia_0_individual}
                        </td>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold text-[var(--text-primary)]">
                          {recs[0].meta_dia_1_individual ?? '—'}
                        </td>
                        <td className={`border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold ${getTrafficColor(recs[0].conectados_dia_1_individual, recs[0].meta_dia_1_individual)}`}>
                          {recs[0].conectados_dia_1_individual}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center text-[var(--text-muted)]">-</td>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold text-[var(--text-muted)]">-</td>
                        <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold text-[var(--text-muted)]">-</td>
                      </>
                    )}

                    {/* Right spanned columns continuation */}
                    <td rowSpan={rowCount} className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold text-[var(--text-primary)]">
                      {g.meta_dia_1_grupal ?? '—'}
                    </td>
                    <td rowSpan={rowCount} className={`px-2 py-1.5 text-center text-lg font-black ${getTrafficColor(g.conectados_dia_1_grupal, g.meta_dia_1_grupal)}`}>
                      {g.conectados_dia_1_grupal}
                    </td>
                  </tr>

                  {/* Additional rows for recruiters 2+ */}
                  {recs.slice(1).map(r => (
                    <tr key={metasRecruiterKey(r)} className={baseRowClasses}>
                      <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center text-[var(--text-primary)] cursor-pointer hover:text-[var(--accent)] underline decoration-dashed underline-offset-2" onClick={() => handleEditClick(g)} title={r.documento ? `DNI: ${r.documento} (${r.nombre_completo})` : r.nombre_completo}>
                        <span>{r.alias || r.nombre_completo}</span>
                        <span className="block"><ParticipacionRyS tipo={tipoParticipacionRyS(r)} /></span>
                        {r.documento && (
                          <span className="block text-[9px] font-mono text-[var(--text-muted)] tracking-wider">[{r.documento}]</span>
                        )}
                      </td>
                      <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold bg-[var(--bg-muted)] text-[var(--text-primary)]">
                        {r.meta_rq_individual ?? '—'}
                      </td>
                      <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-black bg-amber-500/10 text-amber-600 dark:text-amber-400">
                        {r.conteo_individual}
                      </td>
                      <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold">
                        {r.conectados_dia_0_individual}
                      </td>
                      <td className="border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold text-[var(--text-primary)]">
                        {r.meta_dia_1_individual ?? '—'}
                      </td>
                      <td className={`border-r border-[var(--border-subtle)] px-2 py-1.5 text-center font-bold ${getTrafficColor(r.conectados_dia_1_individual, r.meta_dia_1_individual)}`}>
                        {r.conectados_dia_1_individual}
                      </td>
                    </tr>
                  ))}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
        </div>
      </Card>

      {filteredGrupos.length === 0 && (
        <div className="text-center py-20 text-[var(--text-muted)]">
          No se encontraron grupos que coincidan con los filtros.
        </div>
      )}
      </>}

      {/* Edit Goal / Team Modal */}
      {canImport && importOpen && <MetasImportacionRyS grupos={grupos} reclutadores={reclutadores} onClose={() => setImportOpen(false)} />}
      {assignmentOpen && createPortal(
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="asignar-equipo-rys"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            aria-label="Cerrar"
            disabled={saving}
            onClick={() => setAssignmentOpen(false)}
          />
          <div className="relative w-full max-w-3xl max-h-[min(90vh,800px)] rounded-3xl border border-[var(--border-normal)] bg-[var(--bg-surface)] shadow-2xl flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-[var(--border-subtle)] flex justify-between items-start shrink-0 bg-[var(--bg-surface)]">
              <div>
                <h3 id="asignar-equipo-rys" className="text-lg font-black text-[var(--text-primary)]">{canAssign ? 'Asignar equipo RyS' : 'Equipo y metas RyS'}</h3>
                {editingGrupo && <p className="text-xs text-[var(--text-secondary)] mt-1 font-mono">{editingGrupo.grupo_codigo} — {editingGrupo.campana_nombre}</p>}
              </div>
              <button
                type="button"
                aria-label="Cerrar asignación"
                disabled={saving}
                onClick={() => setAssignmentOpen(false)}
                className="p-1.5 hover:bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-xl transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1 min-h-0">
              {canAssign && (!editingGrupo || editable) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Campaña
                    <select className="form-input" value={assignmentCampaign} disabled={saving || hasTeamChanges}
                      onChange={event => {
                        setAssignmentCampaign(event.target.value)
                        selectAssignmentGroup(null)
                      }}>
                      <option value="">Elige una campaña</option>
                      {assignmentCampaigns.map(campaign => <option key={campaign} value={campaign}>{campaign}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Grupo
                    <select className="form-input" value={editingGrupoKey || ''} disabled={!assignmentCampaign || saving || hasTeamChanges}
                      onChange={event => selectAssignmentGroup(assignmentGroups.find(group => getGroupKey(group) === event.target.value))}>
                      <option value="">Elige un grupo</option>
                      {assignmentGroups.map(group => (
                        <option key={getGroupKey(group)} value={getGroupKey(group)}>
                          {[group.grupo_codigo, group.periodo, group.semana_label, group.area_traslado, group.fecha_inicio].filter(Boolean).join(' · ')}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              
              {/* Header con las sumas actuales vs Capacidad */}
              {editingGrupo && <>
              <div className="grid grid-cols-2 gap-4 bg-[var(--bg-muted)] p-4 rounded-2xl border border-[var(--border-subtle)]">
                <div className="flex flex-col items-center justify-center text-center">
                  <p className="text-[10px] font-black uppercase text-[var(--text-secondary)] mb-1">Suma RQ Equipo</p>
                  <p className="text-3xl font-black text-[var(--accent)]">{sumIndividualRQ}</p>
                  <p className="text-[10px] text-[var(--text-muted)] mt-1">Requerido Capacidad: <span className="font-bold text-[var(--text-primary)]">{editingGrupo.rq_ftes_solicitado || editingGrupo.rq_solicitado}</span></p>
                </div>
                <div className="flex flex-col items-center justify-center text-center border-l border-[var(--border-subtle)]">
                  <p className="text-[10px] font-black uppercase text-[var(--text-secondary)] mb-1">Meta Día 1 grupal</p>
                  <p className="text-3xl font-black text-emerald-500">{metaDia1Grupal ?? '—'}</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">{sumIndividualDia1} asignados</p>
                  <p aria-live="polite" className={`mt-1 text-xs font-semibold ${saldoDia1 < 0 ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--text-secondary)]'}`}>
                    {saldoDia1Label}
                  </p>
                  {editingGrupo.meta_dia_1_origen === 'historico' && (
                    <p className="mt-1 text-[10px] text-[var(--text-muted)]">Meta histórica sin registro en Capacidad</p>
                  )}
                </div>
              </div>

              <p className="text-sm text-[var(--text-secondary)]">
                Nómina del grupo · Día 0: <strong>{editingGrupo.conectados_dia_0}</strong> · Día 1: <strong>{editingGrupo.conectados_dia_1_grupal}</strong>
              </p>

              {/* Team Assignment Section */}
              {editable && <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black uppercase tracking-wider text-[var(--text-secondary)] block">Elegir Miembros del Equipo</label>
                  
                  {/* Buscador de reclutadores */}
                  <div className="relative w-48 sm:w-64">
                    <input
                      type="text"
                      placeholder="Buscar reclutador..."
                      value={recruiterSearch}
                      onChange={e => setRecruiterSearch(e.target.value)}
                      className="w-full form-input py-1.5 pl-8 pr-3 text-xs"
                    />
                    <Search className="absolute left-2.5 top-2 text-[var(--text-muted)]" size={12} />
                  </div>
                </div>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 max-h-[180px] overflow-y-auto pr-2 custom-scrollbar">
                  {filteredReclutadores.length > 0 ? (
                    filteredReclutadores.map(r => {
                      const isChecked = reclutadoresSeleccionados.has(metasRecruiterKey(r))
                      return (
                        <button
                          key={r.id}
                          type="button"
                          aria-pressed={isChecked}
                          disabled={saving}
                          onClick={() => handleToggleRecruiter(r)}
                          className={`flex items-center justify-between p-2.5 rounded-xl border text-left text-xs font-medium transition-all ${
                            isChecked
                              ? 'bg-[var(--accent)]/10 border-[var(--accent)] text-[var(--text-primary)] font-bold shadow-sm'
                              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-normal)]'
                          }`}
                        >
                          <span className="truncate pr-2">
                            <span className="font-bold">{r.alias || r.nombre_completo}</span>
                            {r.documento && <span className="ml-1 text-[10px] text-[var(--text-muted)] font-mono">[{r.documento}]</span>}
                          </span>
                          <div className={`shrink-0 w-3.5 h-3.5 rounded flex items-center justify-center border transition-all ${
                            isChecked 
                              ? 'bg-[var(--accent)] border-[var(--accent)] text-white' 
                              : 'border-[var(--border-normal)] bg-[var(--bg-muted)]'
                          }`}>
                            {isChecked && <Check size={10} strokeWidth={4} />}
                          </div>
                        </button>
                      )
                    })
                  ) : (
                    <div className="col-span-full py-4 text-center text-xs text-[var(--text-muted)] bg-[var(--bg-muted)] rounded-xl">
                      No se encontraron reclutadores.
                    </div>
                  )}
                </div>
              </div>}

              {/* Individual Goals Inputs for Selected recruiters */}
              <div className="space-y-4 border-t border-[var(--border-subtle)] pt-6">
                <label className="text-xs font-black uppercase tracking-wider text-[var(--text-secondary)] block">Metas Individuales Asignadas</label>
                
                {selectedRecs.length > 0 ? (
                  <div className="space-y-2.5">
                    {selectedRecs.map(rm => {
                      const recName = rm.nombre_completo || '';
                      const key = metasRecruiterKey(rm)
                      const actual = resultadosPorReclutador.get(key)
                      const rqReal = actual?.conteo_individual ?? 0
                      const dia1Real = actual?.conectados_dia_1_individual ?? 0

                      return (
                      <div key={key} className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 bg-[var(--bg-muted)] rounded-xl border border-[var(--border-subtle)] gap-4 transition-colors hover:border-[var(--border-normal)]">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-[var(--accent)]/10 text-[var(--accent)] border border-[var(--accent)]/20 flex items-center justify-center font-bold text-xs shrink-0">
                            {recName[0] || '?'}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[var(--text-primary)] truncate pr-4">{recName}</p>
                            <p className="text-[10px] text-[var(--text-muted)] font-mono">DNI: <span className="font-bold text-[var(--accent)]">{rm.documento || 'No registrado'}</span></p>
                            <p className="text-[10px] text-[var(--text-secondary)]">Día 0 real: {actual?.conectados_dia_0_individual ?? 0}</p>
                            <select aria-label={`Tipo de asignación de ${recName}`} className="form-input mt-1 py-1 text-xs"
                              value={rm.tipo_asignacion} disabled={!editable || saving}
                              onChange={event => handleMetaChange(key, 'tipo_asignacion', event.target.value)}>
                              <option value="titular">Titular</option>
                              <option value="apoyo">Apoyo</option>
                            </select>
                          </div>
                        </div>
                        
                        <div className="flex items-center gap-4 shrink-0">
                          {/* Input RQ */}
                          <div className="flex flex-col items-center gap-1">
                            <span className="text-[9px] text-[var(--text-secondary)] font-bold uppercase">RQ Indiv.</span>
                            <div className="flex flex-col items-center gap-0.5">
                              <input
                                type="number"
                                min="0"
                                disabled={!editable || saving}
                                value={rm.meta_rq_individual}
                                onChange={e => handleMetaChange(key, 'meta_rq_individual', e.target.value)}
                                className="w-16 form-input py-1 px-2 text-center text-xs font-bold"
                              />
                              <span className={`text-[9px] font-bold ${rqReal >= (parseInt(rm.meta_rq_individual) || 0) && rqReal > 0 ? 'text-emerald-500' : 'text-[var(--text-muted)]'}`}>Real: {rqReal}</span>
                            </div>
                          </div>
                          {/* Input Dia 1 */}
                          <div className="flex flex-col items-center gap-1">
                            <span className="text-[9px] text-[var(--text-secondary)] font-bold uppercase">Día 1 Indiv.</span>
                            <div className="flex flex-col items-center gap-0.5">
                              <input
                                type="number"
                                min="0"
                                disabled={!editable || saving}
                                value={rm.meta_dia_1_individual}
                                onChange={e => handleMetaChange(key, 'meta_dia_1_individual', e.target.value)}
                                className="w-16 form-input py-1 px-2 text-center text-xs font-bold focus:border-emerald-500 focus:ring-emerald-500/20"
                              />
                              <span className={`text-[9px] font-bold ${dia1Real >= (parseInt(rm.meta_dia_1_individual) || 0) && dia1Real > 0 ? 'text-emerald-500' : 'text-[var(--text-muted)]'}`}>Real: {dia1Real}</span>
                            </div>
                          </div>
                          {editable && <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setSaveSuccess(null)
                              setSelectedRecs(prev => prev.filter(r => metasRecruiterKey(r) !== key));
                            }}
                            className="w-7 h-7 rounded bg-rose-500/10 text-rose-500 flex items-center justify-center hover:bg-rose-500 hover:text-white transition-colors ml-2 shrink-0"
                            title="Quitar reclutador"
                          >
                            <X size={14} />
                          </button>}
                        </div>
                      </div>
                    )})}
                  </div>
                ) : (
                  <div className="py-10 text-center text-xs text-[var(--text-muted)] bg-[var(--bg-muted)] rounded-2xl border border-dashed border-[var(--border-normal)]">
                    {editable ? 'Selecciona reclutadores para asignarles metas individuales.' : 'La cohorte no tiene un equipo asignado.'}
                  </div>
                )}
              </div>
              {apoyosEnDetalle.length > 0 && (
                <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                  <h4 className="text-xs font-bold text-[var(--text-primary)]">Apoyos registrados en Nómina</h4>
                  <ul className="divide-y divide-[var(--border-subtle)]">
                    {apoyosEnDetalle.map(rec => (
                      <li key={metasRecruiterKey(rec)} className="flex flex-wrap justify-between gap-2 py-2 text-xs">
                        <strong>{rec.nombre_completo}</strong>
                        <span className="text-[var(--text-secondary)]">{rec.conteo_individual} en nómina · Día 0: {rec.conectados_dia_0_individual} · Día 1: {rec.conectados_dia_1_individual}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {editable && hasTeamChanges && (
                <section className="space-y-1 rounded-xl bg-[var(--bg-muted)] p-3 text-xs" aria-label="Cambios por guardar">
                  <h4 className="font-bold">Cambios por guardar</h4>
                  {added.length > 0 && <p>Se agregan {added.map(rec => rec.nombre_completo).join(', ')}</p>}
                  {removed.length > 0 && <p>Se retiran {removed.map(rec => rec.nombre_completo).join(', ')}</p>}
                  {modified.length > 0 && <p>Se actualizan las metas o el tipo de asignación de {modified.map(rec => rec.nombre_completo).join(', ')}</p>}
                </section>
              )}
              </>}
              {saveError && <p role="alert" className="text-sm font-semibold text-rose-600">{saveError}</p>}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-4 shrink-0 backdrop-blur-sm">
              {saveSuccess ? (
                <div className="text-xs font-extrabold text-emerald-500 flex items-center gap-1.5">
                  <Check size={14} /> {saveSuccess}
                </div>
              ) : <span />}
              
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAssignmentOpen(false)}
                  disabled={saving}
                  className="btn-secondary"
                >
                  {hasTeamChanges ? 'Cancelar' : 'Cerrar'}
                </button>
                {editable && <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving || loading || !hasTeamChanges}
                  className="btn-primary"
                >
                  {saving ? (
                    <>
                      <Loader2 size={16} className="animate-spin" /> Guardando...
                    </>
                  ) : (
                    <>
                      <Save size={16} /> Guardar Cambios
                    </>
                  )}
                </button>}
              </div>
            </div>

          </div>
        </div>,
        document.body
      )}
    </PageLayout>
  )
}
