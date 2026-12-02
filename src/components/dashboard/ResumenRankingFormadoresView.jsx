import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell,
  LabelList
} from 'recharts';
import { Award, Users, Search, Calendar, Filter } from 'lucide-react';

const isFormadorValido = (rawName) => {
  const f = String(rawName || '').trim().toUpperCase();
  if (!f || f === 'SIN ASIGNAR' || f === 'NULL' || f === 'UNDEFINED' || f === 'N/A' || f === '-') return false;
  return true;
};

const normName = (s) =>
  String(s || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * Vista "Ranking Formadores" para Resumen Capacitación:
 * 1) Ranking - Indicadores de Formadores por Mes (barras horizontales ordenadas)
 * 2) Tarjetas "Formadores del Mes" (% Dotación & % Deserción lado a lado)
 * 3) Matriz Heatmap "Ranking - Evolutivo de Formadores" (Formador × Periodo + Total + Estado Formador)
 */
export default function ResumenRankingFormadoresView({
  data = [],
  formadores = [],
  getGrupoRq,
  periodAxis = 'CAP',
  includeHistoric = true,
  onToggleHistoric,
  heatmapExportOutRef = null,
}) {
  const [barMetric, setBarMetric] = useState('DOTACION'); // 'DOTACION' | 'DESERCION'
  const [heatmapMetric, setHeatmapMetric] = useState('DOTACION'); // 'DOTACION' | 'DESERCION'
  const [selectedMes, setSelectedMes] = useState('ALL');
  const [estadoFormador, setEstadoFormador] = useState('ACTIVO'); // 'ALL' | 'ACTIVO' | 'INACTIVO'
  const [formadorSearch, setFormadorSearch] = useState('');

  // Catálogo rápido de estados desde equipo_formacion / formadores
  const formadorEstadoMap = useMemo(() => {
    const map = new Map();
    (formadores || []).forEach(f => {
      const n = normName(f.nombre_completo || f.datos_completos || f.nombres_completos);
      if (!n) return;
      const stRaw = String(f.estado || 'ACTIVO').trim().toUpperCase();
      const isInactive = stRaw.includes('CESE') || stRaw.includes('CESADO') || stRaw.includes('INACT') || stRaw.includes('BAJA');
      map.set(n, isInactive ? 'INACTIVO' : 'ACTIVO');
    });
    return map;
  }, [formadores]);

  const resolveFormadorStatus = (name) => {
    const k = normName(name);
    if (formadorEstadoMap.has(k)) return formadorEstadoMap.get(k);
    // Match parcial por si falta segundo nombre o tilde
    for (const [catName, st] of formadorEstadoMap.entries()) {
      const tokens = k.split(/\s+/).filter(Boolean);
      if (tokens.length >= 2 && tokens.slice(0, 2).every(t => catName.includes(t))) {
        return st;
      }
    }
    return 'ACTIVO';
  };

  const getPeriodKey = (d) => {
    if (!d) return '';
    if (periodAxis === 'CAP') {
      const cap = String(d.periodo_capacitacion || '').replace(/\D/g, '').trim();
      if (cap.length === 6) return cap;
    }
    const ing = String(d.periodo_ingreso_op || d.periodo || '').replace(/\D/g, '').trim();
    return ing.length === 6 ? ing : '';
  };

  // Base de datos respetando histórico y estado formador
  const baseCohortes = useMemo(() => {
    return (data || []).filter(d => {
      if (!isFormadorValido(d.formador || d.formador_nombre)) return false;
      const pKey = getPeriodKey(d);
      if (!pKey) return false;
      if (!includeHistoric && pKey < '202608') return false;
      return true;
    });
  }, [data, periodAxis, includeHistoric]);

  // Periodos disponibles en orden cronológico
  const availablePeriods = useMemo(() => {
    const set = new Set();
    baseCohortes.forEach(d => {
      const p = getPeriodKey(d);
      if (p) set.add(p);
    });
    return Array.from(set).sort();
  }, [baseCohortes, periodAxis]);

  // Helper agregación de cohortes -> métricas por formador
  const computeFormadorMetrics = (rows) => {
    const map = new Map();
    rows.forEach(d => {
      const name = String(d.formador || d.formador_nombre).trim().toUpperCase();
      const status = resolveFormadorStatus(name);
      if (estadoFormador !== 'ALL' && status !== estadoFormador) return;
      if (formadorSearch && !name.toLowerCase().includes(formadorSearch.trim().toLowerCase())) return;

      if (!map.has(name)) {
        map.set(name, {
          nombre: name,
          estadoFormador: status,
          grupos: 0,
          rq: 0,
          iopFtes: 0,
          dia1: 0,
          desCt: 0,
          desOjt: 0,
        });
      }
      const acc = map.get(name);
      acc.grupos += 1;
      acc.rq += getGrupoRq ? getGrupoRq(d) : (Number(d.rq_solicitado) || 0);
      acc.iopFtes += Number(d.ingresos_iop_ftes !== undefined ? d.ingresos_iop_ftes : d.ingresos_iop) || 0;
      const isCapExcl = Boolean(d.is_capacitacion || d.is_excluido_dia1);
      if (!isCapExcl) {
        acc.dia1 += Number(d.asistio_dia1) || 0;
      }
      acc.desCt += Number(d.desertores_ct) || 0;
      acc.desOjt += Number(d.desertores_ojt) || 0;
    });

    return Array.from(map.values()).map(f => {
      const desertores = f.desCt + f.desOjt;
      const pctDotacion = f.rq > 0 ? Number(((f.iopFtes / f.rq) * 100).toFixed(2)) : (f.iopFtes > 0 ? 100 : null);
      const pctDesercion = f.dia1 > 0 ? Number(((desertores / f.dia1) * 100).toFixed(2)) : 0;
      return {
        ...f,
        desertores,
        pctDotacion,
        pctDesercion,
        barValue: barMetric === 'DOTACION' ? (pctDotacion ?? 0) : pctDesercion,
        shortName: f.nombre.length > 26 ? `${f.nombre.slice(0, 26)}…` : f.nombre,
      };
    });
  };

  // Top Left + Top Right: Filtrado por selectedMes
  const monthlyFormadores = useMemo(() => {
    const rowsForMonth = selectedMes === 'ALL'
      ? baseCohortes
      : baseCohortes.filter(d => getPeriodKey(d) === selectedMes);

    const list = computeFormadorMetrics(rowsForMonth);
    return [...list].sort((a, b) => {
      if (barMetric === 'DOTACION') {
        return (b.pctDotacion ?? -1) - (a.pctDotacion ?? -1);
      }
      return a.pctDesercion - b.pctDesercion;
    });
  }, [baseCohortes, selectedMes, estadoFormador, formadorSearch, barMetric, periodAxis, formadorEstadoMap]);

  // Bottom Heatmap: Formadores × Periodos
  const heatmapData = useMemo(() => {
    const formMap = new Map();
    const periodTotals = new Map();

    availablePeriods.forEach(p => {
      periodTotals.set(p, { rq: 0, iopFtes: 0, dia1: 0, desertores: 0 });
    });

    baseCohortes.forEach(d => {
      const name = String(d.formador || d.formador_nombre).trim().toUpperCase();
      const status = resolveFormadorStatus(name);
      if (estadoFormador !== 'ALL' && status !== estadoFormador) return;
      if (formadorSearch && !name.toLowerCase().includes(formadorSearch.trim().toLowerCase())) return;

      const pKey = getPeriodKey(d);
      if (!pKey) return;

      if (!formMap.has(name)) {
        formMap.set(name, {
          nombre: name,
          estadoFormador: status,
          byPeriod: new Map(),
          total: { rq: 0, iopFtes: 0, dia1: 0, desertores: 0, grupos: 0 },
        });
      }
      const fEntry = formMap.get(name);
      if (!fEntry.byPeriod.has(pKey)) {
        fEntry.byPeriod.set(pKey, { rq: 0, iopFtes: 0, dia1: 0, desertores: 0, grupos: 0 });
      }
      const cell = fEntry.byPeriod.get(pKey);
      const pTot = periodTotals.get(pKey);

      const rqVal = getGrupoRq ? getGrupoRq(d) : (Number(d.rq_solicitado) || 0);
      const iopVal = Number(d.ingresos_iop_ftes !== undefined ? d.ingresos_iop_ftes : d.ingresos_iop) || 0;
      const isCapExcl = Boolean(d.is_capacitacion || d.is_excluido_dia1);
      const d1Val = !isCapExcl ? (Number(d.asistio_dia1) || 0) : 0;
      const desVal = (Number(d.desertores_ct) || 0) + (Number(d.desertores_ojt) || 0);

      cell.grupos += 1;
      cell.rq += rqVal;
      cell.iopFtes += iopVal;
      cell.dia1 += d1Val;
      cell.desertores += desVal;

      fEntry.total.grupos += 1;
      fEntry.total.rq += rqVal;
      fEntry.total.iopFtes += iopVal;
      fEntry.total.dia1 += d1Val;
      fEntry.total.desertores += desVal;

      if (pTot) {
        pTot.rq += rqVal;
        pTot.iopFtes += iopVal;
        pTot.dia1 += d1Val;
        pTot.desertores += desVal;
      }
    });

    const calcCellMetric = (stats) => {
      if (!stats || stats.grupos === 0) return null;
      if (heatmapMetric === 'DOTACION') {
        if (stats.rq <= 0 && stats.iopFtes <= 0) return null;
        return stats.rq > 0 ? Number(((stats.iopFtes / stats.rq) * 100).toFixed(2)) : 100;
      }
      if (stats.dia1 <= 0 && stats.desertores <= 0) return null;
      return stats.dia1 > 0 ? Number(((stats.desertores / stats.dia1) * 100).toFixed(2)) : 0;
    };

    const rows = Array.from(formMap.values())
      .map(f => {
        const periodCells = {};
        availablePeriods.forEach(p => {
          periodCells[p] = calcCellMetric(f.byPeriod.get(p));
        });
        const totalMetric = calcCellMetric(f.total);
        return {
          nombre: f.nombre,
          estadoFormador: f.estadoFormador,
          grupos: f.total.grupos,
          periodCells,
          totalMetric,
        };
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre));

    const totalsRow = {};
    let grandRq = 0;
    let grandIop = 0;
    let grandD1 = 0;
    let grandDes = 0;

    availablePeriods.forEach(p => {
      const s = periodTotals.get(p);
      grandRq += s?.rq || 0;
      grandIop += s?.iopFtes || 0;
      grandD1 += s?.dia1 || 0;
      grandDes += s?.desertores || 0;
      if (heatmapMetric === 'DOTACION') {
        totalsRow[p] = s && s.rq > 0 ? Number(((s.iopFtes / s.rq) * 100).toFixed(2)) : null;
      } else {
        totalsRow[p] = s && s.dia1 > 0 ? Number(((s.desertores / s.dia1) * 100).toFixed(2)) : null;
      }
    });

    const grandTotalMetric = heatmapMetric === 'DOTACION'
      ? (grandRq > 0 ? Number(((grandIop / grandRq) * 100).toFixed(2)) : null)
      : (grandD1 > 0 ? Number(((grandDes / grandD1) * 100).toFixed(2)) : null);

    if (heatmapExportOutRef) {
      heatmapExportOutRef.current = { rows, availablePeriods, totalsRow, grandTotalMetric, heatmapMetric };
    }

    return { rows, totalsRow, grandTotalMetric };
  }, [baseCohortes, availablePeriods, estadoFormador, formadorSearch, heatmapMetric, periodAxis, formadorEstadoMap, heatmapExportOutRef]);

  const getHeatCellClass = (val) => {
    if (val === null || val === undefined) return 'text-[var(--text-muted)]';
    if (heatmapMetric === 'DOTACION') {
      return val >= 80
        ? 'bg-emerald-600/90 text-white border-emerald-400/40'
        : 'bg-rose-600/90 text-white border-rose-400/40';
    }
    if (val <= 25) return 'bg-emerald-600/90 text-white border-emerald-400/40';
    if (val <= 35) return 'bg-amber-500/85 text-slate-950 border-amber-400/40';
    return 'bg-rose-600/90 text-white border-rose-400/40';
  };

  const chartHeight = Math.max(260, monthlyFormadores.slice(0, 16).length * 28);

  const CustomBarTooltip = ({ active, payload }) => {
    if (!active || !payload || !payload.length) return null;
    const f = payload[0]?.payload;
    if (!f) return null;
    return (
      <div className="bg-[var(--surface-elevated)] border border-[var(--border-strong)] rounded-xl p-3 shadow-2xl text-xs space-y-1.5 min-w-[215px]">
        <div className="font-black text-cyan-400 border-b border-[var(--border-subtle)] pb-1">
          {f.nombre}
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[var(--text-secondary)]">% Dotación:</span>
          <span className={`font-black font-mono ${(f.pctDotacion ?? 0) >= 80 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {f.pctDotacion !== null ? `${f.pctDotacion.toFixed(2)}%` : '—'}
          </span>
        </div>
        <div className="flex justify-between gap-4 text-[11px] text-[var(--text-muted)]">
          <span>I-OP / RQ FTE:</span>
          <span className="font-mono">{f.iopFtes.toFixed(1)} / {f.rq.toFixed(1)}</span>
        </div>
        <div className="flex justify-between gap-4 pt-1 border-t border-[var(--border-subtle)]">
          <span className="text-[var(--text-secondary)]">% Deserción:</span>
          <span className="font-black font-mono text-rose-400">{f.pctDesercion.toFixed(2)}%</span>
        </div>
        <div className="flex justify-between gap-4 text-[11px] text-[var(--text-muted)]">
          <span>Aulas / Bajas / D1:</span>
          <span className="font-mono">{f.grupos} aulas · {f.desertores}/{f.dia1}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Barra superior de filtros del Ranking */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--surface)] px-4 py-3 rounded-2xl border border-[var(--border-subtle)] shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <Award className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-[var(--text-primary)] uppercase tracking-wide">
              Ranking &amp; Evolutivo de Formadores
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Desempeño mensual comparado y matriz histórica por formador ({monthlyFormadores.length} formadores)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={formadorSearch}
              onChange={(e) => setFormadorSearch(e.target.value)}
              placeholder="Buscar formador..."
              className="pl-8 pr-3 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-cyan-500/50 w-48"
            />
          </div>

          <button
            type="button"
            onClick={() => onToggleHistoric?.(!includeHistoric)}
            className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              includeHistoric
                ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                : 'bg-[var(--surface-elevated)] text-[var(--text-muted)] border-[var(--border-subtle)]'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            {includeHistoric ? 'Serie Completa (desde 202607)' : 'Solo Corte ≥ 202608'}
          </button>
        </div>
      </div>

      {/* Fila Superior: Gráfico Horizontal Ranking (7 cols) + Tarjetas Formadores del Mes (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Izquierda: Ranking Barras Horizontales */}
        <div className="lg:col-span-7 bg-[var(--surface)] p-5 rounded-2xl border border-[var(--border-subtle)] shadow-lg flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-cyan-400">
                RANKING - INDICADORES DE FORMADORES POR MES
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Top formadores ordenados por {barMetric === 'DOTACION' ? '% Dotación alcanzada' : 'menor % Deserción'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-[var(--surface-elevated)] px-2 py-1 rounded-xl border border-[var(--border-subtle)] text-[11px]">
                <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                <select
                  value={selectedMes}
                  onChange={(e) => setSelectedMes(e.target.value)}
                  className="bg-transparent font-bold text-[var(--text-primary)] outline-none cursor-pointer"
                >
                  <option value="ALL" className="bg-slate-900">Todos los Periodos</option>
                  {[...availablePeriods].reverse().map(p => (
                    <option key={p} value={p} className="bg-slate-900">{p}</option>
                  ))}
                </select>
              </div>

              <div className="flex items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setBarMetric('DOTACION')}
                  className={`px-2.5 py-1 rounded-lg font-black cursor-pointer transition-all ${
                    barMetric === 'DOTACION' ? 'bg-emerald-600 text-white' : 'text-[var(--text-muted)]'
                  }`}
                >
                  % DOTACIÓN
                </button>
                <button
                  type="button"
                  onClick={() => setBarMetric('DESERCION')}
                  className={`px-2.5 py-1 rounded-lg font-black cursor-pointer transition-all ${
                    barMetric === 'DESERCION' ? 'bg-rose-600 text-white' : 'text-[var(--text-muted)]'
                  }`}
                >
                  % DESERCIÓN
                </button>
              </div>
            </div>
          </div>

          {monthlyFormadores.length === 0 ? (
            <div className="flex-1 min-h-[260px] flex items-center justify-center text-xs text-[var(--text-muted)] font-mono">
              No hay formadores evaluados en este periodo
            </div>
          ) : (
            <div className="overflow-y-auto max-h-[380px] pr-1">
              <div style={{ height: `${chartHeight}px`, width: '100%' }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlyFormadores.slice(0, 16)}
                    layout="vertical"
                    margin={{ top: 4, right: 55, left: 10, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" horizontal={false} />
                    <XAxis
                      type="number"
                      tick={{ fill: '#94A3B8', fontSize: 10 }}
                      tickFormatter={(v) => `${v}%`}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="shortName"
                      width={165}
                      tick={{ fill: '#CBD5E1', fontSize: 10, fontWeight: 700 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <RechartsTooltip content={<CustomBarTooltip />} />
                    <Bar dataKey="barValue" radius={[0, 6, 6, 0]} barSize={16}>
                      {monthlyFormadores.slice(0, 16).map((entry, idx) => {
                        const good = barMetric === 'DOTACION'
                          ? (entry.pctDotacion ?? 0) >= 80
                          : entry.pctDesercion <= 25;
                        return <Cell key={idx} fill={good ? '#10B981' : '#EF4444'} />;
                      })}
                      <LabelList
                        dataKey="barValue"
                        position="right"
                        formatter={(v) => `${Number(v || 0).toFixed(1)}%`}
                        fill="#E2E8F0"
                        fontSize={10}
                        fontWeight={800}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>

        {/* Derecha: Tarjetas Formadores del Mes */}
        <div className="lg:col-span-5 bg-[var(--surface)] p-5 rounded-2xl border border-[var(--border-subtle)] shadow-lg flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
                <Users className="w-4 h-4" />
                FORMADORES DEL MES ({selectedMes === 'ALL' ? 'GLOBAL' : selectedMes})
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Comparativa rápida % Dotación vs % Deserción por formador
              </p>
            </div>
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
              {monthlyFormadores.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[380px] overflow-y-auto pr-1">
            {monthlyFormadores.map(f => {
              const dotGood = (f.pctDotacion ?? 0) >= 80;
              const desGood = f.pctDesercion <= 25;
              return (
                <div
                  key={f.nombre}
                  className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] hover:border-cyan-500/35 transition-all space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[11px] font-black text-[var(--text-primary)] leading-tight line-clamp-2" title={f.nombre}>
                      {f.nombre}
                    </span>
                    <span className={`shrink-0 w-2 h-2 rounded-full mt-1 ${f.estadoFormador === 'ACTIVO' ? 'bg-emerald-400' : 'bg-slate-500'}`} title={f.estadoFormador} />
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border-subtle)]">
                    <div>
                      <div className={`text-sm font-black font-mono ${f.pctDotacion === null ? 'text-[var(--text-muted)]' : (dotGood ? 'text-emerald-400' : 'text-rose-400')}`}>
                        {f.pctDotacion !== null ? `${f.pctDotacion.toFixed(2)}%` : '—'}
                      </div>
                      <div className="text-[9px] uppercase font-bold text-[var(--text-muted)]">% Dotación</div>
                    </div>
                    <div>
                      <div className={`text-sm font-black font-mono ${desGood ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {f.pctDesercion.toFixed(2)}%
                      </div>
                      <div className="text-[9px] uppercase font-bold text-[var(--text-muted)]">% Deserción</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Fila Inferior: Matriz Heatmap Evolutivo de Formadores */}
      <div className="bg-[var(--surface)] p-5 rounded-2xl border border-[var(--border-subtle)] shadow-lg space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-cyan-400">
              RANKING - EVOLUTIVO DE FORMADORES
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Matriz histórica por periodo · {heatmapMetric === 'DOTACION' ? 'Verde ≥ 80% Dotación · Rojo < 80%' : 'Verde ≤ 25% · Ámbar 25–35% · Rojo > 35% Deserción'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Toggle Deserción | Dotación */}
            <div className="flex items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1 text-[11px]">
              <button
                type="button"
                onClick={() => setHeatmapMetric('DESERCION')}
                className={`px-3 py-1 rounded-lg font-black transition-all cursor-pointer ${
                  heatmapMetric === 'DESERCION'
                    ? 'bg-rose-600 text-white shadow-md shadow-rose-600/20'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                DESERCIÓN
              </button>
              <button
                type="button"
                onClick={() => setHeatmapMetric('DOTACION')}
                className={`px-3 py-1 rounded-lg font-black transition-all cursor-pointer ${
                  heatmapMetric === 'DOTACION'
                    ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                DOTACIÓN
              </button>
            </div>

            {/* Filtro ESTADO_FORMADOR */}
            <select
              value={estadoFormador}
              onChange={(e) => setEstadoFormador(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] outline-none cursor-pointer"
              title="Filtrar por estado actual del formador en Equipo Formación"
            >
              <option value="ACTIVO">Estado Formador: Activos</option>
              <option value="INACTIVO">Estado Formador: Inactivos / Cesados</option>
              <option value="ALL">Estado Formador: Todos</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[500px] border border-[var(--border-subtle)] rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--surface-elevated)] sticky top-0 z-20 text-[10px] uppercase font-black text-[var(--text-muted)] tracking-wider border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-3 px-3 sticky left-0 z-30 bg-[var(--surface-elevated)] min-w-[230px] border-r border-[var(--border-subtle)]">
                  Nombre Formador
                </th>
                {availablePeriods.map(p => (
                  <th key={p} className="py-3 px-2.5 text-center font-mono whitespace-nowrap">
                    {p}
                  </th>
                ))}
                <th className="py-3 px-3 text-right font-mono text-cyan-400">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {heatmapData.rows.map(row => (
                <tr key={row.nombre} className="hover:bg-[var(--surface-hover)] transition-colors">
                  <td className="py-2 px-3 sticky left-0 z-10 bg-[var(--surface)] font-bold text-[var(--text-primary)] border-r border-[var(--border-subtle)] whitespace-nowrap">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate max-w-[200px]" title={row.nombre}>{row.nombre}</span>
                      {row.estadoFormador === 'INACTIVO' && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-600/30 text-slate-400 border border-slate-600/40 font-mono">
                          CESADO
                        </span>
                      )}
                    </div>
                  </td>
                  {availablePeriods.map(p => {
                    const val = row.periodCells[p];
                    return (
                      <td key={p} className="py-1.5 px-1.5 text-center font-mono whitespace-nowrap">
                        {val !== null && val !== undefined ? (
                          <span className={`inline-block min-w-[66px] px-2 py-0.5 rounded-md text-[11px] font-black border ${getHeatCellClass(val)}`}>
                            {val.toFixed(2)}%
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)] opacity-40">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="py-2 px-3 text-right font-mono font-black whitespace-nowrap">
                    {row.totalMetric !== null && row.totalMetric !== undefined ? (
                      <span className={`${heatmapMetric === 'DOTACION' ? (row.totalMetric >= 80 ? 'text-emerald-400' : 'text-rose-400') : (row.totalMetric <= 25 ? 'text-emerald-400' : 'text-rose-400')}`}>
                        {row.totalMetric.toFixed(2)}%
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {heatmapData.rows.length === 0 && (
                <tr>
                  <td colSpan={availablePeriods.length + 2} className="py-10 text-center text-[var(--text-muted)] font-mono">
                    No existen formadores que coincidan con el filtro aplicado.
                  </td>
                </tr>
              )}
            </tbody>
            {heatmapData.rows.length > 0 && (
              <tfoot className="bg-[var(--surface-elevated)] sticky bottom-0 z-20 border-t-2 border-[var(--border-strong)] font-black text-xs">
                <tr>
                  <td className="py-3 px-3 sticky left-0 z-30 bg-[var(--surface-elevated)] text-cyan-400 uppercase border-r border-[var(--border-subtle)]">
                    Total General
                  </td>
                  {availablePeriods.map(p => {
                    const tv = heatmapData.totalsRow[p];
                    return (
                      <td key={p} className="py-3 px-2 text-center font-mono text-[var(--text-primary)] whitespace-nowrap">
                        {tv !== null && tv !== undefined ? `${tv.toFixed(2)}%` : '—'}
                      </td>
                    );
                  })}
                  <td className="py-3 px-3 text-right font-mono text-cyan-400 whitespace-nowrap">
                    {heatmapData.grandTotalMetric !== null && heatmapData.grandTotalMetric !== undefined
                      ? `${heatmapData.grandTotalMetric.toFixed(2)}%`
                      : '—'}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
