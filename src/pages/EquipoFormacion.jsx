import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, GraduationCap, Loader2, Pencil, Plus, Search, Shield, UserCheck, UserMinus, Users, X,
} from 'lucide-react'
import { addEquipoFormacion, fetchCampanas, getEquipoFormacion, updateEquipoFormacion } from '../lib/dataService'
import { SEGMENTOS_SIU } from '../lib/capacidadRysSync'
import { supabase } from '../lib/supabase'
import PageLayout from '../components/ui/PageLayout'
import PageHeader from '../components/ui/PageHeader'

const PAGE_SIZE = 25
const TEAM_VIEW = 'equipo_formacion'
const UNMAPPED_SEGMENT = 'Sin homologar'
const SEGMENT_ALIASES = new Map([
  ['CLARO PERO OUT', 'CLARO PERU OUT'],
  ['CLARO PERO RETENCIONES', 'CLARO PERU RETENCIONES'],
  ['RETENCIONES', 'CLARO PERU RETENCIONES'],
])
const EMPTY_FILTERS = { search: '', estado: '', segmento: '', campana: '', cargo: '' }
const STATUS_OPTIONS = [
  { value: '', label: 'Todos' },
  { value: 'ACTIVO', label: 'Activos' },
  { value: 'CESE', label: 'Cesados' },
]
const inputClass = 'min-h-9 w-full rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-3 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]'
const iconButton = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] outline-none hover:border-[var(--accent)] hover:text-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40 disabled:hover:border-[var(--border-subtle)]'

const upper = (value) => String(value ?? '').trim().toUpperCase()
const searchKey = (value) => upper(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const normalizeSegment = (value) => {
  const key = searchKey(value).replace(/\s+/g, ' ')
  const segment = SEGMENT_ALIASES.get(key) || key
  return SEGMENTOS_SIU.includes(segment) ? segment : ''
}
const fullName = (row) => row.datos_completos || [row.nombres_completos, row.apellido_paterno, row.apellido_materno].filter(Boolean).join(' ') || 'Sin nombre'
const campanaOf = (row) => upper(row.campana || row.subcampana)
const optionsFrom = (items) => [...new Set(items.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))
const isCesado = (estado) => estado === 'CESE' || estado === 'CESADO' || estado === 'CESADA'
const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' })

function matchesCargo(row, cargo) {
  if (cargo === 'JEFATURAS') return row.cargo.includes('JEF')
  if (cargo === 'SUPERVISORES') return row.cargo.includes('SUPERV')
  if (cargo === 'FORMADORES') return row.cargo.includes('FORMADOR')
  return row.cargo === cargo
}

function memberFields(member = {}) {
  return {
    documento: member.documento || '',
    nombres_completos: member.nombres_completos || '',
    apellido_paterno: member.apellido_paterno || '',
    apellido_materno: member.apellido_materno || '',
    sede: member.sede ?? 'LIMA',
    segmento: normalizeSegment(member.segmento),
    campana: campanaOf(member),
    cargo_contractual: member.cargo_contractual ?? 'FORMADOR',
    cargo_funcional: member.cargo_funcional ?? 'FORMADOR',
    estado: isCesado(upper(member.estado)) ? 'CESE' : upper(member.estado) || 'ACTIVO',
    fecha_inicio: member.fecha_inicio ?? (member.documento ? '' : new Date().toISOString().slice(0, 10)),
    fecha_cese: member.fecha_cese || '',
    bono_bruto: member.bono_bruto ?? 0,
  }
}

async function saveMember(form, documento) {
  const segmento = normalizeSegment(form.segmento)
  if (!segmento) throw new Error('Selecciona un segmento oficial.')
  const campana = upper(form.campana)
  const payload = {
    ...form,
    documento: form.documento.trim(),
    nombres_completos: form.nombres_completos.trim(),
    sede: form.sede.trim() || 'LIMA',
    segmento,
    campana,
    subcampana: campana,
    cargo_contractual: form.cargo_contractual.trim() || 'FORMADOR',
    cargo_funcional: upper(form.cargo_funcional) || 'FORMADOR',
    fecha_inicio: form.fecha_inicio || null,
    fecha_cese: form.fecha_cese || null,
    bono_bruto: Number(form.bono_bruto) || 0,
  }
  if (!payload.documento || !payload.nombres_completos) throw new Error('Ingresa el documento y los nombres.')
  return documento ? updateEquipoFormacion(documento, payload) : addEquipoFormacion(payload)
}

function MemberEditor({ member, equipo, onClose, onSave }) {
  const dialog = useRef(null)
  const [form, setForm] = useState(() => memberFields(member ?? undefined))
  const [catalog, setCatalog] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const editing = Boolean(member?.documento)
  const legacyState = editing && !['ACTIVO', 'CESE'].includes(upper(member.estado)) ? upper(member.estado) : ''

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  useEffect(() => {
    let current = true
    fetchCampanas().then((rows) => {
      if (current && Array.isArray(rows)) setCatalog(rows)
    }).catch(() => {})
    return () => { current = false }
  }, [])

  const campanas = useMemo(() => {
    const matchesSegment = (row) => !form.segmento || !row.segmento || normalizeSegment(row.segmento) === form.segmento
    return optionsFrom([
      ...equipo.filter(matchesSegment).map(campanaOf),
      ...catalog.filter(matchesSegment).map((row) => upper(row.nombre)),
    ])
  }, [equipo, catalog, form.segmento])

  const fields = [
    { key: 'documento', label: 'Documento', required: true, readOnly: editing },
    { key: 'nombres_completos', label: 'Nombres', required: true },
    { key: 'apellido_paterno', label: 'Apellido paterno' },
    { key: 'apellido_materno', label: 'Apellido materno' },
    { key: 'sede', label: 'Sede' },
    { key: 'segmento', label: 'Segmento' },
    { key: 'campana', label: 'Campaña / subcampaña', list: 'ef-campanas' },
    { key: 'cargo_funcional', label: 'Cargo funcional' },
    { key: 'cargo_contractual', label: 'Cargo contractual' },
    { key: 'fecha_inicio', label: 'Fecha de ingreso', type: 'date' },
    { key: 'fecha_cese', label: 'Fecha de cese', type: 'date' },
    { key: 'bono_bruto', label: 'Bono bruto (S/)', type: 'number', step: '0.01' },
  ]

  async function submit(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const saved = await saveMember(form, member?.documento)
      if (!saved) throw new Error('No se recibió confirmación del guardado. Intenta de nuevo.')
      onSave(saved, member?.documento)
    } catch (err) {
      setError(err.message || 'No se pudieron guardar los cambios.')
      setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="ef-editor-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose() }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-[44rem] overflow-hidden rounded-2xl border border-[var(--border-normal)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl backdrop:bg-black/65"
    >
      <form onSubmit={submit} className="flex max-h-[90dvh] flex-col">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div>
            <h2 id="ef-editor-title" className="text-lg font-bold">{editing ? 'Editar miembro' : 'Añadir miembro'}</h2>
            {editing && <p className="mt-0.5 text-sm text-[var(--text-muted)]">{fullName(member)}</p>}
          </div>
          <button type="button" className={iconButton} aria-label="Cerrar editor" disabled={saving} onClick={onClose}><X size={16} /></button>
        </div>
        <fieldset disabled={saving} className="grid min-h-0 grid-cols-1 gap-x-4 gap-y-3 overflow-y-auto px-5 py-4 sm:grid-cols-2">
          {fields.map(({ key, label, type = 'text', ...props }) => (
            <label key={key} className="grid content-start gap-1 text-xs font-semibold text-[var(--text-secondary)]">
              {label}
              {key === 'segmento' ? (
                <>
                  <select required value={form.segmento} className={inputClass}
                    onChange={(event) => setForm((prev) => ({ ...prev, segmento: event.target.value }))}>
                    <option value="" disabled>Selecciona un segmento</option>
                    {SEGMENTOS_SIU.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                  {editing && !form.segmento && member.segmento && (
                    <span className="text-[var(--text-muted)]">Valor anterior: {member.segmento}</span>
                  )}
                </>
              ) : (
                <input
                  {...props}
                  type={type}
                  value={form[key]}
                  className={inputClass}
                  onChange={(event) => setForm((prev) => ({ ...prev, [key]: event.target.value }))}
                />
              )}
            </label>
          ))}
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-secondary)]">
            Estado
            <select className={inputClass} value={form.estado} onChange={(event) => setForm((prev) => ({ ...prev, estado: event.target.value }))}>
              <option value="ACTIVO">Activo</option>
              <option value="CESE">Cesado</option>
              {legacyState && <option value={legacyState}>{legacyState}</option>}
            </select>
          </label>
          <datalist id="ef-campanas">{campanas.map((value) => <option key={value} value={value} />)}</datalist>
        </fieldset>
        <div className="shrink-0 border-t border-[var(--border-subtle)] px-5 py-4">
          {error && <p role="alert" className="mb-3 text-sm text-rose-500">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-[var(--border-normal)] px-4 py-2 text-sm font-semibold disabled:opacity-50">Cancelar</button>
            <button type="submit" disabled={saving} className="btn-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-50">
              {saving && <Loader2 size={15} className="animate-spin" />}
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  )
}

const EquipoRow = memo(function EquipoRow({ entry, linked, onEdit }) {
  const { member, name, estado } = entry
  const active = estado === 'ACTIVO'
  const ceased = isCesado(estado)
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('')
  const statusStyle = active ? 'bg-emerald-500/10 text-emerald-500 ring-emerald-500/25'
    : ceased ? 'bg-rose-500/10 text-rose-500 ring-rose-500/25'
      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] ring-[var(--border-normal)]'

  return (
    <tr className="group border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-elevated-hover)]">
      <td className="px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--accent)]/10 text-[11px] font-bold text-[var(--accent)]">{initials}</span>
          <div className="min-w-0">
            <p title={name} className="truncate text-xs font-bold text-[var(--text-primary)]">{name}</p>
            <div className="mt-0.5 flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
              <span className="shrink-0 font-mono">DNI {member.documento}</span>
              {member.usuario_alix && (
                <span
                  title={linked === undefined ? member.usuario_alix : `${member.usuario_alix} · ${linked ? 'Cuenta vinculada' : 'Sin cuenta vinculada'}`}
                  className={`truncate font-mono ${linked ? 'text-emerald-500' : 'text-[var(--accent)]'}`}
                >
                  @{String(member.usuario_alix).replace(/^@/, '')}
                </span>
              )}
              {!member.usuario_alix && linked && <UserCheck size={12} className="text-emerald-500" aria-label="Cuenta vinculada" />}
            </div>
          </div>
        </div>
      </td>
      <td className="px-3 py-2.5">
        <span title={member.cargo_funcional} className="inline-block max-w-full truncate rounded-md bg-[var(--accent)]/10 px-2 py-1 text-[10px] font-bold text-[var(--accent)]">{member.cargo_funcional || '—'}</span>
        {member.cargo_contractual && upper(member.cargo_contractual) !== entry.cargo && (
          <p title={member.cargo_contractual} className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">{member.cargo_contractual}</p>
        )}
      </td>
      <td className="px-3 py-2.5">
        <p title={entry.campana} className="truncate text-[11px] font-semibold text-[var(--text-primary)]">{entry.campana || '—'}</p>
        <p title={[member.sede, entry.segmento === UNMAPPED_SEGMENT ? member.segmento : entry.segmento].filter(Boolean).join(' · ')} className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
          {[member.sede, entry.segmento].filter(Boolean).join(' · ')}
        </p>
      </td>
      <td className="px-3 py-2.5">
        <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[10px] font-bold ring-1 ring-inset ${statusStyle}`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
          {ceased ? 'CESADO' : estado || 'SIN ESTADO'}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-[10px] text-[var(--text-muted)]">
        <div>Ingreso <span className="ml-1 font-mono text-[var(--text-secondary)]">{member.fecha_inicio || '—'}</span></div>
        {member.fecha_cese && <div className="mt-0.5">Cese <span className="ml-1 font-mono text-rose-500">{member.fecha_cese}</span></div>}
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs font-bold tabular-nums text-emerald-500">{money.format(Number(member.bono_bruto) || 0)}</td>
      <td className="px-3 py-2.5 text-center">
        <button type="button" className={iconButton} title="Editar miembro" aria-label={`Editar a ${name}`} onClick={() => onEdit(member)}>
          <Pencil size={14} />
        </button>
      </td>
    </tr>
  )
})

export default function EquipoFormacion() {
  const [equipo, setEquipo] = useState([])
  const [profiles, setProfiles] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [page, setPage] = useState(1)
  const [editor, setEditor] = useState(null)
  const deferredSearch = useDeferredValue(filters.search)
  const tableScroll = useRef(null)
  const loaded = useRef(false)
  const loadVersion = useRef(0)

  useEffect(() => {
    let current = true
    const load = () => {
      const version = ++loadVersion.current
      const isLatest = () => current && version === loadVersion.current
      getEquipoFormacion().then((rows) => {
        if (!isLatest()) return
        setEquipo(rows)
        setLoadError(false)
      }).catch(() => {
        if (isLatest()) setLoadError(true)
      }).finally(() => {
        if (isLatest()) {
          loaded.current = true
          setLoading(false)
        }
      })
    }
    const refresh = () => {
      if (document.querySelector(`[data-keep-alive="${TEAM_VIEW}"]`)?.getAttribute('aria-hidden') === 'true') {
        loaded.current = false
        return
      }
      load()
    }
    const onCacheRefreshed = (event) => {
      if (event.detail?.key === TEAM_VIEW) refresh()
    }
    const wrapper = document.querySelector(`[data-keep-alive="${TEAM_VIEW}"]`)
    const observer = wrapper && new MutationObserver(() => {
      if (wrapper.getAttribute('aria-hidden') === 'false' && !loaded.current) load()
    })
    observer?.observe(wrapper, { attributeFilter: ['aria-hidden'] })
    load()
    window.addEventListener('gea-global-refresh', refresh)
    window.addEventListener('gea-cache-refreshed', onCacheRefreshed)
    return () => {
      current = false
      observer?.disconnect()
      window.removeEventListener('gea-global-refresh', refresh)
      window.removeEventListener('gea-cache-refreshed', onCacheRefreshed)
    }
  }, [loadAttempt])

  const hasLegacyAccounts = equipo.some((member) => !member.user_id)
  useEffect(() => {
    if (!hasLegacyAccounts) return
    const controller = new AbortController()
    async function loadProfiles() {
      try {
        const { data, error } = await supabase.from('perfiles_publico')
          .select('nombre')
          .abortSignal(controller.signal)
        if (error) throw error
        if (!controller.signal.aborted) setProfiles(optionsFrom((data || []).map((profile) => searchKey(profile.nombre))))
      } catch (err) {
        if (!controller.signal.aborted) console.warn('No se pudieron consultar los vínculos del equipo de formación:', err)
      }
    }
    loadProfiles()
    return () => controller.abort()
  }, [hasLegacyAccounts, loadAttempt])

  const linkedAccounts = useMemo(() => {
    const names = profiles && new Set(profiles)
    return new Map(equipo.map((member) => {
      if (member.user_id) return [member.documento, true]
      if (!names) return [member.documento, undefined]
      const alias = searchKey(member.usuario_alix)
      const name = searchKey(fullName(member))
      return [member.documento, names.has(alias) || profiles.some((profile) => name.includes(profile))]
    }))
  }, [equipo, profiles])

  const directory = useMemo(() => equipo.map((member) => ({
    member,
    name: fullName(member),
    estado: upper(member.estado),
    segmento: normalizeSegment(member.segmento) || UNMAPPED_SEGMENT,
    campana: campanaOf(member),
    cargo: upper(member.cargo_funcional),
    searchable: searchKey([
      member.documento, fullName(member), member.nombres_completos, member.apellido_paterno, member.apellido_materno,
      member.sede, member.segmento, normalizeSegment(member.segmento), member.campana, member.subcampana, member.cargo_contractual,
      member.cargo_funcional, member.estado, member.usuario_alix,
    ].join(' ')),
  })), [equipo])

  const options = useMemo(() => {
    const segmentCounts = new Map()
    const campaigns = []
    const roles = []
    const stats = { activos: 0, cesados: 0, jefes: 0, supervisores: 0, formadores: 0 }
    for (const entry of directory) {
      if (entry.estado === 'ACTIVO') stats.activos++
      if (isCesado(entry.estado)) stats.cesados++
      if (matchesCargo(entry, 'JEFATURAS')) stats.jefes++
      if (matchesCargo(entry, 'SUPERVISORES')) stats.supervisores++
      if (matchesCargo(entry, 'FORMADORES')) stats.formadores++
      segmentCounts.set(entry.segmento, (segmentCounts.get(entry.segmento) || 0) + 1)
      if (!filters.segmento || entry.segmento === filters.segmento) campaigns.push(entry.campana)
      roles.push(entry.cargo)
    }
    const segmentos = segmentCounts.has(UNMAPPED_SEGMENT) ? [...SEGMENTOS_SIU, UNMAPPED_SEGMENT] : SEGMENTOS_SIU
    return { segmentCounts, segmentos, campanas: optionsFrom(campaigns), cargos: optionsFrom(roles), stats }
  }, [directory, filters.segmento])

  const { estado, segmento, campana, cargo } = filters
  const filtered = useMemo(() => {
    const q = searchKey(deferredSearch)
    return directory.filter((entry) => (
      (!q || entry.searchable.includes(q))
      && (!estado || (estado === 'CESE' ? isCesado(entry.estado) : entry.estado === estado))
      && (!segmento || entry.segmento === segmento)
      && (!campana || entry.campana === campana)
      && (!cargo || matchesCargo(entry, cargo))
    ))
  }, [directory, deferredSearch, estado, segmento, campana, cargo])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const offset = (currentPage - 1) * PAGE_SIZE
  const counts = { '': directory.length, ACTIVO: options.stats.activos, CESE: options.stats.cesados }
  const hasFilters = Object.values(filters).some(Boolean)

  function changeFilters(values) {
    setFilters((prev) => ({ ...prev, ...values }))
    setPage(1)
    if (tableScroll.current) tableScroll.current.scrollTop = 0
  }

  const openEditor = useCallback((member) => setEditor({ member }), [])
  const closeEditor = useCallback(() => setEditor(null), [])

  const onSaved = useCallback((record, documento) => {
    loadVersion.current++
    loaded.current = true
    setEquipo((prev) => {
      const merged = [...prev.filter((row) => row.documento !== (documento || record.documento)), record]
      return merged.sort((a, b) => fullName(a).localeCompare(fullName(b), 'es'))
    })
    setEditor(null)
  }, [])

  const kpis = [
    { label: 'Total equipo', value: directory.length, icon: Users, color: 'text-[var(--accent)]', selected: !estado && !cargo, next: { estado: '', cargo: '' } },
    { label: 'Activos', value: options.stats.activos, icon: UserCheck, color: 'text-emerald-500', selected: estado === 'ACTIVO', next: { estado: estado === 'ACTIVO' ? '' : 'ACTIVO', cargo: '' } },
    { label: 'Cesados', value: options.stats.cesados, icon: UserMinus, color: 'text-rose-500', selected: estado === 'CESE', next: { estado: estado === 'CESE' ? '' : 'CESE', cargo: '' } },
    { label: 'Jefes', value: options.stats.jefes, icon: Shield, color: 'text-violet-500', selected: cargo === 'JEFATURAS', next: { cargo: cargo === 'JEFATURAS' ? '' : 'JEFATURAS' } },
    { label: 'Supervisores', value: options.stats.supervisores, icon: Users, color: 'text-sky-500', selected: cargo === 'SUPERVISORES', next: { cargo: cargo === 'SUPERVISORES' ? '' : 'SUPERVISORES' } },
    { label: 'Formadores', value: options.stats.formadores, icon: GraduationCap, color: 'text-indigo-500', selected: cargo === 'FORMADORES', next: { cargo: cargo === 'FORMADORES' ? '' : 'FORMADORES' } },
  ]

  function goToPage(next) {
    setPage(next)
    if (tableScroll.current) tableScroll.current.scrollTop = 0
  }

  return (
    <PageLayout className="min-w-0">
      <PageHeader title="Equipo de Formación" subtitle="Directorio y condiciones del equipo" className="shadow-none" />
      <div className="min-w-0 space-y-4 px-3 py-4 sm:px-5">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6" aria-label="Resumen del equipo">
          {kpis.map(({ label, value, icon: Icon, color, selected, next }) => (
            <button key={label} type="button" aria-pressed={selected} onClick={() => changeFilters(next)}
              className={`min-w-0 rounded-xl border p-3 text-left outline-none transition-colors hover:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${selected ? 'border-[var(--accent)] bg-[var(--accent)]/5' : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'}`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">{label}</span>
                <Icon aria-hidden="true" size={15} className={`shrink-0 ${color}`} />
              </div>
              <div className={`mt-1 text-2xl font-black leading-7 tabular-nums ${color}`}>{loading ? '—' : value}</div>
            </button>
          ))}
        </div>

        <section aria-label="Filtros del directorio" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="flex min-h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-3 focus-within:border-[var(--accent)]">
              <Search size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span className="sr-only">Buscar en el directorio</span>
              <input type="search" placeholder="Buscar por DNI, nombre, sede, campaña o ALIX…" value={filters.search}
                onChange={(event) => changeFilters({ search: event.target.value })}
                className="w-full min-w-0 bg-transparent py-2 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
            </label>
            <button type="button" disabled={loading} className="btn-primary flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-xs font-bold disabled:opacity-50" onClick={() => openEditor(null)}>
              <Plus size={15} /> Añadir miembro
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
            <div role="group" aria-label="Estado" className="flex flex-wrap gap-1.5">
              {STATUS_OPTIONS.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={estado === value}
                  onClick={() => changeFilters({ estado: value })}
                  className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${estado === value ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
                >
                  {label} ({counts[value]})
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2 xl:ml-auto">
              <select aria-label="Segmento" value={segmento} className={`${inputClass} !min-h-8 !w-auto max-w-[14rem] !text-xs`}
                onChange={(event) => changeFilters({ segmento: event.target.value, campana: '' })}>
                <option value="">Todos los segmentos</option>
                {options.segmentos.map((value) => <option key={value} value={value}>{value} ({options.segmentCounts.get(value) || 0})</option>)}
              </select>
              <select aria-label="Campaña" value={campana} className={`${inputClass} !min-h-8 !w-auto max-w-[14rem] !text-xs`}
                onChange={(event) => changeFilters({ campana: event.target.value })}>
                <option value="">Todas las campañas</option>
                {options.campanas.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select aria-label="Cargo funcional" value={cargo} className={`${inputClass} !min-h-8 !w-auto max-w-[13rem] !text-xs`}
                onChange={(event) => changeFilters({ cargo: event.target.value })}>
                <option value="">Todos los cargos</option>
                <optgroup label="Por función">
                  <option value="JEFATURAS">Jefes</option>
                  <option value="SUPERVISORES">Supervisores</option>
                  <option value="FORMADORES">Formadores</option>
                </optgroup>
                <optgroup label="Cargo exacto">
                  {options.cargos.filter((value) => !['JEFATURAS', 'SUPERVISORES', 'FORMADORES'].includes(value)).map((value) => <option key={value} value={value}>{value}</option>)}
                </optgroup>
              </select>
              {hasFilters && <button className="px-1 text-xs font-semibold text-[var(--accent)] hover:underline" type="button" onClick={() => changeFilters(EMPTY_FILTERS)}>Limpiar</button>}
            </div>
          </div>
        </section>

        <section className="min-w-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]" aria-label="Directorio de Formación" aria-busy={loading}>
          <div ref={tableScroll} tabIndex={0} aria-label="Tabla de colaboradores" className="table-scroll overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]">
            <table className="w-full min-w-[820px] table-fixed border-collapse text-left">
              <thead className="bg-[var(--table-head-bg)] text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                <tr className="border-b border-[var(--border-subtle)]">
                  <th scope="col" className="w-[27%] px-4 py-2.5">Colaborador</th>
                  <th scope="col" className="w-[14%] px-3 py-2.5">Cargo</th>
                  <th scope="col" className="w-[19%] px-3 py-2.5">Asignación</th>
                  <th scope="col" className="w-[10%] px-3 py-2.5">Estado</th>
                  <th scope="col" className="w-[13%] px-3 py-2.5">Fechas</th>
                  <th scope="col" className="w-[10%] px-3 py-2.5 text-right">Bono bruto</th>
                  <th scope="col" className="w-[7%] px-3 py-2.5 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {loading || loadError || !filtered.length ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-sm text-[var(--text-muted)]">
                      {loading ? <span role="status" className="inline-flex items-center gap-2"><Loader2 size={16} className="animate-spin text-[var(--accent)]" /> Cargando equipo…</span>
                        : loadError ? <span role="alert">No se pudo cargar el equipo. <button type="button" className="font-bold text-[var(--accent)] underline" onClick={() => { setLoading(true); setLoadAttempt((prev) => prev + 1) }}>Reintentar</button></span>
                          : 'No se encontraron miembros con estos filtros.'}
                    </td>
                  </tr>
                ) : filtered.slice(offset, offset + PAGE_SIZE).map((entry) => (
                  <EquipoRow key={entry.member.documento} entry={entry} linked={linkedAccounts.get(entry.member.documento)} onEdit={openEditor} />
                ))}
              </tbody>
            </table>
          </div>
          {!loading && !loadError && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
              <span role="status">{filtered.length ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, filtered.length)} de ${filtered.length}` : '0 miembros'}{filtered.length !== directory.length && ` · ${directory.length} en el equipo`}</span>
              {totalPages > 1 && <nav aria-label="Paginación del equipo" className="flex items-center gap-2">
                <button type="button" className={iconButton} aria-label="Página anterior" disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)}><ChevronLeft size={16} /></button>
                <span className="font-mono tabular-nums">{currentPage} / {totalPages}</span>
                <button type="button" className={iconButton} aria-label="Página siguiente" disabled={currentPage >= totalPages} onClick={() => goToPage(currentPage + 1)}><ChevronRight size={16} /></button>
              </nav>}
            </div>
          )}
        </section>
      </div>
      {editor && <MemberEditor member={editor.member} equipo={equipo} onClose={closeEditor} onSave={onSaved} />}
    </PageLayout>
  )
}
