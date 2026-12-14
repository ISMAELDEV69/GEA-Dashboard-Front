import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import SemicircleGauge from './dashboard/SemicircleGauge';
import ResumenEvolutivoView from './dashboard/ResumenEvolutivoView';
import ResumenRankingFormadoresView from './dashboard/ResumenRankingFormadoresView';
import { supabase } from '../lib/supabase';
import { 
  fetchResumenCapacitacionOptimizado,
  fetchGrupos,
  refreshResumenCohorteUnica,
  esGrupoRecuperadoConDia1,
  calculateMetricasResumenCapacitacionFast, 
  parseFechaAsistencia, 
  formatFechaRegistro,
  invalidateCache 
} from '../lib/dataService';
import { 
  MIN_PERIODO_CORTE, 
  isCampanaProyectada, 
  isGrupoActivo, 
  isGrupoCerrado, 
  getGrupoPeriodo,
  resolvePeriodoIngreso,
  normalize2026Period
} from '../lib/dashboardAnalytics';
import { 
  BarChart3, 
  Users, 
  CheckCircle2, 
  UserCheck, 
  CalendarCheck, 
  ShieldCheck, 
  Download, 
  TrendingUp,
  TrendingDown, 
  RefreshCw, 
  AlertCircle,
  Activity,
  Layers,
  ArrowRight,
  RotateCcw,
  Award,
  Search,
  X,
  ChevronDown,
  Table as TableIcon,
  PieChart as PieIcon,
  Compass,
  Target,
  Clock,
  Flame,
  ShieldAlert,
  Calendar,
  SlidersHorizontal,
  ChevronUp
} from 'lucide-react';
import { exportToExcel } from '../lib/exportExcel';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip as RechartsTooltip, 
  ResponsiveContainer, 
  Cell, 
  LabelList,
  Legend
} from 'recharts';
import ViewLoadingSkeleton from './ui/ViewLoadingSkeleton';

// Normalizador seguro de segmentos
const normalizeSegmento = (rawSeg, campana) => {
  let s = String(rawSeg || '').trim().toUpperCase();
  const c = String(campana || '').toUpperCase();

  // 1. Campañas exclusivas de CLARO CHILE
  if (c.includes('TUVES') || c.includes('CHILE') || s === 'CLARO CHILE' || s.includes('CHILE')) {
    return 'CLARO CHILE';
  }

  // 2. Campañas exclusivas de LIPIGAS
  if (c.includes('LIPIGAS') || c.includes('LIMAGAS') || s === 'LIPIGAS' || s.includes('LIPIGAS')) {
    return 'LIPIGAS';
  }

  // 3. EXCEPCIÓN CLAVE: Campañas de Claro Postpago (incluido CLARO POSTPAGO - CROSS) pertenecen a "CLARO PERU"
  if (c.includes('CLARO POSTPAGO')) {
    return 'CLARO PERU';
  }

  // 4. EXCEPCIÓN CLAVE: "RETENCIONES FIJA INBOUND" y "RETENCIONES FIJA" pertenecen estrictamente a "CLARO PERU"
  if (c.includes('RETENCIONES FIJA') || c.includes('RETENCION FIJA') || c.includes('FIJA INBOUND')) {
    return 'CLARO PERU';
  }

  // 5. Palabras clave y subtipos de RETENCIONES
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
    return 'CLARO PERU RETENCIONES';
  }

  // 6. Palabras clave y subtipos de OUT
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
    return 'CLARO PERU OUT';
  }

  // 7. Si viene explícito CLARO PERU u otro segmento
  if (s === 'CLARO PERU') return 'CLARO PERU';
  if (s && s !== 'OTROS' && s !== 'NULL' && s !== 'UNDEFINED' && s !== '—') {
    return s;
  }

  return 'CLARO PERU';
};

const SEGMENTO_COLORS = {
  'CLARO PERU': '#00E5FF',
  'CLARO PERU RETENCIONES': '#7C4DFF',
  'CLARO PERU OUT': '#FF5252',
  'CLARO CHILE': '#FFD600',
  'LIPIGAS': '#00E676'
};

// RQ FTE del gauge: áreas válidas exclusivamente RECLUTAMIENTO (se excluye RECUPERADO, TRASLADO interno, CAPACITACIÓN, OPERACIONES, etc.)
const isAreaEligibleRq = (area) => {
  const a = String(area || '').trim().toUpperCase();
  if (!a) return false;
  return (a === 'RECLUTAMIENTO' || a.includes('RECLUTA')) && !a.includes('RECUPER');
};

// Elegibilidad de las cohortes para la base Día 1 del resumen.
export const isGrupoExcluidoDia1 = (g) => {
  if (!g) return false;
  if (g.asistio_dia1 !== undefined && g.asistio_dia1 !== null && Number(g.asistio_dia1) > 0) return false;
  if (g.is_traslado_op === true || g.is_operaciones === true) return false;
  const area = String(g.area_traslado || '').trim().toUpperCase();
  if (area === 'TRASLADO OP' || area === 'TRASLADO' || area.includes('TRASLADO') || area === 'TDE' || area === 'OPERACIONES' || area.includes('OPERAC')) {
    return false;
  }
  const code = String(g.codigo || g.grupo_codigo || '').trim().toUpperCase();
  if (code.startsWith('GPOP')) return false;
  if (g.is_capacitacion === true || g.is_excluido_dia1 === true) return true;
  const isReclutamiento = (area === 'RECLUTAMIENTO' || area.includes('RECLUTA')) && !area.includes('RECUPER') && !area.includes('CAPACITAC') && !code.endsWith('X');
  return !isReclutamiento && !esGrupoRecuperadoConDia1(area, code);
};
export const isGrupoCapacitacion = isGrupoExcluidoDia1;

const getGrupoRq = (g) => {
  if (!g) return 0;
  if (g.is_cancelado) return 0;
  if (!isAreaEligibleRq(g.area_traslado)) return 0;

  const rqFtes = g.rq_ftes_solicitado !== undefined && g.rq_ftes_solicitado !== null ? Number(g.rq_ftes_solicitado) : null;
  const rqSol = g.rq_solicitado !== undefined && g.rq_solicitado !== null ? Number(g.rq_solicitado) : null;
  const req = g.requerimiento !== undefined && g.requerimiento !== null ? Number(g.requerimiento) : null;

  const rawVal = rqFtes !== null && !isNaN(rqFtes) && rqFtes > 0 ? rqFtes
    : (rqSol !== null && !isNaN(rqSol) ? rqSol
      : (req !== null && !isNaN(req) ? req : 0));

  return rawVal > 0 ? Math.max(0, rawVal) : 0;
};

const EMPTY_FILTERS = {
  periodo: [],
  semana: [],
  segmento: [],
  modalidad: [],
  campana: [],
  grupo: [],
  estado: [],
  formador: [],
};

const MODALIDAD_ORDER = ['PRESENCIAL', 'REMOTO', 'HIBRIDO'];

function isFilterAll(values) {
  return !Array.isArray(values) || values.length === 0;
}

function normModalidad(val) {
  const v = String(val || 'PRESENCIAL').toUpperCase().trim();
  if (v.includes('REMOT')) return 'REMOTO';
  if (v.includes('HIBR') || v.includes('HYBR')) return 'HIBRIDO';
  return 'PRESENCIAL';
}

function MultiSelectFilter({
  label,
  allLabel,
  options = [],
  values = [],
  onChange,
  extraHeader,
  formatOption,
}) {
  const boxRef = useRef(null);
  const selected = Array.isArray(values) ? values : [];
  const all = selected.length === 0;

  useEffect(() => {
    const onDoc = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) {
        boxRef.current.querySelectorAll('details').forEach((d) => { d.open = false; });
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const toggle = (opt) => {
    if (selected.includes(opt)) onChange(selected.filter((v) => v !== opt));
    else onChange([...selected, opt]);
  };

  const summary = all
    ? allLabel
    : selected.length === 1
      ? (formatOption ? formatOption(selected[0]) : selected[0])
      : `${selected.length} seleccionados`;

  return (
    <div ref={boxRef} className="flex-1 min-w-[150px] relative">
      <div className="flex items-center justify-between mb-1">
        <label className="text-[10px] font-black text-[var(--text-muted)] tracking-wider uppercase">{label}</label>
        {extraHeader}
      </div>
      <details
        className="group relative"
        onToggle={(e) => {
          if (!e.currentTarget.open) return;
          const bar = boxRef.current?.closest('[data-filter-bar]');
          bar?.querySelectorAll('details').forEach((d) => {
            if (d !== e.currentTarget) d.open = false;
          });
        }}
      >
        <summary className={`list-none cursor-pointer w-full bg-[var(--surface-elevated)] border rounded-xl px-3 py-1.5 text-xs text-left flex items-center gap-1.5 outline-none focus:border-cyan-500 [&::-webkit-details-marker]:hidden ${
          all ? 'border-[var(--border-subtle)] text-[var(--text-primary)]' : 'border-cyan-500/40 text-[var(--text-primary)]'
        }`}>
          <span className="truncate flex-1">{summary}</span>
          {!all && (
            <span className="shrink-0 text-[9px] font-black px-1.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300">
              {selected.length}
            </span>
          )}
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" />
        </summary>
        <div
          className="absolute z-50 mt-1 w-full min-w-[200px] max-h-60 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] shadow-xl"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onChange([])}
            className={`w-full text-left px-3 py-2 text-[11px] font-bold border-b border-[var(--border-subtle)] ${
              all ? 'text-cyan-400' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {allLabel}
          </button>
          {options.map((opt) => {
            const checked = selected.includes(opt);
            return (
              <label
                key={opt}
                className="flex items-center gap-2 px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(opt)}
                  className="accent-cyan-500"
                />
                <span className="truncate">{formatOption ? formatOption(opt) : opt}</span>
              </label>
            );
          })}
          {options.length === 0 && (
            <p className="px-3 py-2 text-[11px] text-[var(--text-muted)]">Sin opciones en este corte</p>
          )}
        </div>
      </details>
    </div>
  );
}

/** KPI unificado — misma estructura; tone da color de marca, accent = semáforo de riesgo */
function KpiCard({
  label,
  icon: Icon,
  value,
  unit,
  subtitle,
  microLeft,
  microRight,
  tone = 'cyan', // indigo | cyan | amber | rose | emerald
  accent = null, // null | 'ok' | 'caution' | 'critical' — pisa tone en semáforo
}) {
  const tones = {
    indigo: {
      card: 'border-indigo-500/30 hover:border-indigo-400/50 from-[var(--surface)] via-[var(--surface)] to-indigo-950/35',
      orb: 'bg-indigo-500/15',
      label: 'text-indigo-300 bg-indigo-500/10 border-indigo-500/25',
      iconBox: 'bg-indigo-500/15 text-indigo-300',
      unit: 'text-indigo-400',
      value: 'text-[var(--text-primary)]',
    },
    cyan: {
      card: 'border-cyan-500/30 hover:border-cyan-400/50 from-[var(--surface)] via-[var(--surface)] to-cyan-950/35',
      orb: 'bg-cyan-500/15',
      label: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/25',
      iconBox: 'bg-cyan-500/15 text-cyan-300',
      unit: 'text-cyan-400',
      value: 'text-[var(--text-primary)]',
    },
    amber: {
      card: 'border-amber-500/30 hover:border-amber-400/50 from-[var(--surface)] via-[var(--surface)] to-amber-950/30',
      orb: 'bg-amber-500/15',
      label: 'text-amber-300 bg-amber-500/10 border-amber-500/25',
      iconBox: 'bg-amber-500/15 text-amber-300',
      unit: 'text-amber-400',
      value: 'text-[var(--text-primary)]',
    },
    rose: {
      card: 'border-rose-500/40 hover:border-rose-400/55 from-[var(--surface)] via-[var(--surface)] to-rose-950/40',
      orb: 'bg-rose-500/20',
      label: 'text-rose-300 bg-rose-500/15 border-rose-500/30',
      iconBox: 'bg-rose-500/15 text-rose-400',
      unit: 'text-rose-400',
      value: 'text-rose-400',
    },
    emerald: {
      card: 'border-emerald-500/35 hover:border-emerald-400/50 from-[var(--surface)] via-[var(--surface)] to-emerald-950/35',
      orb: 'bg-emerald-500/15',
      label: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
      iconBox: 'bg-emerald-500/15 text-emerald-300',
      unit: 'text-emerald-400',
      value: 'text-emerald-400',
    },
  };

  const resolvedTone =
    accent === 'critical' ? 'rose' : accent === 'caution' ? 'amber' : accent === 'ok' ? 'emerald' : tone;
  const t = tones[resolvedTone] || tones.cyan;

  return (
    <div
      className={`relative overflow-hidden flex flex-col h-full min-h-[156px] p-4 rounded-2xl border bg-gradient-to-br shadow-lg shadow-black/20 transition-all duration-300 hover:-translate-y-0.5 ${t.card}`}
    >
      <div
        className={`pointer-events-none absolute -top-8 -right-8 w-28 h-28 rounded-full blur-2xl opacity-80 ${t.orb}`}
      />

      <div className="relative flex items-center justify-between gap-2 mb-3">
        <span
          className={`inline-flex items-center text-[10px] font-black tracking-wider uppercase px-2 py-0.5 rounded-md border truncate max-w-[85%] ${t.label}`}
        >
          {label}
        </span>
        {Icon && (
          <div className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center ${t.iconBox}`}>
            <Icon className="w-4 h-4" strokeWidth={2} />
          </div>
        )}
      </div>

      <div className="relative flex items-baseline gap-1.5 flex-wrap min-h-[2.35rem]">
        <span className={`text-3xl font-black tracking-tight tabular-nums ${t.value}`}>
          {value}
        </span>
        {unit && <span className={`text-base font-bold ${t.unit}`}>{unit}</span>}
      </div>

      <p className="relative text-xs font-medium text-[var(--text-secondary)] mt-1.5 leading-snug">
        {subtitle}
      </p>

      <div className="relative mt-auto pt-3 border-t border-white/5 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-[var(--text-muted)] truncate min-w-0">{microLeft}</span>
        <span className="shrink-0 font-bold text-[var(--text-primary)] tabular-nums">{microRight}</span>
      </div>
    </div>
  );
}

function formatFteShort(n) {
  if (n == null || Number.isNaN(Number(n))) return '0';
  const v = Number(n);
  return v.toLocaleString('es-PE', { useGrouping: false, maximumFractionDigits: 2 });
}

// Validación rigurosa de formador asignado real (descarta nulos, vacíos, guiones y cualquier variante de "Sin Asignar")
const isFormadorValido = (formador) => {
  if (!formador) return false;
  const s = String(formador).trim().toUpperCase();
  if (!s || s === '-' || s === 'S/A' || s === 'N/A' || s === 'NULL' || s === 'UNDEFINED' || s === 'PENDIENTE') return false;
  if (
    s.includes('SIN ASIGNAR') ||
    s.includes('SIN FORMADOR') ||
    s.includes('POR ASIGNAR') ||
    s.includes('NO ASIGNAD') ||
    s.includes('NO TIENE')
  ) {
    return false;
  }
  return true;
};

const normalizeTrainerValue = (value) =>
  String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toUpperCase();

const getTrainerName = (...values) =>
  String(values.find(value => isFormadorValido(value) && /[A-Z]/.test(normalizeTrainerValue(value))) ?? '').trim();

function getCohortKey(row) {
  const code = normalizeTrainerValue(row.grupo_codigo || row.codigo_grupo || row.codigo || row.grupo);
  const campaign = normalizeTrainerValue(row.campana || row.campana_nombre);
  return code && campaign ? `${code}|${campaign}` : '';
}

function resolveCohortTrainers(cohorts, groups, attendance, catalog) {
  const trainersByDocument = new Map();
  const documentsByName = new Map();
  catalog.forEach(trainer => {
    const document = normalizeTrainerValue(trainer.documento);
    const name = getTrainerName(trainer.nombre_completo, trainer.nombres_completos, trainer.datos_completos);
    if (!document || !name) return;
    const key = normalizeTrainerValue(name);
    trainersByDocument.set(document, name);
    if (!documentsByName.has(key)) documentsByName.set(key, document);
    else if (documentsByName.get(key) !== document) documentsByName.set(key, null);
  });

  const assignments = new Map(groups
    .map(group => [getCohortKey(group), normalizeTrainerValue(group.formador_documento)])
    .filter(([key, document]) => key && document));
  const latestByCohort = new Map();
  const cohortKeys = new Set(cohorts.map(getCohortKey).filter(Boolean));
  const addAttendance = (key, record) => {
    const document = normalizeTrainerValue(record.documento_formador || record.formador_documento);
    const name = getTrainerName(record.nombre_formador, record.formador, record.usuario_formador);
    if (!document && !name) return;
    const date = parseFechaAsistencia(record.fecha_registro_asistencia || record.fecha_asistencia || record.fecha) || '';
    const current = latestByCohort.get(key);
    if (!current || date > current.date || (date === current.date && document && !current.document)) {
      latestByCohort.set(key, { document, name, date });
    }
  };
  attendance.forEach(record => {
    const key = getCohortKey(record);
    if (cohortKeys.has(key)) addAttendance(key, record);
  });

  return cohorts.map(cohort => {
    const key = getCohortKey(cohort);
    if (key && !latestByCohort.has(key)) {
      cohort.asistencias_raw?.forEach(record => {
        const recordKey = getCohortKey(record);
        if (!recordKey || recordKey === key) addAttendance(key, record);
      });
    }
    const recorded = latestByCohort.get(key);
    const assignedDocument = assignments.get(key) || normalizeTrainerValue(cohort.formador_documento);
    const cohortName = getTrainerName(cohort.formador, cohort.formador_nombre);
    const reportedName = assignedDocument && recorded?.document !== assignedDocument
      ? cohortName
      : recorded?.name || cohortName;
    const document = assignedDocument || recorded?.document || documentsByName.get(normalizeTrainerValue(reportedName));
    const label = trainersByDocument.get(document) || reportedName;
    const trainerKey = label ? (document ? `doc:${document}` : `nombre:${normalizeTrainerValue(label)}`) : 'sin-asignar';
    return { ...cohort, formador: label || 'Sin asignar', trainerKey };
  });
}

// Resuelve y formatea la fecha del último corte/registro operativo REAL de una cohorte
const resolveUltimaFecha = (d, lastAsistenciaMap = null) => {
  if (!d) return '-';
  if (lastAsistenciaMap && lastAsistenciaMap.size > 0) {
    const code = String(d.grupo_codigo || d.codigo || '').trim().toUpperCase();
    const camp = String(d.campana || '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const hit = lastAsistenciaMap.get(`${code}|${camp}`) || lastAsistenciaMap.get(code);
    if (hit?.raw) {
      return formatFechaRegistro(hit.raw) || hit.raw;
    }
  }
  if (d.ultima_fecha_asistencia && d.ultima_fecha_asistencia !== '-') {
    return formatFechaRegistro(d.ultima_fecha_asistencia) || d.ultima_fecha_asistencia;
  }
  return '-';
};

// Resuelve la sede real de la cohorte (prioriza capacidad_rys.sede; si falta, usa la sede dominante de nóminas)
const resolveSede = (d, sedeNominaMap = null) => {
  if (!d) return 'LIMA';
  const rawSede = String(d.sede || '').trim().toUpperCase();
  if (rawSede && rawSede !== '-' && rawSede !== 'NULL' && (d.sede_explicit || rawSede !== 'LIMA')) {
    return rawSede;
  }
  if (sedeNominaMap && sedeNominaMap.size > 0) {
    const code = String(d.grupo_codigo || d.codigo || '').trim().toUpperCase();
    const camp = String(d.campana || '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const hit = sedeNominaMap.get(`${code}|${camp}`) || sedeNominaMap.get(code);
    if (hit) return hit;
  }
  return rawSede && rawSede !== '-' && rawSede !== 'NULL' ? rawSede : 'LIMA';
};

// Resuelve la cantidad de alumnos activos al último corte de asistencia sin pase formal I-OP
export const resolveActivosActuales = (d) => {
  if (!d) return 0;
  if (d.activos_actuales !== undefined && d.activos_actuales !== null && !isNaN(Number(d.activos_actuales)) && Number(d.activos_actuales) > 0) {
    return Number(d.activos_actuales);
  }
  const ojt = Number(d.activos_ojt) || 0;
  const isCerrado = (typeof isGrupoCerrado === 'function' ? isGrupoCerrado(d) : false) || d.is_cerrado || String(d.estado || '').toUpperCase() === 'CERRADO' || String(d.estado || '').toUpperCase() === 'FINALIZADO';
  if (isCerrado) {
    return ojt;
  }
  const d1 = Number(d.asistio_dia1) || 0;
  const iop = Number(d.ingresos_iop) || 0;
  const desCt = Number(d.desertores_ct) || 0;
  const desOjt = Number(d.desertores_ojt) || 0;
  const enProceso = Math.max(0, d1 - iop - desCt - desOjt);
  return Math.max(ojt, enProceso);
};

// Lectura directa de BD para la pestaña Matriz (auditoría sin reglas de exclusión por área/origen)
const getMatrizNomina = (d) => {
  if (!d) return 0;
  if (d.raw_total_nomina !== undefined && d.raw_total_nomina !== null) {
    return Math.max(0, Number(d.raw_total_nomina) || 0);
  }
  return Math.max(0, Number(d.total_nomina) || 0);
};

const getMatrizDia1 = (d) => {
  if (!d) return 0;
  if (d.raw_asistio_dia1 !== undefined && d.raw_asistio_dia1 !== null) {
    return Math.max(0, Number(d.raw_asistio_dia1) || 0);
  }
  return Math.max(0, Number(d.asistio_dia1) || 0);
};

const getMatrizActivosOjt = (d) => {
  if (!d) return 0;
  if (d.raw_activos_ojt !== undefined && d.raw_activos_ojt !== null) {
    return Math.max(0, Number(d.raw_activos_ojt) || 0);
  }
  return Math.max(0, Number(d.activos_ojt) || 0);
};

const getMatrizActivosActuales = (d) => {
  if (!d) return 0;
  if (d.raw_activos_actuales !== undefined && d.raw_activos_actuales !== null) {
    return Math.max(0, Number(d.raw_activos_actuales) || 0);
  }
  return resolveActivosActuales(d);
};

export default function ResumenCapacitacion({
  grupos = [],
  campanasMetas = [],
  postulantes = [],
  asistencias = [],
  formadores = []
}) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [capacidadRys, setCapacidadRys] = useState([]);

  // Estado para modal de asesor
  const [selectedAsesor, setSelectedAsesor] = useState(null);
  // Estado para modal de asesores activos al último corte
  const [selectedActivosModal, setSelectedActivosModal] = useState(null);

  // Estados visuales de interfaz
  const [activeTab, setActiveTab] = useState('DASHBOARD'); // 'DASHBOARD' | 'EVOLUTIVO' | 'RANKING_FORMADORES' | 'MATRIZ_TABLA'
  const [periodAxis, setPeriodAxis] = useState('CAP'); // 'CAP' | 'INGRESO'
  const [includeHistoric, setIncludeHistoric] = useState(true);
  const periodSeriesOutRef = useRef([]);
  const desercionTableOutRef = useRef([]);
  const heatmapExportOutRef = useRef(null);
  const [rankingTab, setRankingTab] = useState('DOTACION_SEG'); // 'DOTACION_SEG' | 'DESERCION_SEG' | 'DOTACION_FOR' | 'DESERCION_FOR'
  const [rankingFormadorFilter, setRankingFormadorFilter] = useState('Todas');
  const [searchQuery, setSearchQuery] = useState('');
  const [showRiskModal, setShowRiskModal] = useState(false);
  const [showAllPeriodos, setShowAllPeriodos] = useState(false);
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  const [filters, setFilters] = useState({ ...EMPTY_FILTERS });

  // Abre el modal de activos al último corte cargando detalle de asesores bajo demanda
  const handleOpenActivosModal = useCallback(async (cohorte) => {
    const actCount = activeTab === 'MATRIZ_TABLA'
      ? getMatrizActivosActuales(cohorte)
      : resolveActivosActuales(cohorte);
    const initialDetalle = activeTab === 'MATRIZ_TABLA'
      ? (cohorte.raw_asesores_activos_detalle || cohorte.asesores_activos_detalle || [])
      : (cohorte.asesores_activos_detalle || []);

    setSelectedActivosModal({
      ...cohorte,
      activos_actuales: actCount,
      asesores_activos_detalle: initialDetalle
    });

    if (initialDetalle && initialDetalle.length > 0) {
      return;
    }

    try {
      const code = cohorte.grupo_codigo || cohorte.codigo;
      let asisQuery = supabase
        .from('consolidado_asistencias')
        .select('*')
        .eq('codigo_grupo', code);
      if (cohorte.campana) {
        asisQuery = asisQuery.eq('campana', cohorte.campana);
      }
      const { data: asisRows } = await asisQuery;

      if (asisRows && asisRows.length > 0) {
        const docsMap = new Map();
        asisRows.forEach(r => {
          const doc = String(r.documento || '').trim();
          if (!doc) return;
          if (!docsMap.has(doc)) docsMap.set(doc, []);
          docsMap.get(doc).push(r);
        });

        const activeList = [];
        for (const [doc, recs] of docsMap.entries()) {
          const tieneIop = recs.some(r => r.sigla === 'I-OP' || String(r.estado || '').toUpperCase().includes('INGRESO'));
          const isBaja = recs.some(r => r.sigla === 'B' || String(r.estado || '').toUpperCase().includes('BAJA'));
          if (!tieneIop && !isBaja) {
            const sorted = [...recs].sort((a, b) => new Date(b.fecha_registro_asistencia || b.fecha_asistencia || 0) - new Date(a.fecha_registro_asistencia || a.fecha_asistencia || 0));
            const last = sorted[0];
            activeList.push({
              documento: doc,
              nombres: last.nombres || last.nombre || 'Asesor Registrado',
              celular: last.celular || last.telefono || '-',
              etapa: last.sigla === 'OJT' || (cohorte.fecha_inicio_ojt && last.fecha_registro_asistencia >= cohorte.fecha_inicio_ojt) ? 'OJT' : 'CAPACITACIÓN',
              ultima_asistencia: formatFechaRegistro(last.fecha_registro_asistencia || last.fecha_asistencia || last.fecha) || '-'
            });
          }
        }

        if (activeList.length > 0) {
          setSelectedActivosModal(prev => ({
            ...prev,
            activos_actuales: activeList.length,
            asesores_activos_detalle: activeList
          }));
        }
      }
    } catch (e) {
      console.warn('Error loading activos detalle:', e);
    }
  }, [activeTab]);

  // Helpers de normalización robusta
  const norm = (val) => String(val || '').trim().toUpperCase();

  const isCalculatingRef = useRef(false);
  const lastParamsRef = useRef('');
  const sqlFailedRef = useRef(false);

  // Combina métricas con capacidad_rys en memoria para preservar campos editados recientemente (como sede) incluso si la vista SQL viene vacía o con caché
  const mergeWithEffectiveGrupos = useCallback((rows, effectiveList) => {
    if (!Array.isArray(rows) || rows.length === 0 || !Array.isArray(effectiveList) || effectiveList.length === 0) {
      return rows || [];
    }
    const grpByKey = new Map();
    for (let i = 0; i < effectiveList.length; i++) {
      const g = effectiveList[i];
      const code = String(g.codigo || g.grupo_codigo || '').trim().toUpperCase();
      const camp = String(g.campana || '').trim().toUpperCase();
      if (!code) continue;
      grpByKey.set(`${code}|${camp}`, g);
      if (!grpByKey.has(code)) grpByKey.set(code, g);
    }
    return rows.map((row) => {
      const code = String(row.grupo_codigo || row.codigo || '').trim().toUpperCase();
      const camp = String(row.campana || '').trim().toUpperCase();
      const match = grpByKey.get(`${code}|${camp}`) || grpByKey.get(code);
      if (!match) return row;
      const capSede = String(match.sede || '').trim().toUpperCase();
      if (capSede && capSede !== '-' && capSede !== 'NULL') {
        return { ...row, sede: capSede, sede_explicit: true };
      }
      return row;
    });
  }, []);

  const loadData = useCallback(async (force = false) => {
    const effectiveGrupos = campanasMetas.length > 0 ? campanasMetas : grupos;
    const paramsKey = `${grupos.length}_${campanasMetas.length}_${postulantes.length}_${asistencias.length}`;
    if (!force && lastParamsRef.current === paramsKey) return;
    if (isCalculatingRef.current) return;

    isCalculatingRef.current = true;
    lastParamsRef.current = paramsKey;
    try {
      if (data.length === 0) {
        setLoading(true);
      } else {
        setIsRefreshing(true);
      }
      setError(null);

      let metricas;
      if (force || !sqlFailedRef.current) {
        try {
          metricas = await fetchResumenCapacitacionOptimizado(force);
          sqlFailedRef.current = false;
        } catch (sqlErr) {
          sqlFailedRef.current = true;
          console.warn('Error en la vista SQL de capacitación. Se calcularán las métricas en memoria.', sqlErr);
        }
      }

      if (metricas?.length) {
        setCapacidadRys(effectiveGrupos.length > 0 ? effectiveGrupos : metricas);
        setData(mergeWithEffectiveGrupos(metricas, effectiveGrupos));
        return;
      }

      const sourceGroups = effectiveGrupos.length > 0 ? effectiveGrupos : await fetchGrupos();
      metricas = await calculateMetricasResumenCapacitacionFast(sourceGroups, postulantes, asistencias, {
        requireSourceData: true,
      });
      setCapacidadRys(sourceGroups);
      setData(metricas);
    } catch (err) {
      console.error('Error loading resumen metrics:', err);
      setError('No se pudo cargar el resumen de capacitación. Vuelve a intentarlo desde Refrescar datos.');
    } finally {
      isCalculatingRef.current = false;
      setLoading(false);
      setIsRefreshing(false);
    }
  }, [grupos, campanasMetas, postulantes, asistencias, data.length, mergeWithEffectiveGrupos]);

  useEffect(() => {
    loadData(false);
  }, [loadData, loading, isRefreshing]);

  // Escuchar refresco global, mutaciones relevantes (quirúrgico por cohorte para mínimo Egress) y SWR caché
  useEffect(() => {
    let mutationTimer = null;
    const handleRefresh = (e) => {
      // Si el global-refresh vino de una regularización puntual, ya se maneja en handleMutation sin descargar 426 cohortes
      if (e?.detail?.reason === 'asistencia_lote') return;
      loadData(true);
    };
    const patchRowsWithCapacidad = (prevRows, g) => {
      if (!Array.isArray(prevRows) || prevRows.length === 0 || !g) return prevRows;
      const code = String(g.codigo || '').trim().toUpperCase();
      const camp = String(g.campana || '').trim().toUpperCase();
      let changed = false;
      const next = prevRows.map(row => {
        const rCode = String(row.grupo_codigo || row.codigo || '').trim().toUpperCase();
        const rCamp = String(row.campana || '').trim().toUpperCase();
        if (rCode === code && (!camp || !rCamp || rCamp === camp)) {
          changed = true;
          const nextSede = g.sede ? String(g.sede).trim().toUpperCase() : null;
          return {
            ...row,
            segmento: g.segmento ?? row.segmento,
            modalidad: g.modalidad ?? row.modalidad,
            area_traslado: g.area_traslado ?? row.area_traslado,
            condicion: g.condicion ?? row.condicion,
            estado: g.estado ?? row.estado,
            semana_trabajo: g.semana_trabajo ?? row.semana_trabajo,
            semana: g.semana_trabajo ?? row.semana,
            semana_label: g.semana_label ?? row.semana_label,
            rq_solicitado: g.rq_solicitado ?? row.rq_solicitado,
            raw_rq_solicitado: g.rq_solicitado ?? row.raw_rq_solicitado,
            rq_ftes_solicitado: g.rq_ftes_solicitado ?? row.rq_ftes_solicitado,
            meta_dia_0: g.meta_dia_0 ?? row.meta_dia_0,
            meta_dia_1: g.meta_dia_1 ?? row.meta_dia_1,
            periodo: g.periodo ?? row.periodo,
            periodo_ingreso_op: g.periodo_ingreso_op ?? row.periodo_ingreso_op,
            periodo_rys: g.periodo_rys ?? row.periodo_rys,
            sede: nextSede ?? row.sede,
            ...(nextSede ? { sede_explicit: true } : {}),
          };
        }
        return row;
      });
      return changed ? next : prevRows;
    };
    const handleMutation = (e) => {
      const detail = e?.detail || {};
      if (detail.affectsResumen === false) return;
      if (detail.source === 'capacidad_rys' && detail.patchedGroup) {
        setCapacidadRys(prev => patchRowsWithCapacidad(prev, detail.patchedGroup));
        setData(prev => patchRowsWithCapacidad(prev, detail.patchedGroup));
      }
      clearTimeout(mutationTimer);
      mutationTimer = setTimeout(async () => {
        if (detail.grupo_codigo) {
          try {
            const updatedRows = await refreshResumenCohorteUnica(
              detail.grupo_codigo,
              detail.campana || '',
              { touchesIop: Boolean(detail.touchesIop) }
            );
            if (Array.isArray(updatedRows) && updatedRows.length > 0) {
              const patchedUpdatedRows = detail.source === 'capacidad_rys' && detail.patchedGroup
                ? patchRowsWithCapacidad(updatedRows, detail.patchedGroup)
                : updatedRows;
              setData(prev => {
                if (!Array.isArray(prev) || prev.length === 0) return prev;
                const byKey = new Map(
                  patchedUpdatedRows.map(r => [`${String(r.grupo_codigo || '').trim().toUpperCase()}|${String(r.campana || '').trim().toUpperCase()}`, r])
                );
                let replaced = false;
                const next = prev.map(row => {
                  const key = `${String(row.grupo_codigo || '').trim().toUpperCase()}|${String(row.campana || '').trim().toUpperCase()}`;
                  if (byKey.has(key)) {
                    replaced = true;
                    const match = byKey.get(key);
                    byKey.delete(key);
                    return match;
                  }
                  return row;
                });
                if (byKey.size > 0) {
                  byKey.forEach(r => next.push(r));
                  replaced = true;
                }
                return replaced ? next : prev;
              });
              return;
            }
          } catch (err) {
            console.warn('Error en refresco quirúrgico de cohorte, usando recarga completa:', err);
          }
        }
        loadData(true);
      }, 400);
    };
    const handleCacheRefreshed = async (e) => {
      const k = String(e?.detail?.key || '');
      if (!k.startsWith('v_resumen_capacitacion_cohortes') && k !== 'dynamic_iop_ftes_map') return;
      if (sqlFailedRef.current) return;
      try {
        const fresh = await fetchResumenCapacitacionOptimizado(false);
        if (Array.isArray(fresh) && fresh.length > 0) {
          const effectiveGrupos = (campanasMetas && campanasMetas.length > 0) ? campanasMetas : grupos;
          setData(mergeWithEffectiveGrupos(fresh, effectiveGrupos));
        }
      } catch {
        // fallback silencioso si falla refresh en segundo plano
      }
    };
    window.addEventListener('gea-global-refresh', handleRefresh);
    window.addEventListener('gea-data-mutation', handleMutation);
    window.addEventListener('gea-cache-refreshed', handleCacheRefreshed);
    return () => {
      clearTimeout(mutationTimer);
      window.removeEventListener('gea-global-refresh', handleRefresh);
      window.removeEventListener('gea-data-mutation', handleMutation);
      window.removeEventListener('gea-cache-refreshed', handleCacheRefreshed);
    };
  }, [loadData, campanasMetas, grupos, mergeWithEffectiveGrupos]);

  const cohortsWithTrainer = useMemo(() => {
    const assignments = campanasMetas.length ? campanasMetas : grupos.length ? grupos : capacidadRys;
    return resolveCohortTrainers(data, assignments, asistencias, formadores);
  }, [data, capacidadRys, campanasMetas, grupos, asistencias, formadores]);

  const capacityFteByCohort = useMemo(() => {
    const byCohort = new Map();
    grupos.forEach(group => {
      const key = getCohortKey(group);
      const rawFte = group.rq_ftes_solicitado;
      const fte = rawFte == null || String(rawFte).trim() === '' ? null : Number(rawFte);
      if (key && Number.isFinite(fte) && fte >= 0) byCohort.set(key, fte);
    });
    return byCohort;
  }, [grupos]);

  const trainerLabels = useMemo(() => new Map(
    cohortsWithTrainer
      .filter(cohort => !cohort.is_cancelado && (isGrupoActivo(cohort) || isGrupoCerrado(cohort) || isCampanaProyectada(cohort)))
      .map(cohort => [cohort.trainerKey, cohort.formador])
      .sort((a, b) => a[1].localeCompare(b[1], 'es')),
  ), [cohortsWithTrainer]);

  // Mapa de fecha real de último registro de asistencia por cohorte y campaña
  const lastAsistenciaMap = useMemo(() => {
    const map = new Map();
    if (!Array.isArray(asistencias) || asistencias.length === 0) return map;
    const seenCamps = new Map();
    const parseTs = (raw) => {
      if (!raw) return 0;
      const s = String(raw).trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
        const t = new Date(s.slice(0, 10) + 'T12:00:00Z').getTime();
        return Number.isNaN(t) ? 0 : t;
      }
      const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      if (m) {
        const t = new Date(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T12:00:00Z`).getTime();
        return Number.isNaN(t) ? 0 : t;
      }
      return 0;
    };
    for (let i = 0; i < asistencias.length; i++) {
      const a = asistencias[i];
      const code = String(a.codigo_grupo || a.grupo || '').trim().toUpperCase();
      const camp = String(a.campana || '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const rawF = a.fecha_registro_asistencia || a.fecha;
      const ts = parseTs(rawF);
      if (!code || !ts) continue;

      const compKey = `${code}|${camp}`;
      const prev = map.get(compKey);
      if (!prev || ts > prev.ts) {
        map.set(compKey, { ts, raw: rawF });
      }

      if (!seenCamps.has(code)) {
        seenCamps.set(code, new Set([camp]));
        map.set(code, map.get(compKey));
      } else {
        const setC = seenCamps.get(code);
        if (!setC.has(camp)) {
          setC.add(camp);
          map.set(code, null);
        } else if (setC.size === 1) {
          map.set(code, map.get(compKey));
        }
      }
    }
    return map;
  }, [asistencias]);

  // Mapa de sede dominante por cohorte y campaña desde nóminas en memoria (0 Egress adicional)
  const sedeNominaMap = useMemo(() => {
    const map = new Map();
    if (!Array.isArray(postulantes) || postulantes.length === 0) return map;
    const countsByKey = new Map();
    const seenCamps = new Map();

    for (let i = 0; i < postulantes.length; i++) {
      const p = postulantes[i];
      const code = String(p.grupo_codigo || p.grupo || '').trim().toUpperCase();
      const camp = String(p.campana || '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const sede = String(p.sede || '').trim().toUpperCase();
      if (!code || !sede || sede === '-' || sede === 'NULL') continue;

      const compKey = `${code}|${camp}`;
      if (!countsByKey.has(compKey)) countsByKey.set(compKey, new Map());
      const sedeCounts = countsByKey.get(compKey);
      sedeCounts.set(sede, (sedeCounts.get(sede) || 0) + 1);

      if (!seenCamps.has(code)) seenCamps.set(code, new Set([camp]));
      else seenCamps.get(code).add(camp);
    }

    for (const [compKey, sedeCounts] of countsByKey.entries()) {
      let bestSede = '';
      let bestCount = -1;
      for (const [s, cnt] of sedeCounts.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          bestSede = s;
        }
      }
      if (bestSede) {
        map.set(compKey, bestSede);
        const code = compKey.split('|')[0];
        if (seenCamps.get(code)?.size === 1) {
          map.set(code, bestSede);
        }
      }
    }
    return map;
  }, [postulantes]);

  const normSem = (val) => {
    if (!val) return '';
    const s = String(val).trim().toUpperCase();
    if (['ALL', 'TODAS', 'TODOS', '-', 'NULL', 'UNDEFINED'].includes(s)) return '';
    const num = s.replace(/\D/g, '');
    return num ? `SEM ${parseInt(num, 10)}` : s;
  };

  // Filtros activos
  const hasActiveFilters = useMemo(() => {
    return !isFilterAll(filters.periodo) ||
      !isFilterAll(filters.semana) ||
      !isFilterAll(filters.segmento) ||
      !isFilterAll(filters.modalidad) ||
      !isFilterAll(filters.campana) ||
      !isFilterAll(filters.grupo) ||
      !isFilterAll(filters.estado) ||
      !isFilterAll(filters.formador) ||
      Boolean(searchQuery);
  }, [filters, searchQuery]);

  const handleResetFilters = () => {
    setFilters({ ...EMPTY_FILTERS });
    setSearchQuery('');
    setShowAllPeriodos(false);
    setShowMoreFilters(false);
  };

  const removeFilterValue = (key, value) => {
    setFilters((f) => ({
      ...f,
      [key]: (f[key] || []).filter((v) => v !== value),
    }));
  };

  const secondaryFilterCount = useMemo(() => {
    let n = 0;
    if (!isFilterAll(filters.modalidad)) n += filters.modalidad.length;
    if (!isFilterAll(filters.campana)) n += filters.campana.length;
    if (!isFilterAll(filters.grupo)) n += filters.grupo.length;
    if (!isFilterAll(filters.estado)) n += filters.estado.length;
    n += filters.formador.length;
    return n;
  }, [filters.modalidad, filters.campana, filters.grupo, filters.estado, filters.formador]);

  const activeFilterChips = useMemo(() => {
    const chips = [];
    const pushMany = (key, label, values, format) => {
      if (isFilterAll(values)) return;
      values.forEach((v) => {
        chips.push({
          id: `${key}:${v}`,
          key,
          value: v,
          text: `${label}: ${format ? format(v) : v}`,
        });
      });
    };
    pushMany('periodo', 'Periodo', filters.periodo);
    pushMany('semana', 'Semana', filters.semana);
    pushMany('segmento', 'Segmento', filters.segmento);
    pushMany('modalidad', 'Modalidad', filters.modalidad);
    pushMany('campana', 'Campaña', filters.campana);
    pushMany('grupo', 'Grupo', filters.grupo);
    pushMany('formador', 'Formador', filters.formador, key => trainerLabels.get(key) || 'Sin cohortes');
    pushMany('estado', 'Estado', filters.estado, (e) =>
      e === 'EN CURSO' ? 'EN CURSO' : e === 'CERRADO' ? 'CERRADO' : e
    );
    if (searchQuery.trim()) {
      chips.push({
        id: 'search',
        key: 'search',
        value: searchQuery,
        text: `Buscar: ${searchQuery.trim()}`,
      });
    }
    return chips;
  }, [filters, searchQuery, trainerLabels]);

  // Opciones de filtros cruzados reactivos sobre el conjunto de datos calculado
  const filterOptions = useMemo(() => {
    const rawDataset = data.length > 0 ? data : (campanasMetas.length > 0 ? campanasMetas : (capacidadRys.length > 0 ? capacidadRys : grupos));
    const dataset = (rawDataset || []).filter(g => {
      if (g.is_cancelado) return false;
      const st = norm(g.estado);
      const area = norm(g.area_traslado);
      if (st.includes('CANCEL') || st.includes('ANULAD') || st.includes('INACT')) return false;
      if (area.includes('CANCEL') || area.includes('ANULAD')) return false;
      return true;
    });
    
    // 1. Periodos = PERIODO INGRESO. Todos los periodos disponibles
    const periodos = new Set();
    dataset.forEach(g => {
      const cleanP = resolvePeriodoIngreso(g) || getGrupoPeriodo(g);
      if (!cleanP || cleanP < MIN_PERIODO_CORTE) return;
      periodos.add(cleanP);
    });
    
    // Subfiltro por periodo activo
    const subPeriodo = dataset.filter(g => {
      const cleanP = resolvePeriodoIngreso(g) || getGrupoPeriodo(g);
      if (cleanP && cleanP < MIN_PERIODO_CORTE) return false;
      return isFilterAll(filters.periodo) || filters.periodo.includes(String(cleanP || '').trim());
    });

    // 2. Semanas (filtradas por periodo activo)
    const semanasSet = new Set();
    subPeriodo.forEach(g => {
      const sem = normSem(g.semana || g.semana_label || g.semana_trabajo);
      if (sem) semanasSet.add(sem);
    });
    const semanas = Array.from(semanasSet).sort((a, b) => {
      const numA = parseInt(String(a).replace(/\D/g, ''), 10) || 0;
      const numB = parseInt(String(b).replace(/\D/g, ''), 10) || 0;
      return numA - numB;
    });

    // Subfiltro por semana activa
    const subSemana = subPeriodo.filter(g => {
      if (isFilterAll(filters.semana)) return true;
      const sem = normSem(g.semana || g.semana_label || g.semana_trabajo);
      return filters.semana.some((s) => normSem(s) === sem);
    });

    // 3. Segmentos Oficiales (filtrados por periodo y semana activos)
    const segmentos = new Set(subSemana.map(g => normalizeSegmento(g.segmento, g.campana)).filter(Boolean));

    const subSegmento = subSemana.filter((g) => {
      if (!isFilterAll(filters.segmento) && !filters.segmento.includes(normalizeSegmento(g.segmento, g.campana))) return false;
      return true;
    });

    const modalidades = new Set(subSegmento.map((g) => normModalidad(g.modalidad)));

    // 4. Campañas (filtradas por periodo, semana, segmento, modalidad y estado)
    const subCampanas = subSegmento.filter(g => {
      if (!isFilterAll(filters.modalidad) && !filters.modalidad.includes(normModalidad(g.modalidad))) return false;

      if (!isFilterAll(filters.estado)) {
        const wantsActivo = filters.estado.some((e) => ['EN CURSO', 'ACTIVO'].includes(norm(e)));
        const wantsCerrado = filters.estado.some((e) => norm(e) === 'CERRADO');
        const wantsProyectado = filters.estado.some((e) => norm(e).includes('PROYEC') || norm(e).includes('PLANIF'));
        const isAct = isGrupoActivo(g);
        const isCer = isGrupoCerrado(g);
        const isProy = isCampanaProyectada(g);
        let matchesEstado = false;
        if (wantsActivo && isAct) matchesEstado = true;
        if (wantsCerrado && isCer) matchesEstado = true;
        if (wantsProyectado && isProy) matchesEstado = true;
        if (!matchesEstado && !filters.estado.some((e) => norm(g.estado) === norm(e))) return false;
      }
      return true;
    });

    const campanas = new Set();
    subCampanas.forEach(g => {
      const c = g.campana ? String(g.campana).trim() : null;
      if (c && c !== '-' && c !== 'NULL') campanas.add(c);
    });
    
    // 5. Estados del Grupo: opciones principales requeridas
    const estados = ['EN CURSO', 'PROYECCIÓN', 'CERRADO'];

    // 6. Grupos (filtrados por campaña activa y estado)
    const isCampanaFiltered = !isFilterAll(filters.campana);
    const subGrupos = subCampanas.filter(g => {
      if (isCampanaFiltered && !filters.campana.some((c) => norm(c) === norm(g.campana))) return false;
      return true;
    });
    const gruposSet = new Set(subGrupos.map(g => g.codigo || g.grupo_codigo ? String(g.codigo || g.grupo_codigo).trim() : null).filter(Boolean));

    return {
      periodos: Array.from(periodos).sort().reverse(),
      semanas,
      segmentos: Array.from(segmentos).sort(),
      modalidades: Array.from(modalidades).sort((a, b) => {
        const ia = MODALIDAD_ORDER.indexOf(a);
        const ib = MODALIDAD_ORDER.indexOf(b);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
      }),
      campanas: Array.from(campanas).sort((a, b) => a.localeCompare(b)),
      estados,
      grupos: Array.from(gruposSet).sort()
    };
  }, [data, capacidadRys, campanasMetas, grupos, filters, showAllPeriodos]);

  // Sincronización reactiva: quita valores que ya no existen en el corte
  useEffect(() => {
    setFilters((f) => {
      const next = {
        ...f,
        semana: f.semana.filter((s) => filterOptions.semanas.includes(s)),
        segmento: f.segmento.filter((s) => filterOptions.segmentos.includes(s)),
        modalidad: f.modalidad.filter((m) => filterOptions.modalidades.includes(m)),
        campana: f.campana.filter((c) => filterOptions.campanas.includes(c)),
        grupo: f.grupo.filter((g) => filterOptions.grupos.includes(g)),
      };
      if (
        next.semana.length === f.semana.length
        && next.segmento.length === f.segmento.length
        && next.modalidad.length === f.modalidad.length
        && next.campana.length === f.campana.length
        && next.grupo.length === f.grupo.length
      ) return f;
      return next;
    });
  }, [filterOptions.semanas.join('|'), filterOptions.segmentos.join('|'), filterOptions.modalidades.join('|'), filterOptions.campanas.join('|'), filterOptions.grupos.join('|')]);

  // Datos filtrados en caliente con normalización exacta
  const filteredData = useMemo(() => {
    const isCampanaFiltered = !isFilterAll(filters.campana);

    return cohortsWithTrainer.filter(d => {
      if (!isFilterAll(filters.formador) && !filters.formador.includes(d.trainerKey)) return false;
      // Excluir grupos cancelados o inactivos (por estado o área/origen)
      if (d.is_cancelado) return false;
      const stNorm = norm(d.estado);
      const areaNorm = norm(d.area_traslado);
      if (stNorm.includes('CANCEL') || stNorm.includes('ANULAD') || stNorm.includes('INACT')) return false;
      if (areaNorm.includes('CANCEL') || areaNorm.includes('ANULAD')) return false;

      // Filtro Periodo (PERIODO INGRESO OP)
      const cleanP = resolvePeriodoIngreso(d) || getGrupoPeriodo(d);
      if (cleanP && cleanP < MIN_PERIODO_CORTE) return false;

      if (!isFilterAll(filters.periodo) && !filters.periodo.includes(String(cleanP || '').trim())) {
        return false;
      }
      // Filtro Semana (Normalización estricta numérica / SEM XX)
      if (!isFilterAll(filters.semana)) {
        const semNorm = normSem(d.semana);
        if (!filters.semana.some((s) => normSem(s) === semNorm)) {
          return false;
        }
      }
      // Filtro Segmento (Normalizado robusto)
      const segNorm = normalizeSegmento(d.segmento, d.campana);
      if (!isFilterAll(filters.segmento) && !filters.segmento.some((s) => norm(segNorm) === norm(s))) {
        return false;
      }
      if (!isFilterAll(filters.modalidad) && !filters.modalidad.includes(normModalidad(d.modalidad))) {
        return false;
      }
      // Filtro Estado del Grupo (EN CURSO vs PROYECCIÓN vs CERRADO reactivo)
      if (!isFilterAll(filters.estado)) {
        const wantsActivo = filters.estado.some((e) => ['EN CURSO', 'ACTIVO'].includes(norm(e)));
        const wantsCerrado = filters.estado.some((e) => norm(e) === 'CERRADO');
        const wantsProyectado = filters.estado.some((e) => norm(e).includes('PROYEC') || norm(e).includes('PLANIF'));

        const isAct = isGrupoActivo(d);
        const isCer = isGrupoCerrado(d);
        const isProy = isCampanaProyectada(d);

        let matchesEstado = false;
        if (wantsActivo && isAct) matchesEstado = true;
        if (wantsCerrado && isCer) matchesEstado = true;
        if (wantsProyectado && isProy) matchesEstado = true;
        if (!matchesEstado && !filters.estado.some((e) => norm(d.estado) === norm(e))) {
          return false;
        }
      } else {
        // En 'Todos', asegurar que no se incluyan grupos cancelados o inactivos
        if (!isGrupoActivo(d) && !isGrupoCerrado(d) && !isCampanaProyectada(d)) return false;
      }
      // Filtro Campaña
      if (isCampanaFiltered && !filters.campana.some((c) => norm(c) === norm(d.campana))) {
        return false;
      }
      // Filtro Grupo / GPE — verifica contra ambas claves posibles
      if (!isFilterAll(filters.grupo)) {
        const grupoNorm = norm(d.grupo_codigo || d.codigo);
        if (!filters.grupo.some((g) => grupoNorm === norm(g))) {
          return false;
        }
      }
      // Búsqueda en texto libre
      if (searchQuery) {
        const q = searchQuery.trim().toLowerCase();
        const matchDoc = String(d.grupo_codigo || '').toLowerCase().includes(q) ||
          String(d.campana || '').toLowerCase().includes(q) ||
          String(d.formador || '').toLowerCase().includes(q) ||
          String(d.estado || '').toLowerCase().includes(q) ||
          String(segNorm).toLowerCase().includes(q);
        if (!matchDoc) return false;
      }
      return true;
    });
  }, [cohortsWithTrainer, filters, searchQuery, showAllPeriodos]);

  // Base sin restricción de MIN_PERIODO_CORTE para vistas Evolutivo y Ranking Formadores (cubre desde 202607)
  const evolutiveBaseData = useMemo(() => {
    const isCampanaFiltered = !isFilterAll(filters.campana);

    return cohortsWithTrainer.filter(d => {
      if (!isFilterAll(filters.formador) && !filters.formador.includes(d.trainerKey)) return false;
      if (d.is_cancelado) return false;
      const stNorm = norm(d.estado);
      const areaNorm = norm(d.area_traslado);
      if (stNorm.includes('CANCEL') || stNorm.includes('ANULAD') || stNorm.includes('INACT')) return false;
      if (areaNorm.includes('CANCEL') || areaNorm.includes('ANULAD')) return false;

      if (!isFilterAll(filters.semana)) {
        const semNorm = normSem(d.semana);
        if (!filters.semana.some((s) => normSem(s) === semNorm)) return false;
      }
      const segNorm = normalizeSegmento(d.segmento, d.campana);
      if (!isFilterAll(filters.segmento) && !filters.segmento.some((s) => norm(segNorm) === norm(s))) return false;
      if (!isFilterAll(filters.modalidad) && !filters.modalidad.includes(normModalidad(d.modalidad))) return false;

      if (!isFilterAll(filters.estado)) {
        const wantsActivo = filters.estado.some((e) => ['EN CURSO', 'ACTIVO'].includes(norm(e)));
        const wantsCerrado = filters.estado.some((e) => norm(e) === 'CERRADO');
        const wantsProyectado = filters.estado.some((e) => norm(e).includes('PROYEC') || norm(e).includes('PLANIF'));
        const isAct = isGrupoActivo(d);
        const isCer = isGrupoCerrado(d);
        const isProy = isCampanaProyectada(d);
        let matchesEstado = false;
        if (wantsActivo && isAct) matchesEstado = true;
        if (wantsCerrado && isCer) matchesEstado = true;
        if (wantsProyectado && isProy) matchesEstado = true;
        if (!matchesEstado && !filters.estado.some((e) => norm(d.estado) === norm(e))) return false;
      } else {
        if (!isGrupoActivo(d) && !isGrupoCerrado(d) && !isCampanaProyectada(d)) return false;
      }

      if (isCampanaFiltered && !filters.campana.some((c) => norm(c) === norm(d.campana))) return false;
      if (!isFilterAll(filters.grupo)) {
        const grupoNorm = norm(d.grupo_codigo || d.codigo);
        if (!filters.grupo.some((g) => grupoNorm === norm(g))) return false;
      }
      if (searchQuery) {
        const q = searchQuery.trim().toLowerCase();
        const matchDoc = String(d.grupo_codigo || '').toLowerCase().includes(q) ||
          String(d.campana || '').toLowerCase().includes(q) ||
          String(d.formador || '').toLowerCase().includes(q) ||
          String(d.estado || '').toLowerCase().includes(q) ||
          String(segNorm).toLowerCase().includes(q);
        if (!matchDoc) return false;
      }
      return true;
    });
  }, [cohortsWithTrainer, filters, searchQuery]);

  // Totales Scorecard
  // Totales Scorecard
  const kpis = useMemo(() => {
    // Consolidar documentos únicos con I-OP a través de todos los grupos filtrados
    const uniqueIopMap = new Map();
    const iopDocsConDia1 = new Set();
    let iopSinDetalleConDia1 = 0;
    filteredData.forEach(curr => {
      const participaDia1 = !isGrupoCapacitacion(curr);
      const docsIop = curr.docs_iop_detalle || [];
      if (participaDia1 && !docsIop.some(item => String(item.documento || '').trim())) {
        iopSinDetalleConDia1 += Number(curr.ingresos_iop) || 0;
      }
      docsIop.forEach(item => {
        const doc = String(item.documento || '').trim().toUpperCase();
        if (!doc) return;
        if (participaDia1) iopDocsConDia1.add(doc);
        if (!uniqueIopMap.has(doc)) {
          uniqueIopMap.set(doc, item);
        } else {
          const prev = uniqueIopMap.get(doc);
          if (item.fecha_iop && (!prev.fecha_iop || item.fecha_iop > prev.fecha_iop)) {
            uniqueIopMap.set(doc, item);
          }
        }
      });
    });

    const hasDetailedIop = uniqueIopMap.size > 0;
    const uniqueIopCount = uniqueIopMap.size;
    const uniqueIopFtes = Array.from(uniqueIopMap.values()).reduce((sum, item) => {
      const w = Number(item.fte);
      return sum + (Number.isFinite(w) && w > 0 ? w : 1.0);
    }, 0);

    const totals = filteredData.reduce((acc, curr) => {
      const isCap = isGrupoCapacitacion(curr);

      // Requerimiento solicitado ponderado consistente (solo reclutamiento)
      acc.rq_solicitado += getGrupoRq(curr);

      // Grupos no excluidos suman a Nómina Reclutada, Día 1 y Activos
      if (!isCap) {
        acc.total_nomina += (curr.total_nomina || 0);
        acc.asistio_dia1 += (curr.asistio_dia1 || 0);
        acc.activos_ojt += (curr.activos_ojt || 0);
        acc.activos_actuales += resolveActivosActuales(curr);
      }
      // Las bajas de formación y OJT siempre suman
      acc.desertores_ct += (curr.desertores_ct || 0);
      acc.desertores_ojt += (curr.desertores_ojt || 0);

      // Los ingresos a operación (Pases I-OP) SÍ suman para TODOS los grupos (incluidos los de capacitación)
      acc.raw_ingresos_iop += (curr.ingresos_iop || 0);
      acc.raw_ingresos_iop_ftes += (curr.ingresos_iop_ftes !== undefined ? Number(curr.ingresos_iop_ftes) : Number(curr.ingresos_iop || 0));
      return acc;
    }, {
      rq_solicitado: 0,
      total_nomina: 0,
      asistio_dia1: 0,
      activos_ojt: 0,
      desertores_ct: 0,
      desertores_ojt: 0,
      raw_ingresos_iop: 0,
      raw_ingresos_iop_ftes: 0,
      activos_actuales: 0
    });

    return {
      ...totals,
      ingresosIopConDia1: iopDocsConDia1.size + iopSinDetalleConDia1,
      ingresos_iop: hasDetailedIop ? uniqueIopCount : totals.raw_ingresos_iop,
      ingresos_iop_ftes: hasDetailedIop ? uniqueIopFtes : totals.raw_ingresos_iop_ftes,
      uniqueIopMap
    };
  }, [filteredData]);

  // Desglose por Segmento (Tabla y Gráficos)
  const segmentData = useMemo(() => {
    const segMap = {
      'CLARO PERU': { segmento: 'CLARO PERU', rq: 0, reclutados: 0, d1: 0, ojt: 0, iop: 0, iopFtes: 0, grupos: 0, desertores_ct: 0, desertores_ojt: 0, activos_actuales: 0, iopDocs: new Map() },
      'CLARO PERU RETENCIONES': { segmento: 'CLARO PERU RETENCIONES', rq: 0, reclutados: 0, d1: 0, ojt: 0, iop: 0, iopFtes: 0, grupos: 0, desertores_ct: 0, desertores_ojt: 0, activos_actuales: 0, iopDocs: new Map() },
      'CLARO PERU OUT': { segmento: 'CLARO PERU OUT', rq: 0, reclutados: 0, d1: 0, ojt: 0, iop: 0, iopFtes: 0, grupos: 0, desertores_ct: 0, desertores_ojt: 0, activos_actuales: 0, iopDocs: new Map() },
      'CLARO CHILE': { segmento: 'CLARO CHILE', rq: 0, reclutados: 0, d1: 0, ojt: 0, iop: 0, iopFtes: 0, grupos: 0, desertores_ct: 0, desertores_ojt: 0, activos_actuales: 0, iopDocs: new Map() },
      'LIPIGAS': { segmento: 'LIPIGAS', rq: 0, reclutados: 0, d1: 0, ojt: 0, iop: 0, iopFtes: 0, grupos: 0, desertores_ct: 0, desertores_ojt: 0, activos_actuales: 0, iopDocs: new Map() }
    };

    filteredData.forEach(d => {
      const segKey = normalizeSegmento(d.segmento, d.campana);
      const target = segMap[segKey] || (segMap[segKey] = { segmento: segKey, rq: 0, reclutados: 0, d1: 0, ojt: 0, iop: 0, iopFtes: 0, grupos: 0, desertores_ct: 0, desertores_ojt: 0, activos_actuales: 0, iopDocs: new Map() });
      const isCap = isGrupoCapacitacion(d);

      target.rq += getGrupoRq(d);
      if (!isCap) {
        target.reclutados += (d.total_nomina || 0);
        target.d1 += (d.asistio_dia1 || 0);
        target.ojt += (d.activos_ojt || 0);
        target.activos_actuales += resolveActivosActuales(d);
      }
      target.desertores_ct += (d.desertores_ct || 0);
      target.desertores_ojt += (d.desertores_ojt || 0);
      target.grupos += 1;

      // Registrar docs únicos por segmento
      if (d.docs_iop_detalle && d.docs_iop_detalle.length > 0) {
        d.docs_iop_detalle.forEach(item => {
          const doc = String(item.documento || '').trim().toUpperCase();
          if (doc && !target.iopDocs.has(doc)) {
            target.iopDocs.set(doc, item);
          }
        });
      } else {
        target.iop += (d.ingresos_iop || 0);
        target.iopFtes += (d.ingresos_iop_ftes !== undefined ? Number(d.ingresos_iop_ftes) : Number(d.ingresos_iop || 0));
      }
    });

    return Object.values(segMap).map(s => {
      if (s.iopDocs.size > 0) {
        s.iop = s.iopDocs.size;
        s.iopFtes = Array.from(s.iopDocs.values()).reduce((sum, it) => sum + (Number(it.fte) || 1.0), 0);
      }
      const convD1 = s.reclutados > 0 ? ((s.d1 / s.reclutados) * 100) : 0;
      const retOjt = s.d1 > 0 ? ((s.ojt / s.d1) * 100) : 0;
      const convIop = s.d1 > 0 ? ((s.iop / s.d1) * 100) : 0;
      const cumplRq = s.rq > 0 ? ((s.iopFtes / s.rq) * 100) : 0;
      
      // Alineado con kpiFormadoresAnalytics: suma directa sin Math.max
      const desertores = (s.desertores_ct || 0) + (s.desertores_ojt || 0);
      const pctDesercion = s.d1 > 0 ? ((desertores / s.d1) * 100) : 0;
      const enTransito = Math.max(0, s.ojt);

      return {
        ...s,
        convD1: parseFloat(convD1.toFixed(1)),
        retOjt: parseFloat(retOjt.toFixed(1)),
        convIop: parseFloat(convIop.toFixed(1)),
        cumplRq: parseFloat(cumplRq.toFixed(1)),
        pctDesercion: parseFloat(pctDesercion.toFixed(2)),
        desertores,
        enTransito,
        fill: SEGMENTO_COLORS[s.segmento] || '#00E5FF'
      };
    });
  }, [filteredData]);

  // Porcentajes de conversión entre etapas
  const kpiPercentages = useMemo(() => {
    const total = kpis.total_nomina || 0;
    const d1 = kpis.asistio_dia1 || 0;
    const ojt = kpis.activos_ojt || 0;
    const desertoresOjt = kpis.desertores_ojt || 0;
    const iop = kpis.ingresos_iop || 0;
    const iopFtes = kpis.ingresos_iop_ftes || 0;
    const rq = kpis.rq_solicitado || 0;
    const qIniciaOjt = Math.min(d1, Math.max(ojt + iop + desertoresOjt, d1 - (kpis.desertores_ct || 0)));
    const ojt_transito = segmentData.reduce((acc, s) => acc + s.enTransito, 0);

    return {
      d1_vs_nomina: total > 0 ? ((d1 / total) * 100).toFixed(1) : '0.0',
      ojt_vs_d1: d1 > 0 ? ((qIniciaOjt / d1) * 100).toFixed(1) : '0.0',
      iop_vs_d1: d1 > 0 ? ((iop / d1) * 100).toFixed(1) : '0.0',
      iop_vs_nomina: total > 0 ? ((iop / total) * 100).toFixed(1) : '0.0',
      iop_vs_ojt: qIniciaOjt > 0 ? ((iop / qIniciaOjt) * 100).toFixed(1) : '0.0',
      cumplimiento_rq: rq > 0 ? ((iopFtes / rq) * 100).toFixed(1) : '0.0',
      ojt_transito,
      qIniciaOjt
    };
  }, [kpis, segmentData]);

  // ── 1. KPI SUPERIOR: CANTIDAD DE GRUPOS / COHORTES ──
  const kpiGrupos = useMemo(() => {
    const total = filteredData.length;
    const gruposConOjt = filteredData.filter(d => (d.activos_ojt || 0) > 0).length;
    const formadoresUnicos = new Set(filteredData.map(d => d.formador).filter(Boolean)).size;
    const segmentosUnicos = new Set(filteredData.map(d => normalizeSegmento(d.segmento, d.campana)).filter(Boolean)).size;

    return {
      total,
      gruposConOjt,
      formadoresUnicos,
      segmentosUnicos
    };
  }, [filteredData]);

  // ── 2. KPI SUPERIOR: AGING / ANTIGÜEDAD EN TRÁNSITO ──
  const kpiAging = useMemo(() => {
    let sumDays = 0;
    let countAsesores = 0;
    let countEstancados = 0; // > 15 días en OJT sin graduar

    filteredData.forEach(d => {
      // 1. Cálculo a nivel individual de cada asesor en OJT / Tránsito
      if (d.asesores_ojt_detalle && d.asesores_ojt_detalle.length > 0) {
        d.asesores_ojt_detalle.forEach(asesor => {
          const days = Number(asesor.dias_ojt);
          if (!isNaN(days) && days > 0) {
            sumDays += days;
            countAsesores++;
            // Caso estancado: más de 15 días en OJT sin graduar a I-OP
            if (days > 15 && asesor.is_activo_ojt) {
              countEstancados++;
            }
          }
        });
      } else {
        // Fallback en caso no haya detalle individual en memoria para este grupo
        const transitoEnGrupo = Math.max(0, d.activos_ojt || 0);
        if (transitoEnGrupo > 0) {
          let diffDays = 0;
          if (d.fecha_inicio_ojt && d.fecha_inicio_ojt !== 'No definida') {
            const f = new Date(d.fecha_inicio_ojt);
            if (!isNaN(f.getTime())) {
              diffDays = Math.max(1, Math.floor((Date.now() - f.getTime()) / (1000 * 60 * 60 * 24)));
            }
          } else if (d.ultima_fecha_asistencia && d.ultima_fecha_asistencia !== '-') {
            diffDays = 5;
          }
          if (diffDays > 0) {
            sumDays += diffDays * transitoEnGrupo;
            countAsesores += transitoEnGrupo;
            if (diffDays > 15 && !d.is_cerrado) {
              countEstancados += transitoEnGrupo;
            }
          }
        }
      }
    });

    const avgDays = countAsesores > 0 ? (sumDays / countAsesores).toFixed(1) : '0.0';
    const totalTransito = segmentData.reduce((acc, s) => acc + s.enTransito, 0);

    return {
      avgDays,
      totalTransito: countAsesores > 0 ? countAsesores : totalTransito,
      countEstancados,
      hasAlert: countEstancados > 0
    };
  }, [filteredData, segmentData]);

  // ── 4. KPI SUPERIOR: PROYECCIÓN DE CIERRE DE MES (RUN-RATE CALIBRADO POR DOCS ÚNICOS) ──
  const kpiProyeccion = useMemo(() => {
    const today = new Date();
    const currentDay = today.getDate(); // 1 a 31
    const currentMonth = today.getMonth(); // 0 a 11
    const currentYear = today.getFullYear();

    const rqTotal = kpis.rq_solicitado || 0;

    // Detectar si el filtro es granular (Semana puntual, Campaña puntual, Grupo puntual o Estado Cerrado)
    const isGranularFilter = !isFilterAll(filters.semana) || !isFilterAll(filters.grupo) || !isFilterAll(filters.campana) || !isFilterAll(filters.modalidad) || filters.estado.some((e) => norm(e) === 'CERRADO');
    const allClosed = filteredData.length > 0 && filteredData.every(d => d.is_cerrado);

    // Detectar si el periodo seleccionado es un mes pasado/cerrado
    const pStr = filters.periodo.length === 1 ? String(filters.periodo[0] || '').trim() : '';
    const pMatch = pStr.match(/(\d{4})[-_/\s]?(\d{2})/);
    const filterYear = pMatch ? parseInt(pMatch[1], 10) : null;
    const filterMonth = pMatch ? parseInt(pMatch[2], 10) - 1 : null; // 0-indexed

    let totalDaysInMonth = 30;
    let diasTranscurridos = 30;
    let isPeriodoCerrado = false;

    if (filterYear !== null && filterMonth !== null) {
      totalDaysInMonth = new Date(filterYear, filterMonth + 1, 0).getDate();
      if (filterYear < currentYear || (filterYear === currentYear && filterMonth < currentMonth)) {
        isPeriodoCerrado = true;
        diasTranscurridos = totalDaysInMonth;
      } else if (filterYear === currentYear && filterMonth === currentMonth) {
        diasTranscurridos = Math.max(1, Math.min(totalDaysInMonth, currentDay));
      } else {
        diasTranscurridos = 1;
      }
    } else {
      totalDaysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
      diasTranscurridos = Math.max(1, Math.min(totalDaysInMonth, currentDay));
    }

    // Extraer documentos únicos de I-OP
    const uniqueDocsList = kpis.uniqueIopMap ? Array.from(kpis.uniqueIopMap.values()) : [];
    
    // Mes actual en formato YYYY-MM y YYYYMM
    const currentYearMonthPrefix = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    const currentPeriodoDigits = `${currentYear}${String(currentMonth + 1).padStart(2, '0')}`;

    let docsMesActual = [];
    if (isFilterAll(filters.periodo)) {
      docsMesActual = uniqueDocsList.filter(item => {
        if (item.fecha_iop) {
          return item.fecha_iop.startsWith(currentYearMonthPrefix);
        }
        const pDigits = String(item.periodo || '').replace(/\D/g, '');
        return pDigits === currentPeriodoDigits;
      });
      if (docsMesActual.length === 0) {
        docsMesActual = uniqueDocsList;
      }
    } else {
      docsMesActual = uniqueDocsList;
    }

    // Cantidad real de documentos únicos ingresados a operación en el periodo
    const iopActual = docsMesActual.length > 0 ? docsMesActual.length : (kpis.ingresos_iop || 0);
    const iopActualFtes = docsMesActual.length > 0 
      ? docsMesActual.reduce((sum, it) => {
          const w = Number(it.fte);
          return sum + (Number.isFinite(w) && w > 0 ? w : 1.0);
        }, 0)
      : (kpis.ingresos_iop_ftes || iopActual);

    // Proyección en FTEs (Full Time Equivalent):
    // REGLA CLAVE: En filtros granulares (Semana, Grupo, Campaña puntual o Cerrados), NO se extrapola a 30 días.
    let iopProyectadoFtes = 0;
    let iopProyectado = 0;
    if (isGranularFilter || allClosed || isPeriodoCerrado || diasTranscurridos >= totalDaysInMonth) {
      iopProyectadoFtes = iopActualFtes;
      iopProyectado = iopActual;
    } else {
      const ritmoDiarioFtes = iopActualFtes / diasTranscurridos;
      iopProyectadoFtes = Number((ritmoDiarioFtes * totalDaysInMonth).toFixed(1));
      
      const ritmoDiario = iopActual / diasTranscurridos;
      iopProyectado = Math.round(ritmoDiario * totalDaysInMonth);
    }

    // Porcentaje de cobertura frente al RQ solicitado (FTEs vs FTEs)
    const pctProyeccion = rqTotal > 0 ? ((iopProyectadoFtes / rqTotal) * 100).toFixed(1) : (iopActualFtes > 0 ? '100.0' : '0.0');
    const brechaFtes = Math.max(0, Number((rqTotal - iopProyectadoFtes).toFixed(1)));

    return {
      iopActual,
      iopActualFtes,
      iopProyectado,
      iopProyectadoFtes,
      pctProyeccion,
      diasTranscurridos,
      totalDaysInMonth,
      brechaFtes,
      isGranularFilter: isGranularFilter || allClosed,
      isCloseToTarget: parseFloat(pctProyeccion) >= 80
    };
  }, [kpis, filters.periodo, filters.semana, filters.grupo, filters.campana, filters.modalidad, filters.estado, filteredData]);

  // ── 3. KPI SUPERIOR: RIESGO DE COBERTURA (BRECHA FTE REAL vs RQ) ──
  const kpiAlertas = useMemo(() => {
    const metaRq = kpis.rq_solicitado || 0;

    // Siempre FTEs reales de I-OP.
    // La proyección a cierre de mes vive en el KPI 4 (run-rate).
    // Filtrar solo por periodo (mes abierto) NO debe inflar la brecha con ritmo×30.
    const iopFtesEvaluado = Number(
      kpis.ingresos_iop_ftes ?? kpiProyeccion?.iopActualFtes ?? 0
    ) || 0;
    
    // Brecha de FTEs en Riesgo frente a la Meta solicitada (FTEs vs FTEs)
    const brechaFtes = Math.max(0, Number((metaRq - iopFtesEvaluado).toFixed(2)));
    const superavitFtes = Math.max(0, Number((iopFtesEvaluado - metaRq).toFixed(2)));
    const pctCumplimiento = metaRq > 0 ? (iopFtesEvaluado / metaRq) * 100 : (iopFtesEvaluado > 0 ? 100 : 100);
    const hasBrecha = brechaFtes > 0.05;

    // Segmentos bajo meta (< 70% de cumplimiento RQ)
    const segBajoMeta = segmentData.filter(s => s.rq > 0 && s.cumplRq < 70);
    const countSegBajoMeta = segBajoMeta.length;

    // Formadores en fuga crítica (> 35% deserción real sobre alumnos que iniciaron D1 con muestra representativa >= 6)
    // Se calcula usando las métricas reales y validadas por cohorte protegiendo a quienes graduaron a I-OP o siguen activos
    const formMap = new Map();
    filteredData.forEach(g => {
      if (!isFormadorValido(g.formador || g.formador_nombre)) return;
      const formador = String(g.formador || g.formador_nombre).trim().toUpperCase();
      if (!formMap.has(formador)) {
        formMap.set(formador, { formador, campana: g.campana, d1: 0, desertores: 0 });
      }
      const entry = formMap.get(formador);
      const d1 = Number(g.asistio_dia1) || 0;
      const iop = Number(g.ingresos_iop) || 0;
      const totalActivos = (Number(g.activos_actuales) || 0) + (Number(g.activos_ojt) || 0);
      const desertoresReg = (Number(g.desertores_ct) || 0) + (Number(g.desertores_ojt) || 0);
      const desertores = Math.max(desertoresReg, Math.max(0, d1 - totalActivos - iop));

      entry.d1 += d1;
      entry.desertores += desertores;
      if (!entry.campana && g.campana) entry.campana = g.campana;
    });

    const formadoresCriticosList = [];
    formMap.forEach((entry, fName) => {
      if (entry.d1 >= 6) {
        const pct = (entry.desertores / entry.d1) * 100;
        if (pct > 35) {
          formadoresCriticosList.push({
            formador: fName,
            campana: entry.campana || 'Sin Campaña',
            totalAlumnos: entry.d1,
            bajas: entry.desertores,
            pctDesercion: parseFloat(pct.toFixed(1))
          });
        }
      }
    });

    formadoresCriticosList.sort((a, b) => b.pctDesercion - a.pctDesercion);
    const countFormadoresCriticos = formadoresCriticosList.length;

    // Clasificación ejecutiva calibrada:
    // CUBIERTO si no hay requerimiento o cobertura >= 95% o brecha mínima
    const isCritico = metaRq > 0 && (pctCumplimiento < 80 || (brechaFtes > 25 && pctCumplimiento < 90) || countSegBajoMeta >= 2);
    const isObservado = !isCritico && metaRq > 0 && ((pctCumplimiento < 95 && brechaFtes > 5) || countSegBajoMeta > 0);

    return {
      brechaFtes,
      superavitFtes,
      hasBrecha,
      pctCumplimiento: parseFloat(pctCumplimiento.toFixed(1)),
      countSegBajoMeta,
      countFormadoresCriticos,
      formadoresCriticosList,
      estadoSemaforo: metaRq === 0 ? 'CUBIERTO' : (isCritico ? 'CRÍTICO' : (isObservado ? 'PRECAUCIÓN' : 'CUBIERTO')),
      isHealthy: metaRq === 0 || (!isCritico && !isObservado)
    };
  }, [segmentData, filteredData, kpis, kpiProyeccion]);

  // Datos para Embudo Lineal Calibrado
  const funnelData = useMemo(() => {
    const qIniciaOjt = kpiPercentages.qIniciaOjt || ((kpis.activos_ojt || 0) + (kpis.ingresos_iop || 0) + (kpis.desertores_ojt || 0));
    const dropD1 = (100 - parseFloat(kpiPercentages.d1_vs_nomina)).toFixed(1);
    const dropOjt = (100 - parseFloat(kpiPercentages.ojt_vs_d1)).toFixed(1);
    const dropIop = (100 - parseFloat(kpiPercentages.iop_vs_ojt)).toFixed(1);

    return [
      {
        etapa: '1. Reclutados',
        nombre: 'Nómina Reclutada',
        valor: kpis.total_nomina,
        pct: 'Sourcing Reclut.',
        drop: '-',
        fill: '#38BDF8',
        isSourcing: true
      },
      {
        etapa: '2. Inicio D1',
        nombre: 'Inicio Formación (Día 1)',
        valor: kpis.asistio_dia1,
        pct: '100% Base Capa.',
        drop: `${dropD1}% no-show reclut.`,
        fill: '#818CF8'
      },
      {
        etapa: '3. Pase a OJT',
        nombre: 'Pase a OJT / Nesting',
        valor: qIniciaOjt,
        pct: `${kpiPercentages.ojt_vs_d1}% vs D1`,
        drop: `${dropOjt}% caída aula`,
        fill: '#2DD4BF'
      },
      {
        etapa: '4. Pases I-OP',
        nombre: 'Pase a Operación',
        valor: kpis.ingresos_iop,
        pct: `${kpiPercentages.iop_vs_d1}% Conversión vs D1`,
        drop: `${dropIop}% caída OJT`,
        fill: '#FBBF24'
      }
    ];
  }, [kpis, kpiPercentages]);

  // ── 5. DATOS PARA GAUGE Y RANKINGS ESTILO POWERBI ──
  const executiveGaugesData = useMemo(() => {
    const total = kpis.total_nomina || 0;
    const d1 = kpis.asistio_dia1 || 0;
    const rq = kpis.rq_solicitado || 0;
    const iop = kpis.ingresos_iop || 0;
    const iopFtes = kpis.ingresos_iop_ftes || 0;
    const ojt = kpis.activos_ojt || 0;
    const desertoresCt = kpis.desertores_ct || 0;
    const desertoresOjt = kpis.desertores_ojt || 0;
    const activosActuales = kpis.activos_actuales || 0;
    
    // 1. Deserción Global de Capacitación (Regla A: Tasa directa Bajas Totales / Base Día 1)
    // Bajas Totales = Bajas Aula (CT) + Bajas OJT (Piso)
    const desertoresTotal = desertoresCt + desertoresOjt;
    const pctDesercionGlobal = d1 > 0 ? (desertoresTotal / d1) * 100 : 0;

    // 2. Deserción CT (Aula): mismo flujo que el resumen WhatsApp.
    // Numerador = bajas formación (sigla B) antes de OJT. Denominador = Q Día 1.
    // Faltas (FI/FJ) y Baja Día 1 (reclutamiento) no entran.
    const pctDesercionCT = d1 > 0 ? (desertoresCt / d1) * 100 : 0;

    // 3. Dotación en FTEs reales según la condición laboral de cada I-OP.
    // No usar proyección de cierre ni reconstruir desde % redondeado (eso fabricaba decimales como 391,4).
    const pctDotacion = rq > 0 ? (iopFtes / rq) * 100 : (iopFtes > 0 ? 100 : 0);

    // 4. Deserción OJT: bajas con fecha >= fecha_inicio_ojt / personas que pisaron OJT.
    // activos_ojt ya excluye I-OP, así que no se suma el graduado dos veces.
    const iopConDia1 = kpis.ingresosIopConDia1;
    const qIniciaOjt = Math.min(d1, Math.max(ojt + iopConDia1 + desertoresOjt, d1 - desertoresCt));
    const pctDesercionOJT = qIniciaOjt > 0 ? Math.min(100, (desertoresOjt / qIniciaOjt) * 100) : 0;

    const formatNum = (n) => {
      const num = Number(n) || 0;
      if (num >= 1000) return `${(num / 1000).toFixed(2).replace('.', ',')} mil`;
      return num.toLocaleString('es-PE');
    };

    const formatFte = (n) => {
      const num = Number(n) || 0;
      return num.toLocaleString('es-PE', { maximumFractionDigits: 2 });
    };

    const brechaFtes = Math.max(0, Number((rq - iopFtes).toFixed(2)));
    const superavitFtes = Math.max(0, Number((iopFtes - rq).toFixed(2)));

    return {
      desercionGlobal: {
        value: pctDesercionGlobal,
        metrics: [
          { label: 'Base Día 1', value: `${d1.toLocaleString('es-PE')} pers.` },
          { label: 'Bajas Totales', value: `${desertoresTotal.toLocaleString('es-PE')} pers.` },
        ],
      },
      desercionCT: {
        value: pctDesercionCT,
        metrics: [
          { label: 'Base Día 1', value: `${d1.toLocaleString('es-PE')} pers.` },
          { label: 'Bajas Aula (CT)', value: `${desertoresCt.toLocaleString('es-PE')} pers.` },
          { label: 'Pases a OJT', value: `${qIniciaOjt.toLocaleString('es-PE')} pers.` },
        ],
      },
      dotacion: {
        value: pctDotacion,
        metrics: [
          { label: 'Meta Solicitada (RQ)', value: `${formatFte(rq)} FTEs` },
          { label: 'Pases I-OP Reales', value: `${formatFte(iopFtes)} FTEs (${iop} pers.)` },
          {
            label: 'Brecha Real',
            value: `${brechaFtes > 0 ? `-${formatFte(brechaFtes)}` : `+${formatFte(superavitFtes)}`} FTEs`,
            highlight: brechaFtes > 0 ? 'critical' : 'healthy'
          },
        ],
      },
      desercionOJT: {
        value: pctDesercionOJT,
        metrics: [
          { label: 'En Tránsito OJT', value: `${ojt.toLocaleString('es-PE')} pers.` },
          { label: 'Graduados I-OP', value: `${iopConDia1.toLocaleString('es-PE')} pers.` },
          { label: 'Bajas en OJT', value: `${desertoresOjt.toLocaleString('es-PE')} pers.` },
        ],
      }
    };
  }, [kpis]);

  const formadoresRankingList = useMemo(() => {
    const map = new Map();
    filteredData.forEach(g => {
      if (!isFormadorValido(g.formador || g.formador_nombre)) return;
      const fName = String(g.formador || g.formador_nombre).trim().toUpperCase();
      if (!map.has(fName)) {
        map.set(fName, {
          nombre: fName,
          rq: 0,
          d1: 0,
          iop: 0,
          iopFtes: 0,
          activosOjt: 0,
          desertores: 0
        });
      }
      const item = map.get(fName);
      item.rq += getGrupoRq(g);
      item.d1 += Number(g.asistio_dia1) || 0;
      item.iop += Number(g.ingresos_iop) || 0;
      item.iopFtes += Number(g.ingresos_iop_ftes !== undefined ? g.ingresos_iop_ftes : g.ingresos_iop) || 0;
      item.activosOjt += Number(g.activos_ojt) || 0;
      
      // Usar directamente desertores_ct + desertores_ojt (alineado con kpiFormadoresAnalytics)
      // El Math.max anterior inflaba cuando activos_actuales era inconsistente
      const desert = (g.desertores_ct || 0) + (g.desertores_ojt || 0);
      item.desertores += desert;
    });

    return Array.from(map.values()).map(f => {
      const pctDot = f.rq > 0 ? (f.iopFtes / f.rq) * 100 : (f.iopFtes > 0 ? 100 : 0);
      const pctDes = f.d1 > 0 ? (f.desertores / f.d1) * 100 : 0;
      return {
        ...f,
        pctDotacion: parseFloat(pctDot.toFixed(2)),
        pctDesercion: parseFloat(pctDes.toFixed(2))
      };
    });
  }, [filteredData]);

  const modalidadRankingList = useMemo(() => {
    const map = {
      PRESENCIAL: { nombre: 'PRESENCIAL', rq: 0, d1: 0, iop: 0, iopFtes: 0, desertores: 0 },
      REMOTO: { nombre: 'REMOTO', rq: 0, d1: 0, iop: 0, iopFtes: 0, desertores: 0 }
    };

    filteredData.forEach(g => {
      const mod = String(g.modalidad || '').toUpperCase().includes('REM') ? 'REMOTO' : 'PRESENCIAL';
      const target = map[mod];
      target.rq += getGrupoRq(g);
      target.d1 += Number(g.asistio_dia1) || 0;
      target.iop += Number(g.ingresos_iop) || 0;
      target.iopFtes += Number(g.ingresos_iop_ftes !== undefined ? g.ingresos_iop_ftes : g.ingresos_iop) || 0;
      // Alineado con kpiFormadoresAnalytics: suma directa sin Math.max
      const desert = (g.desertores_ct || 0) + (g.desertores_ojt || 0);
      target.desertores += desert;
    });

    return Object.values(map).map(m => {
      const pctDot = m.rq > 0 ? (m.iopFtes / m.rq) * 100 : (m.iopFtes > 0 ? 100 : 0);
      const pctDes = m.d1 > 0 ? (m.desertores / m.d1) * 100 : 0;
      return {
        ...m,
        pctDotacion: parseFloat(pctDot.toFixed(2)),
        pctDesercion: parseFloat(pctDes.toFixed(2))
      };
    });
  }, [filteredData]);

  const activeRankingBars = useMemo(() => {
    let list = [];
    if (rankingTab === 'DOTACION_SEG') {
      list = segmentData.map(s => {
        const val = Number(s.cumplRq) || 0;
        return {
          label: s.segmento,
          value: val,
          displayVal: `${val.toFixed(2)} %`,
          isDesercion: false
        };
      }).sort((a, b) => b.value - a.value);
    } else if (rankingTab === 'DESERCION_SEG') {
      list = segmentData.map(s => {
        const val = Number(s.pctDesercion) || 0;
        return {
          label: s.segmento,
          value: val,
          displayVal: `${val.toFixed(2)} %`,
          isDesercion: true
        };
      }).sort((a, b) => b.value - a.value);
    } else if (rankingTab === 'DOTACION_FOR') {
      list = formadoresRankingList.map(f => {
        const val = Number(f.pctDotacion) || 0;
        return {
          label: f.nombre,
          value: val,
          displayVal: `${val.toFixed(2)} %`,
          isDesercion: false
        };
      }).sort((a, b) => b.value - a.value);
    } else {
      list = formadoresRankingList.map(f => {
        const val = Number(f.pctDesercion) || 0;
        return {
          label: f.nombre,
          value: val,
          displayVal: `${val.toFixed(2)} %`,
          isDesercion: true
        };
      }).sort((a, b) => b.value - a.value);
    }

    if (rankingFormadorFilter !== 'Todas') {
      list = list.filter(item => item.label.includes(rankingFormadorFilter));
    }
    return list;
  }, [rankingTab, segmentData, formadoresRankingList, rankingFormadorFilter]);

  // Exportar según la pestaña activa
  const handleExport = () => {
    const today = new Date().toISOString().slice(0, 10);

    if (activeTab === 'EVOLUTIVO') {
      const series = periodSeriesOutRef.current || [];
      const tableRows = desercionTableOutRef.current || [];
      if (tableRows.length > 0) {
        const exportDes = tableRows.map(r => ({
          'Campaña': r.campana,
          ...(r.gpe ? { 'Grupo / GPE': r.gpe, 'Periodo': r.periodo } : {}),
          'Base Día 1': r.dia1,
          'Desertores Teórica (CT)': r.desCt,
          'Desertores OJT': r.desOjt,
          'Total Desertores': r.desertores,
          '% Deserción Teórica': `${r.pctCT.toFixed(2)}%`,
          '% Deserción OJT': `${r.pctOJT.toFixed(2)}%`,
          '% Deserción Global': `${r.pctGlobal.toFixed(2)}%`,
        }));
        exportToExcel(exportDes, `Evolutivo_Desercion_${today}.xlsx`, 'Tipos Desercion');
      } else if (series.length > 0) {
        exportToExcel(series.map(s => ({
          'Periodo': s.periodo,
          'RQ FTE': s.rq,
          'I-OP FTE': s.iopFtes,
          '% Dotación': `${s.pctDotacion}%`,
          'Base Día 1': s.dia1,
          'Desertores CT': s.desCt,
          'Desertores OJT': s.desOjt,
          '% Deserción Global': `${s.pctDesercion}%`,
          '% Deserción CT': `${s.pctDesercionCT}%`,
          '% Deserción OJT': `${s.pctDesercionOJT}%`,
        })), `Evolutivo_Periodos_${today}.xlsx`, 'Evolutivo');
      }
      return;
    }

    if (activeTab === 'RANKING_FORMADORES') {
      const hm = heatmapExportOutRef.current;
      if (hm && hm.rows && hm.rows.length > 0) {
        const exportHm = hm.rows.map(r => {
          const obj = {
            'Formador': r.nombre,
            'Estado': r.estadoFormador,
            'Aulas': r.grupos,
          };
          hm.availablePeriods.forEach(p => {
            const v = r.periodCells[p];
            obj[p] = v !== null && v !== undefined ? `${v.toFixed(2)}%` : '—';
          });
          obj['Total'] = r.totalMetric !== null && r.totalMetric !== undefined ? `${r.totalMetric.toFixed(2)}%` : '—';
          return obj;
        });
        exportToExcel(exportHm, `Ranking_Formadores_${hm.heatmapMetric}_${today}.xlsx`, 'Ranking Formadores');
      }
      return;
    }

    if (filteredData.length === 0) return;
    const isMatrixExport = activeTab === 'MATRIZ_TABLA';
    const exportRows = filteredData.map(d => {
      const req = isMatrixExport ? capacityFteByCohort.get(getCohortKey(d)) ?? null : getGrupoRq(d);
      const nomVal = isMatrixExport ? getMatrizNomina(d) : d.total_nomina;
      const d1Val = isMatrixExport ? getMatrizDia1(d) : d.asistio_dia1;
      const actVal = isMatrixExport ? getMatrizActivosActuales(d) : resolveActivosActuales(d);
      const ojtVal = isMatrixExport ? getMatrizActivosOjt(d) : d.activos_ojt;
      const desertores = Math.max(0, (d1Val || 0) - (actVal || 0) - (d.ingresos_iop || 0));
      const iopFtes = d.ingresos_iop_ftes !== undefined ? Number(d.ingresos_iop_ftes) : Number(d.ingresos_iop || 0);
      const pctCumpl = req === null ? null : req > 0 ? `${Math.round((iopFtes / req) * 100)}%` : (iopFtes > 0 ? '100%' : '0%');

      return {
        'Periodo': d.periodo,
        'Semana': d.semana,
        'Área / Origen': d.area_traslado || 'S/A',
        'Estado': d.estado || (d.is_cerrado ? 'CERRADO' : 'EN CURSO'),
        'Formador': d.formador || 'Sin Asignar',
        'Último Registro': resolveUltimaFecha(d, lastAsistenciaMap),
        'Segmento': normalizeSegmento(d.segmento, d.campana),
        'Local / Sede': resolveSede(d, sedeNominaMap),
        'Campaña': d.campana,
        'Grupo (GPE)': d.grupo_codigo,
        'Fecha Inicio OJT': d.fecha_inicio_ojt,
        [isMatrixExport ? 'RQ (FTE)' : 'RQ Solicitado']: req,
        'Total Nómina': nomVal,
        'Asistió Día 1 (Efectivo)': d1Val,
        'Activos (Últ. Corte)': actVal,
        'Activos en OJT': ojtVal,
        'Pases I-OP (Personas)': d.ingresos_iop,
        'Pases I-OP (FTEs)': d.ingresos_iop_ftes !== undefined ? d.ingresos_iop_ftes : d.ingresos_iop,
        'Activos en Tránsito': Math.max(0, ojtVal || 0),
        'Desertores Formación': desertores,
        '% Cumplimiento RQ': pctCumpl
      };
    });
    exportToExcel(exportRows, `Resumen_Dotacion_Ejecutivo_${today}.xlsx`, 'Resumen Dotacion');
  };

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      {/* ── HEADER ── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-gradient-to-r from-[var(--surface)] via-[var(--surface)] to-cyan-950/20 px-4 py-4 rounded-2xl border border-cyan-500/15 shadow-lg shadow-black/25">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 shrink-0 rounded-xl bg-gradient-to-br from-cyan-500/25 to-indigo-500/20 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shadow-[0_0_20px_rgba(34,211,238,0.15)]">
            <Activity className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-black tracking-tight text-[var(--text-primary)]">
                Resumen Capacitación
              </h1>
              <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/25 font-bold uppercase tracking-wide">
                Dotación
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate" aria-live="polite">
              {loading ? 'Cargando cohortes…' : (
                <>Conversión, retención y cumplimiento · {filteredData.length} {filteredData.length === 1 ? 'cohorte' : 'cohortes'}</>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center flex-wrap rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/80 p-1 backdrop-blur-sm gap-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('DASHBOARD')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'DASHBOARD'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 shadow-[0_0_12px_rgba(34,211,238,0.12)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <PieIcon className="w-3.5 h-3.5" />
              Resumen
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('EVOLUTIVO')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'EVOLUTIVO'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 shadow-[0_0_12px_rgba(34,211,238,0.12)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              Evolutivo
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('RANKING_FORMADORES')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'RANKING_FORMADORES'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 shadow-[0_0_12px_rgba(34,211,238,0.12)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              Ranking Formadores
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('MATRIZ_TABLA')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'MATRIZ_TABLA'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 shadow-[0_0_12px_rgba(34,211,238,0.12)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              Matriz ({filteredData.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={loading || isRefreshing}
            className="p-2.5 rounded-xl bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-cyan-300 transition-colors"
            title="Refrescar datos"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-cyan-400' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleExport}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/30 text-xs font-bold transition-all shadow-sm shadow-emerald-900/20"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
        </div>
      </div>

      {/* ── FILTROS: primarios siempre visibles · secundarios en panel ── */}
      <div data-filter-bar className="bg-[var(--surface)] rounded-2xl border border-[var(--border-subtle)] shadow-md shadow-black/15">
        <div className="p-3.5 flex flex-wrap items-end gap-2.5">
          <MultiSelectFilter
            label="Periodo ingreso"
            allLabel="Todos los Periodos"
            options={filterOptions.periodos}
            values={filters.periodo}
            onChange={(periodo) => setFilters((f) => ({ ...f, periodo }))}
            extraHeader={
              <button
                type="button"
                onClick={() => setShowAllPeriodos((v) => !v)}
                className={`text-[9px] font-bold px-1.5 py-0.5 rounded transition-colors ${
                  showAllPeriodos
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)]'
                }`}
                title={showAllPeriodos ? 'Ocultar periodos proyectados lejanos' : 'Desbloquear periodos proyectados lejanos'}
              >
                {showAllPeriodos ? '★ Todos' : '+ Proyectados'}
              </button>
            }
          />

          <MultiSelectFilter
            label="Semana"
            allLabel="Todas las Semanas"
            options={filterOptions.semanas}
            values={filters.semana}
            onChange={(semana) => setFilters((f) => ({ ...f, semana }))}
          />

          <MultiSelectFilter
            label="Segmento"
            allLabel="Todos los Segmentos"
            options={filterOptions.segmentos}
            values={filters.segmento}
            onChange={(segmento) => setFilters((f) => ({ ...f, segmento }))}
          />

          <div className="flex-1 min-w-[160px]">
            <label className="text-[10px] font-bold text-[var(--text-muted)] tracking-wider uppercase block mb-1">
              Buscar
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                placeholder="GPE, campaña..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[var(--surface-elevated)] border border-[var(--border-subtle)] rounded-xl pl-8 pr-3 py-1.5 text-xs text-[var(--text-primary)] focus:border-cyan-500 outline-none"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMoreFilters((v) => !v)}
            className={`self-end flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
              showMoreFilters || secondaryFilterCount > 0
                ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30'
                : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
            }`}
            aria-expanded={showMoreFilters}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Más filtros
            {secondaryFilterCount > 0 && (
              <span className="text-[9px] font-black px-1.5 py-0.5 rounded-md bg-cyan-500/20 text-cyan-300">
                {secondaryFilterCount}
              </span>
            )}
            {showMoreFilters ? (
              <ChevronUp className="w-3.5 h-3.5 opacity-70" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 opacity-70" />
            )}
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="self-end flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/15 text-rose-400 border border-rose-500/25 text-xs font-semibold transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Limpiar
            </button>
          )}
        </div>

        {showMoreFilters && (
          <div className="px-3 pb-3 pt-0 border-t border-[var(--border-subtle)]">
            <div className="pt-3 flex flex-wrap items-end gap-2.5">
              <MultiSelectFilter
                label="Formador"
                allLabel="Todos los formadores"
                options={[...trainerLabels.keys()]}
                values={filters.formador}
                onChange={(formador) => setFilters((f) => ({ ...f, formador }))}
                formatOption={(key) => trainerLabels.get(key) || 'Sin cohortes'}
              />
              <MultiSelectFilter
                label="Modalidad"
                allLabel="Todas las Modalidades"
                options={filterOptions.modalidades}
                values={filters.modalidad}
                onChange={(modalidad) => setFilters((f) => ({ ...f, modalidad }))}
              />
              <MultiSelectFilter
                label="Campaña"
                allLabel="Todas las Campañas"
                options={filterOptions.campanas}
                values={filters.campana}
                onChange={(campana) => setFilters((f) => ({ ...f, campana }))}
              />
              <MultiSelectFilter
                label="Grupo"
                allLabel="Todos los Grupos"
                options={filterOptions.grupos}
                values={filters.grupo}
                onChange={(grupo) => setFilters((f) => ({ ...f, grupo }))}
              />
              <MultiSelectFilter
                label="Estado"
                allLabel="Todos (Activos y Cerrados)"
                options={filterOptions.estados}
                values={filters.estado}
                onChange={(estado) => setFilters((f) => ({ ...f, estado }))}
                formatOption={(e) =>
                  e === 'EN CURSO' ? 'EN CURSO (Activos)' : e === 'CERRADO' ? 'CERRADO' : e
                }
              />
            </div>
          </div>
        )}

        {activeFilterChips.length > 0 && (
          <div className="px-3 pb-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
            <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wide mr-0.5">
              Activos
            </span>
            {activeFilterChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  if (chip.key === 'search') setSearchQuery('');
                  else removeFilterValue(chip.key, chip.value);
                }}
                className="inline-flex items-center gap-1 max-w-[220px] px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--surface-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-cyan-500/40 hover:text-[var(--text-primary)] transition-colors"
                title="Quitar filtro"
              >
                <span className="truncate">{chip.text}</span>
                <X className="w-3 h-3 shrink-0 opacity-60" />
              </button>
            ))}
          </div>
        )}
      </div>


      {error && (
        <div role="alert" className="bg-rose-500/10 border border-rose-500/30 p-6 rounded-2xl text-center text-[var(--status-b-text)]">
          <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-80" />
          <p className="font-bold">{error}</p>
        </div>
      )}
      {loading ? (
        <ViewLoadingSkeleton />
      ) : error && !data.length ? null : activeTab === 'DASHBOARD' ? (
        <>
          {/* ── SCORECARD: 4 KPIs unificados ── */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <KpiCard
              tone="indigo"
              label="Cantidad de grupos"
              icon={Layers}
              value={kpiGrupos.total.toLocaleString()}
              unit="grupos"
              subtitle="Cohortes evaluadas en el corte"
              microLeft={`${kpiGrupos.gruposConOjt} en OJT · ${kpiGrupos.formadoresUnicos} formadores`}
              microRight={`${kpiGrupos.segmentosUnicos} seg.`}
            />

            <KpiCard
              tone="cyan"
              label="Aging OJT"
              icon={Clock}
              value={kpiAging.avgDays}
              unit="días"
              subtitle="Permanencia promedio en nesting"
              microLeft={`${kpiAging.totalTransito} en OJT`}
              microRight={
                <span
                  className={
                    kpiAging.countEstancados > 0
                      ? 'text-amber-400 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded-md'
                      : 'text-emerald-400'
                  }
                >
                  {kpiAging.countEstancados} &gt;15d
                </span>
              }
            />

            {(() => {
              const riskAccent =
                kpiAlertas.estadoSemaforo === 'CRÍTICO'
                  ? 'critical'
                  : kpiAlertas.estadoSemaforo === 'PRECAUCIÓN'
                    ? 'caution'
                    : 'ok';
              const riskValue = kpiAlertas.hasBrecha
                ? `-${formatFteShort(kpiAlertas.brechaFtes)}`
                : kpiAlertas.superavitFtes > 0
                  ? `+${formatFteShort(kpiAlertas.superavitFtes)}`
                  : '0';
              return (
                <KpiCard
                  label={`Riesgo · ${kpiAlertas.estadoSemaforo}`}
                  icon={ShieldAlert}
                  value={riskValue}
                  unit="FTEs"
                  subtitle={
                    kpiAlertas.hasBrecha
                      ? 'Brecha real (I-OP FTE vs RQ)'
                      : 'Meta cubierta (sin brecha)'
                  }
                  accent={riskAccent}
                  microLeft={`${kpiAlertas.countSegBajoMeta} segm. <70%`}
                  microRight={
                    <button
                      type="button"
                      onClick={() => setShowRiskModal(true)}
                      className="font-bold text-amber-400 hover:text-amber-300 underline underline-offset-2"
                      title="Ver formadores en fuga crítica"
                    >
                      {kpiAlertas.countFormadoresCriticos} form. &gt;35%
                    </button>
                  }
                />
              );
            })()}

            <KpiCard
              tone="amber"
              label="Run-rate cierre"
              icon={Target}
              value={
                kpiProyeccion.iopProyectadoFtes % 1 === 0
                  ? kpiProyeccion.iopProyectadoFtes.toLocaleString('es-PE')
                  : kpiProyeccion.iopProyectadoFtes.toFixed(1).replace('.', ',')
              }
              unit="FTEs"
              subtitle={`Pases I-OP estimados · ${kpiProyeccion.pctProyeccion}% RQ`}
              microLeft={
                <span title={`${kpiProyeccion.iopActual} docs (${kpiProyeccion.iopActualFtes} FTEs)`}>
                  Día {kpiProyeccion.diasTranscurridos}/{kpiProyeccion.totalDaysInMonth} · {kpiProyeccion.iopActual} pers.
                </span>
              }
              microRight={`Meta ${kpis.rq_solicitado.toLocaleString('es-PE')}`}
            />
          </div>

          {/* ── Embudo + Indicadores ── */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
            {/* Embudo */}
            <div className="xl:col-span-5 relative overflow-hidden bg-gradient-to-br from-[var(--surface)] to-slate-950/40 p-5 rounded-2xl border border-cyan-500/15 shadow-lg shadow-black/20 flex flex-col">
              <div className="pointer-events-none absolute top-0 right-0 w-40 h-40 bg-cyan-500/5 rounded-full blur-3xl" />
              <div className="relative mb-4 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-[var(--text-primary)] tracking-tight flex items-center gap-2">
                    <span className="w-1.5 h-4 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.5)]" />
                    Embudo de conversión
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-1 ml-3.5">
                    Base Día 1 Capacitación → OJT → I-OP (Conversión real: {kpiPercentages.iop_vs_d1}%)
                  </p>
                </div>
                <span className="text-[10px] font-bold text-cyan-300/80 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded-md">
                  4 etapas
                </span>
              </div>

              <div className="relative flex-1 space-y-0.5">
                {funnelData.map((step, idx) => {
                  const prev = idx > 0 ? funnelData[idx - 1] : null;
                  const pasoPct =
                    prev && prev.valor > 0
                      ? ((step.valor / prev.valor) * 100).toFixed(1)
                      : null;
                  const barPct =
                    idx === 0
                      ? 100
                      : kpis.asistio_dia1 > 0
                        ? Math.min(100, (step.valor / kpis.asistio_dia1) * 100)
                        : 0;
                  const dropNum = String(funnelData[idx].drop || '').replace('% caída', '').trim();

                  return (
                    <div key={step.etapa}>
                      {pasoPct !== null && (
                        <div className="flex items-center justify-center gap-2 py-1.5">
                          <span
                            className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-0.5 rounded-full border tabular-nums"
                            style={{
                              color: step.fill,
                              backgroundColor: `${step.fill}14`,
                              borderColor: `${step.fill}35`,
                            }}
                          >
                            ↓ {pasoPct}% pasan
                            <span className="opacity-60 font-medium">· caída {dropNum}%</span>
                          </span>
                        </div>
                      )}

                      <div
                        className="rounded-xl px-3.5 py-3 border bg-[var(--surface-elevated)]/60 backdrop-blur-sm transition-colors"
                        style={{ borderColor: `${step.fill}28` }}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-6 h-6 shrink-0 rounded-lg flex items-center justify-center text-[11px] font-black"
                              style={{
                                backgroundColor: `${step.fill}22`,
                                color: step.fill,
                                boxShadow: `0 0 12px ${step.fill}33`,
                              }}
                            >
                              {idx + 1}
                            </span>
                            <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                              {step.nombre}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-sm font-black text-[var(--text-primary)] tabular-nums">
                              {Number(step.valor || 0).toLocaleString()}
                            </span>
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded-md tabular-nums"
                              style={{ backgroundColor: `${step.fill}20`, color: step.fill }}
                            >
                              {step.pct}
                            </span>
                          </div>
                        </div>
                        <div className="w-full h-2.5 bg-[var(--surface)] rounded-full overflow-hidden border border-[var(--border-subtle)]">
                          <div
                            className="h-full rounded-full transition-all duration-700 ease-out"
                            style={{
                              width: `${barPct}%`,
                              backgroundColor: step.fill,
                              boxShadow: `0 0 10px ${step.fill}55`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="relative mt-4 pt-3 border-t border-[var(--border-subtle)] flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-[var(--text-muted)]">
                <span>
                  Activos{' '}
                  <strong className="text-cyan-300 font-bold tabular-nums">
                    {kpis.activos_actuales.toLocaleString()}
                  </strong>
                </span>
                <span>
                  OJT{' '}
                  <strong className="text-teal-300 font-bold tabular-nums">
                    {kpis.activos_ojt.toLocaleString()}
                  </strong>
                </span>
                <span>
                  I-OP{' '}
                  <strong className="text-amber-300 font-bold tabular-nums">
                    {kpis.ingresos_iop.toLocaleString()}
                  </strong>
                </span>
              </div>
            </div>

            {/* Gauges */}
            <div className="xl:col-span-7 min-w-0 bg-[var(--surface-elevated)] p-4 sm:p-5 rounded-2xl border border-[var(--border-normal)] shadow-sm flex flex-col">
              <div className="relative flex items-center justify-between mb-4 pb-3 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_10px_#22d3ee]" />
                  <div>
                    <h3 className="text-sm font-black text-[var(--text-primary)] tracking-tight uppercase">
                      Indicadores globales
                    </h3>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      Deserción y dotación vs meta
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-bold text-[var(--text-muted)] bg-[var(--surface-elevated)] border border-[var(--border-subtle)] px-2 py-0.5 rounded-md">
                  Semáforo
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
                <SemicircleGauge
                  title="Dotación vs RQ"
                  value={executiveGaugesData.dotacion.value}
                  type="dotacion"
                  metrics={executiveGaugesData.dotacion.metrics}
                />
                <SemicircleGauge
                  title="Deserción Global"
                  value={executiveGaugesData.desercionGlobal.value}
                  metrics={executiveGaugesData.desercionGlobal.metrics}
                />
                <SemicircleGauge
                  title="Deserción Aula (CT)"
                  value={executiveGaugesData.desercionCT.value}
                  metrics={executiveGaugesData.desercionCT.metrics}
                />
                <SemicircleGauge
                  title="Deserción OJT (Piso)"
                  value={executiveGaugesData.desercionOJT.value}
                  metrics={executiveGaugesData.desercionOJT.metrics}
                />
              </div>
            </div>
          </div>

          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* NIVEL 3: PANEL DE RANKINGS Y RENDIMIENTO OPERATIVO                   */}
          {/* ═══════════════════════════════════════════════════════════════════ */}
          <div className="w-full p-5 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border-normal)] shadow-md space-y-4 transition-colors duration-300">
            {/* Header de Pestañas Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-normal)] pb-3">
              <span className="text-xs font-black uppercase tracking-wider text-[var(--accent)] bg-[var(--surface)] border border-[var(--border-normal)] px-3 py-1 rounded-lg">
                RANKING Y DESGLOSE OPERATIVO
              </span>

              {/* Botones de Control de Pestañas */}
              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[var(--surface)] rounded-xl border border-[var(--border-normal)] text-[10.5px] font-black">
                <button
                  type="button"
                  onClick={() => setRankingTab('DOTACION_SEG')}
                  className={`py-1.5 px-3 rounded-lg transition-all text-center cursor-pointer ${
                    rankingTab === 'DOTACION_SEG'
                      ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  DOTACIÓN - SEG.
                </button>
                <button
                  type="button"
                  onClick={() => setRankingTab('DESERCION_SEG')}
                  className={`py-1.5 px-3 rounded-lg transition-all text-center cursor-pointer ${
                    rankingTab === 'DESERCION_SEG'
                      ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  DESERCIÓN - SEG.
                </button>
                <button
                  type="button"
                  onClick={() => setRankingTab('DOTACION_FOR')}
                  className={`py-1.5 px-3 rounded-lg transition-all text-center cursor-pointer ${
                    rankingTab === 'DOTACION_FOR'
                      ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  DOTACIÓN - FOR.
                </button>
                <button
                  type="button"
                  onClick={() => setRankingTab('DESERCION_FOR')}
                  className={`py-1.5 px-3 rounded-lg transition-all text-center cursor-pointer ${
                    rankingTab === 'DESERCION_FOR'
                      ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  DESERCIÓN - FOR.
                </button>
              </div>
            </div>

            {/* Grid 2 columnas: Barras de Ranking a la Izquierda + Rendimiento por Modalidad y Selector a la Derecha */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pt-1">
              
              {/* Columna Izquierda: Barras de Ranking (7 cols) */}
              <div className="lg:col-span-7 space-y-2.5 max-h-[260px] overflow-y-auto custom-scrollbar pr-2">
                {activeRankingBars.length === 0 ? (
                  <div className="text-center py-6 text-xs text-[var(--text-muted)] font-mono">
                    No hay registros disponibles para este filtro
                  </div>
                ) : (
                  activeRankingBars.map((item, idx) => {
                    const maxVal = Math.max(...activeRankingBars.map(b => b.value), 100);
                    const widthPct = Math.min(100, (item.value / maxVal) * 100);
                    const isDesercion = item.isDesercion;
                    const barColor = isDesercion 
                      ? (item.value > 30 ? '#EF4444' : item.value > 15 ? '#F59E0B' : '#10B981')
                      : (item.value >= 100 ? '#10B981' : item.value >= 80 ? '#F59E0B' : '#EF4444');

                    return (
                      <div key={idx} className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className="font-bold text-[var(--text-primary)] truncate max-w-[240px]" title={item.label}>
                            {item.label}
                          </span>
                          <span className="font-black tabular-nums" style={{ color: barColor }}>
                            {item.displayVal}
                          </span>
                        </div>
                        <div className="w-full h-3 bg-[var(--surface)] rounded-md overflow-hidden p-0.5 border border-[var(--border-normal)]">
                          <div
                            className="h-full rounded-sm transition-all duration-500"
                            style={{
                              width: `${widthPct}%`,
                              backgroundColor: barColor,
                              boxShadow: `0 0 8px ${barColor}60`
                            }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Columna Derecha: Rendimiento por Modalidad & Selector de Formador (5 cols) */}
              <div className="lg:col-span-5 bg-[var(--surface)] p-4 rounded-xl border border-[var(--border-normal)] space-y-4">
                {/* Barras de Modalidad (Presencial vs Remoto) */}
                <div className="space-y-2.5">
                  <span className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider block font-sans">
                    Rendimiento por Modalidad:
                  </span>
                  {modalidadRankingList.map((m) => {
                    const rawVal = rankingTab.includes('DESERCION') ? m.pctDesercion : m.pctDotacion;
                    const val = Number(rawVal) || 0;
                    const isDes = rankingTab.includes('DESERCION');
                    const barColor = isDes 
                      ? (val > 30 ? '#EF4444' : '#10B981')
                      : (val >= 80 ? '#10B981' : '#EF4444');

                    return (
                      <div key={m.nombre} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-mono">
                          <span className="font-bold text-[var(--text-secondary)]">{m.nombre}</span>
                          <span className="font-bold tabular-nums" style={{ color: barColor }}>{val.toFixed(2)} %</span>
                        </div>
                        <div className="w-full h-2.5 bg-[var(--surface-elevated)] rounded-md overflow-hidden p-0.5 border border-[var(--border-normal)]">
                          <div
                            className="h-full rounded-sm transition-all duration-500"
                            style={{
                              width: `${Math.min(100, val)}%`,
                              backgroundColor: barColor
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Selector de Formador */}
                <div className="pt-2 border-t border-[var(--border-normal)]">
                  <label className="text-[9.5px] font-bold text-[var(--text-muted)] uppercase tracking-wider block mb-1 font-sans">
                    Filtrar por Formador:
                  </label>
                  <select
                    value={rankingFormadorFilter}
                    onChange={(e) => setRankingFormadorFilter(e.target.value)}
                    className="w-full bg-[var(--surface-elevated)] border border-[var(--border-normal)] rounded-lg px-2.5 py-1.5 text-xs font-bold text-[var(--text-primary)] outline-none cursor-pointer"
                  >
                    <option value="Todas">Todos los Formadores</option>
                    {formadoresRankingList.map(f => (
                      <option key={f.nombre} value={f.nombre}>{f.nombre}</option>
                    ))}
                  </select>
                </div>
              </div>

            </div>
          </div>

          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* NIVEL 4: MATRIZ EJECUTIVA DE DOTACIÓN POR SEGMENTO (12 COLS)        */}
          {/* ═══════════════════════════════════════════════════════════════════ */}
          <div className="w-full bg-[var(--surface)] p-6 rounded-2xl border border-[var(--border-subtle)] shadow-lg flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-black text-[var(--text-primary)] flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-cyan-400" />
                    DESGLOSE OFICIAL DE DOTACIÓN POR SEGMENTO
                  </h3>
                  <span className="text-xs font-bold text-cyan-400">5 Segmentos</span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] mb-4">
                  Cuadre matemático exacto de las 5 columnas oficiales contra el Scorecard
                </p>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[10px] uppercase font-black text-[var(--text-muted)] tracking-wider">
                        <th className="py-2.5 px-3">Segmento</th>
                        <th className="py-2.5 px-2 text-right">1. RQ</th>
                        <th className="py-2.5 px-2 text-right">2. Nómina</th>
                        <th className="py-2.5 px-2 text-right">3. Día 1</th>
                        <th className="py-2.5 px-2 text-right">4. OJT</th>
                        <th className="py-2.5 px-2 text-right">5. I-OP</th>
                        <th className="py-2.5 px-2 text-right">% Cumpl.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {segmentData.map(s => (
                        <tr key={s.segmento} className="hover:bg-[var(--surface-hover)] transition-colors font-medium">
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.fill }} />
                              <div>
                                <span className="font-bold text-[var(--text-primary)] block">{s.segmento}</span>
                                <span className="text-[10px] text-[var(--text-muted)]">{s.grupos} cohortes</span>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-2 text-right text-[var(--text-secondary)] font-mono">{s.rq.toLocaleString()}</td>
                          <td className="py-3 px-2 text-right text-sky-400 font-mono font-bold">{s.reclutados.toLocaleString()}</td>
                          <td className="py-3 px-2 text-right text-indigo-400 font-mono font-bold">{s.d1.toLocaleString()}</td>
                          <td className="py-3 px-2 text-right text-teal-400 font-mono font-bold">
                            {s.ojt.toLocaleString()}
                            {s.enTransito > 0 && (
                              <span className="block text-[9px] text-[var(--text-muted)]">({s.enTransito} tráns.)</span>
                            )}
                          </td>
                          <td className="py-3 px-2 text-right text-amber-400 font-mono font-black">{s.iop.toLocaleString()}</td>
                          <td className="py-3 px-2 text-right font-black">
                            <span className={`px-2 py-0.5 rounded-md text-[10px] ${
                              s.cumplRq >= 50 
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' 
                                : s.cumplRq >= 10 
                                ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                                : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                            }`}>
                              {s.cumplRq}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-[var(--border-subtle)] bg-[var(--surface-elevated)] font-black text-xs">
                        <td className="py-3 px-3 text-[var(--text-primary)]">TOTAL SCORECARD</td>
                        <td className="py-3 px-2 text-right text-[var(--text-primary)] font-mono">{kpis.rq_solicitado.toLocaleString()}</td>
                        <td className="py-3 px-2 text-right text-sky-400 font-mono">{kpis.total_nomina.toLocaleString()}</td>
                        <td className="py-3 px-2 text-right text-indigo-400 font-mono">{kpis.asistio_dia1.toLocaleString()}</td>
                        <td className="py-3 px-2 text-right text-teal-400 font-mono">{kpis.activos_ojt.toLocaleString()}</td>
                        <td className="py-3 px-2 text-right text-amber-400 font-mono">{kpis.ingresos_iop.toLocaleString()}</td>
                        <td className="py-3 px-2 text-right text-cyan-400">{kpiPercentages.cumplimiento_rq}%</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
        </>
      ) : activeTab === 'EVOLUTIVO' ? (
        /* ═══════════════════════════════════════════════════════════════════ */
        /* PESTAÑA: EVOLUTIVO - PERIODO                                        */
        /* ═══════════════════════════════════════════════════════════════════ */
        <ResumenEvolutivoView
          data={evolutiveBaseData}
          filters={filters}
          getGrupoRq={getGrupoRq}
          periodAxis={periodAxis}
          onChangePeriodAxis={setPeriodAxis}
          includeHistoric={includeHistoric}
          onToggleHistoric={setIncludeHistoric}
          periodSeriesOutRef={periodSeriesOutRef}
          desercionTableOutRef={desercionTableOutRef}
        />
      ) : activeTab === 'RANKING_FORMADORES' ? (
        /* ═══════════════════════════════════════════════════════════════════ */
        /* PESTAÑA: RANKING FORMADORES & EVOLUTIVO HEATMAP                     */
        /* ═══════════════════════════════════════════════════════════════════ */
        <ResumenRankingFormadoresView
          data={evolutiveBaseData}
          formadores={formadores}
          getGrupoRq={getGrupoRq}
          periodAxis={periodAxis}
          includeHistoric={includeHistoric}
          onToggleHistoric={setIncludeHistoric}
          heatmapExportOutRef={heatmapExportOutRef}
        />
      ) : (
        /* ═══════════════════════════════════════════════════════════════════ */
        /* PESTAÑA: MATRIZ DETALLADA POR GRUPO / COHORTE                       */
        /* ═══════════════════════════════════════════════════════════════════ */
        <div className="bg-[var(--surface)] p-6 rounded-2xl border border-[var(--border-subtle)] shadow-lg space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-black text-[var(--text-primary)]">MATRIZ OPERATIVA POR COHORTE (AULAS)</h3>
              <p className="text-xs text-[var(--text-secondary)]">Detalle individual por código de grupo y formador asignado</p>
            </div>
            <span className="text-xs font-bold text-[var(--text-muted)]">{filteredData.length} grupos filtrados</span>
          </div>

          <div className="overflow-x-auto max-h-[600px] border border-[var(--border-subtle)] rounded-xl">
            <table className="w-full text-left text-xs relative">
              <thead className="bg-[var(--surface-elevated)] sticky top-0 z-10 text-[10px] uppercase font-black text-[var(--text-muted)] tracking-wider border-b border-[var(--border-subtle)]">
                <tr>
                  <th className="py-3 px-3">Grupo / GPE</th>
                  <th className="py-3 px-3">Formador a Cargo</th>
                  <th className="py-3 px-3">Campaña</th>
                  <th className="py-3 px-3">Área / Origen</th>
                  <th className="py-3 px-3 text-center">Estado</th>
                  <th className="py-3 px-3">Segmento</th>
                  <th className="py-3 px-3">Local / Sede</th>
                  <th className="py-3 px-2 text-center">Semana</th>
                  <th className="py-3 px-3 text-center">Últ. Registro</th>
                  <th className="py-3 px-2 text-right" title="RQ en FTE registrado en Capacidad R&S">RQ (FTE)</th>
                  <th className="py-3 px-2 text-right">Nómina</th>
                  <th className="py-3 px-2 text-right">Día 1</th>
                  <th className="py-3 px-2 text-right text-cyan-400 font-bold" title="Asesores activos al último corte de asistencia sin pase I-OP">Activos (Últ. Corte)</th>
                  <th className="py-3 px-2 text-right">OJT</th>
                  <th className="py-3 px-2 text-right">I-OP</th>
                  <th className="py-3 px-2 text-right text-emerald-400">I-OP (FTE)</th>
                </tr>
              </thead>
              <tbody key={`matrix_${filters.periodo.join('|')}_${filters.semana.join('|')}_${filters.segmento.join('|')}_${filters.modalidad.join('|')}_${filters.campana.join('|')}_${filters.grupo.join('|')}_${filters.estado.join('|')}_${searchQuery}`} className="divide-y divide-[var(--border-subtle)]">
                {filteredData.map((d, i) => {
                  const areaNorm = String(d.area_traslado || '').trim().toUpperCase();
                  const req = capacityFteByCohort.get(getCohortKey(d));
                  const nominaVal = getMatrizNomina(d);
                  const dia1Val = getMatrizDia1(d);
                  const activosVal = getMatrizActivosActuales(d);
                  const ojtVal = getMatrizActivosOjt(d);
                  const estadoStr = String(d.estado || 'CERRADO').toUpperCase().trim();
                  const isCap = isGrupoCapacitacion(d);

                  return (
                    <tr key={`${d.grupo_codigo}_${d.campana}_${i}`} className="hover:bg-[var(--surface-hover)] transition-colors font-medium">
                      <td className="py-2.5 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap">
                        {String(d.grupo_codigo || '').startsWith('PROY-') ? (
                          <span className="text-[var(--text-muted)] italic font-normal text-xs" title="Proyección por asignar">Por asignar</span>
                        ) : (
                          d.grupo_codigo
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[var(--text-primary)] font-semibold truncate max-w-[170px]" title={d.formador}>
                        {d.formador && d.formador !== 'Sin Asignar' ? (
                          <span className="text-[var(--text-primary)]">{d.formador}</span>
                        ) : (
                          <span className="text-[var(--text-muted)] italic text-[11px]">Sin Asignar</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[var(--text-secondary)] truncate max-w-[150px]" title={d.campana}>{d.campana}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          areaNorm === 'RECLUTAMIENTO'
                            ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                            : areaNorm === 'RECUPERADO'
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                            : isCap
                            ? 'bg-purple-500/10 text-purple-400 border border-purple-500/20'
                            : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                        }`}>
                          {d.area_traslado || 'S/A'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          isGrupoActivo(d)
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : estadoStr.includes('PROYEC')
                            ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                            : 'bg-slate-500/15 text-slate-300 border border-slate-500/30'
                        }`}>
                          {isGrupoActivo(d) ? '🟢 EN CURSO' : isGrupoCerrado(d) ? '⚪ CERRADO' : estadoStr}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[var(--text-muted)] whitespace-nowrap">{normalizeSegmento(d.segmento, d.campana)}</td>
                      <td className="py-2.5 px-3 text-[var(--text-secondary)] whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md bg-slate-500/10 text-slate-300 border border-slate-500/20 text-[11px] font-semibold">
                          {resolveSede(d, sedeNominaMap)}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-center text-[var(--text-muted)] font-mono">{d.semana || '-'}</td>
                      <td className="py-2.5 px-3 text-center font-mono text-[11px] whitespace-nowrap">
                        {(() => {
                          const ult = resolveUltimaFecha(d, lastAsistenciaMap);
                          return ult !== '-' ? (
                            <span className="px-2 py-0.5 rounded-md bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 font-bold">
                              {ult}
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)] italic">-</span>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-[var(--text-secondary)]">
                        {req === undefined ? '—' : String(req).replace('.', ',')}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-sky-400 font-bold">
                        {nominaVal}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-indigo-400 font-bold">
                        {dia1Val}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">
                        {activosVal > 0 ? (
                          <button
                            type="button"
                            onClick={() => handleOpenActivosModal(d)}
                            className="px-2 py-0.5 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 font-bold transition-all cursor-pointer hover:scale-105 inline-flex items-center gap-1"
                            title="Ver detalle de asesores activos al último corte sin I-OP"
                          >
                            <span>{activosVal}</span>
                            <Users className="w-3 h-3 opacity-80" />
                          </button>
                        ) : (
                          <span className="text-[var(--text-muted)] font-semibold">0</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-teal-400 font-bold">{ojtVal}</td>
                      <td className="py-2.5 px-2 text-right font-mono text-amber-400 font-black">{d.ingresos_iop}</td>
                      <td className="py-2.5 px-2 text-right font-mono text-emerald-400 font-black">
                        {d.ingresos_iop_ftes !== undefined && d.ingresos_iop_ftes !== null
                          ? d.ingresos_iop_ftes.toFixed(2).replace(/0$/, '')
                          : (d.ingresos_iop ? `${d.ingresos_iop}.0` : '0.0')}
                      </td>
                    </tr>
                  );
                })}
                {filteredData.length === 0 && (
                  <tr>
                    <td colSpan={16} className="py-12 text-center text-[var(--text-muted)]">
                      <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-40 text-cyan-400" />
                      <p className="font-bold text-xs">No hay cohortes que coincidan con los filtros seleccionados.</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: DIAGNÓSTICO DE FORMADORES EN FUGA CRÍTICA (>35%) */}
      {showRiskModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-2xl bg-[var(--surface-elevated)] border border-[var(--border-strong)] rounded-2xl shadow-2xl p-6 overflow-hidden">
            <div className="flex items-center justify-between pb-4 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-[var(--text-primary)]">
                    Diagnóstico de Formadores con Fuga Crítica
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Formadores con tasa de deserción &gt; 35% y muestra representativa (≥ 6 alumnos evaluados).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRiskModal(false)}
                className="w-8 h-8 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 max-h-[60vh] overflow-y-auto pr-1">
              {kpiAlertas.formadoresCriticosList.length === 0 ? (
                <div className="py-12 text-center text-[var(--text-muted)]">
                  <CheckCircle2 className="w-10 h-10 mx-auto mb-2 text-emerald-400 opacity-60" />
                  <p className="font-bold text-sm text-[var(--text-primary)]">Sin formadores en fuga crítica</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    Ningún formador supera el 35% de deserción con el volumen mínimo evaluado.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] font-black uppercase text-[10px] tracking-wider">
                      <th className="pb-2.5">Formador</th>
                      <th className="pb-2.5">Campaña Principal</th>
                      <th className="pb-2.5 text-center">Evaluados</th>
                      <th className="pb-2.5 text-center">Bajas</th>
                      <th className="pb-2.5 text-right">% Fuga</th>
                      <th className="pb-2.5 text-center">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {kpiAlertas.formadoresCriticosList.map((f, idx) => (
                      <tr key={idx} className="hover:bg-[var(--surface-hover)] transition-colors">
                        <td className="py-2.5 font-bold text-[var(--text-primary)]">
                          {f.formador}
                        </td>
                        <td className="py-2.5 text-[var(--text-secondary)]">
                          {f.campana}
                        </td>
                        <td className="py-2.5 text-center font-mono text-[var(--text-primary)]">
                          {f.totalAlumnos}
                        </td>
                        <td className="py-2.5 text-center font-mono text-rose-400 font-bold">
                          {f.bajas}
                        </td>
                        <td className="py-2.5 text-right font-mono font-black text-rose-400">
                          {f.pctDesercion}%
                        </td>
                        <td className="py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setSearchQuery(f.formador);
                              setShowRiskModal(false);
                            }}
                            className="px-2 py-0.5 rounded bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 text-[10px] font-bold transition-colors cursor-pointer"
                            title="Filtrar grupos de este formador en la vista"
                          >
                            Filtrar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>Total identificados: <strong className="text-[var(--text-primary)]">{kpiAlertas.formadoresCriticosList.length}</strong></span>
              <button
                type="button"
                onClick={() => setShowRiskModal(false)}
                className="px-4 py-1.5 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-bold transition-all cursor-pointer text-xs"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DETALLE DE ASESORES ACTIVOS AL ÚLTIMO CORTE (PENDIENTES DE I-OP) */}
      {selectedActivosModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-3xl bg-[var(--surface-elevated)] border border-[var(--border-strong)] rounded-2xl shadow-2xl p-6 overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between pb-4 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-black text-[var(--text-primary)]">
                      Asesores Activos al Último Corte
                    </h3>
                    <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 font-mono text-xs font-bold border border-cyan-500/30">
                      {selectedActivosModal.grupo_codigo}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Campaña: <strong className="text-[var(--text-primary)]">{selectedActivosModal.campana}</strong> · Formador: <strong className="text-[var(--text-primary)]">{selectedActivosModal.formador || 'Sin Asignar'}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedActivosModal(null)}
                className="w-8 h-8 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-3 p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-xs text-cyan-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 text-cyan-400 mt-0.5" />
              <span>
                Estos asesores registran asistencia activa en la cohorte sin marca de baja, pero <strong>aún no tienen pase formal registrado a Operación (I-OP)</strong>. Permite verificar quiénes faltan por graduar o a quiénes no se les dio ingreso.
              </span>
            </div>

            <div className="mt-4 flex-1 overflow-y-auto pr-1 border border-[var(--border-subtle)] rounded-xl">
              {(!selectedActivosModal.asesores_activos_detalle || selectedActivosModal.asesores_activos_detalle.length === 0) ? (
                <div className="py-12 text-center text-[var(--text-muted)]">
                  <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-emerald-400 opacity-60" />
                  <p className="font-bold text-xs text-[var(--text-primary)]">No hay asesores pendientes</p>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                    Todos los alumnos de esta cohorte ya tienen I-OP o fueron procesados como baja.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--surface)] sticky top-0 z-10 border-b border-[var(--border-subtle)] text-[10px] uppercase font-black text-[var(--text-muted)] tracking-wider">
                    <tr>
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Documento (DNI)</th>
                      <th className="py-2.5 px-3">Apellidos y Nombres</th>
                      <th className="py-2.5 px-3">Celular / Teléfono</th>
                      <th className="py-2.5 px-3 text-center">Etapa Actual</th>
                      <th className="py-2.5 px-3 text-center">Últ. Asistencia</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {selectedActivosModal.asesores_activos_detalle.map((a, idx) => (
                      <tr key={a.documento || idx} className="hover:bg-[var(--surface-hover)] transition-colors">
                        <td className="py-2.5 px-3 text-[var(--text-muted)] font-mono text-[11px]">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap">{a.documento}</td>
                        <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">{a.nombres}</td>
                        <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)] whitespace-nowrap">
                          {a.celular || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            a.etapa === 'OJT'
                              ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                              : 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                          }`}>
                            {a.etapa}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                          {a.ultima_asistencia || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>
                Total activos sin I-OP: <strong className="text-cyan-400 font-mono text-sm font-bold">{selectedActivosModal.asesores_activos_detalle?.length || selectedActivosModal.activos_actuales || 0}</strong>
              </span>
              <button
                type="button"
                onClick={() => setSelectedActivosModal(null)}
                className="px-4 py-1.5 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-bold transition-all cursor-pointer text-xs"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
