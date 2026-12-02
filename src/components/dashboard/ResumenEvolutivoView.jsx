import React, { useMemo, useState } from 'react';
import {
  ComposedChart,
  AreaChart,
  Area,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
  Legend
} from 'recharts';
import { TrendingUp, Layers, Table as TableIcon, Calendar, Filter } from 'lucide-react';

/**
 * Vista "Evolutivo - Periodo" para Resumen Capacitación:
 * 1) Combo Barras + Línea: % Dotación vs % Deserción por Periodo
 * 2) Área multi-serie: % Deserción Global, % Deserción Teórica (CT), % Deserción OJT
 * 3) Tabla Semaforizada: Campaña / Desagregado por GPE - Tipos de Deserción
 */
export default function ResumenEvolutivoView({
  data = [],
  filters = {},
  getGrupoRq,
  periodAxis = 'CAP',
  onChangePeriodAxis,
  includeHistoric = true,
  onToggleHistoric,
  periodSeriesOutRef = null,
  desercionTableOutRef = null,
}) {
  const [tableMode, setTableMode] = useState('CAMPANA'); // 'CAMPANA' | 'GPE'

  const getPeriodKey = (d) => {
    if (!d) return '';
    if (periodAxis === 'CAP') {
      const cap = String(d.periodo_capacitacion || '').replace(/\D/g, '').trim();
      if (cap.length === 6) return cap;
    }
    const ing = String(d.periodo_ingreso_op || d.periodo || '').replace(/\D/g, '').trim();
    return ing.length === 6 ? ing : '';
  };

  // Cohorte base con filtros globales (respetando periodos seleccionados si los hay)
  const scopedData = useMemo(() => {
    const hasPeriodoFilter = Array.isArray(filters.periodo) && filters.periodo.length > 0;
    return (data || []).filter(d => {
      const pKey = getPeriodKey(d);
      if (!pKey) return false;
      if (!includeHistoric && pKey < '202608') return false;
      if (hasPeriodoFilter) {
        const pIng = String(d.periodo_ingreso_op || d.periodo || '').replace(/\D/g, '').trim();
        const pCap = String(d.periodo_capacitacion || '').replace(/\D/g, '').trim();
        if (!filters.periodo.includes(pIng) && !filters.periodo.includes(pCap)) return false;
      }
      return true;
    });
  }, [data, filters.periodo, periodAxis, includeHistoric]);

  // Serie mensual por Periodo
  const periodSeries = useMemo(() => {
    const map = new Map();

    scopedData.forEach(d => {
      const p = getPeriodKey(d);
      if (!p) return;
      if (!map.has(p)) {
        map.set(p, {
          periodo: p,
          rq: 0,
          iopFtes: 0,
          dia1: 0,
          desCt: 0,
          desOjt: 0,
          grupos: 0,
        });
      }
      const acc = map.get(p);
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

    const rows = Array.from(map.values())
      .sort((a, b) => a.periodo.localeCompare(b.periodo))
      .map(item => {
        const desertoresTotal = item.desCt + item.desOjt;
        const qIniciaOjt = Math.max(0, item.dia1 - item.desCt);
        const pctDotacion = item.rq > 0 ? Number(((item.iopFtes / item.rq) * 100).toFixed(2)) : (item.iopFtes > 0 ? 100 : 0);
        const pctDesercion = item.dia1 > 0 ? Number(((desertoresTotal / item.dia1) * 100).toFixed(2)) : 0;
        const pctDesercionCT = item.dia1 > 0 ? Number(((item.desCt / item.dia1) * 100).toFixed(2)) : 0;
        const pctDesercionOJT = qIniciaOjt > 0 ? Number(((item.desOjt / qIniciaOjt) * 100).toFixed(2)) : 0;

        return {
          ...item,
          desertoresTotal,
          qIniciaOjt,
          pctDotacion,
          pctDesercion,
          pctDesercionCT,
          pctDesercionOJT,
          labelDotacion: `${pctDotacion.toFixed(1)}%`,
          labelDesercion: `${pctDesercion.toFixed(1)}%`,
        };
      });

    if (periodSeriesOutRef) periodSeriesOutRef.current = rows;
    return rows;
  }, [scopedData, periodAxis, getGrupoRq, periodSeriesOutRef]);

  // Tabla inferior: Tipos de deserción por Campaña o Desagregado por GPE
  const tableData = useMemo(() => {
    const map = new Map();

    scopedData.forEach(d => {
      const camp = String(d.campana || 'SIN CAMPAÑA').trim();
      const gpe = String(d.grupo_codigo || d.codigo || '—').trim();
      const pKey = getPeriodKey(d);
      const key = tableMode === 'CAMPANA' ? camp : `${camp}|||${gpe}|||${pKey}`;

      if (!map.has(key)) {
        map.set(key, {
          key,
          campana: camp,
          gpe: tableMode === 'GPE' ? gpe : null,
          periodo: tableMode === 'GPE' ? pKey : null,
          formador: tableMode === 'GPE' ? (d.formador || 'Sin Asignar') : null,
          dia1: 0,
          desCt: 0,
          desOjt: 0,
          grupos: 0,
        });
      }
      const acc = map.get(key);
      acc.grupos += 1;
      const isCapExcl = Boolean(d.is_capacitacion || d.is_excluido_dia1);
      if (!isCapExcl) {
        acc.dia1 += Number(d.asistio_dia1) || 0;
      }
      acc.desCt += Number(d.desertores_ct) || 0;
      acc.desOjt += Number(d.desertores_ojt) || 0;
    });

    const rows = Array.from(map.values())
      .map(item => {
        const desertores = item.desCt + item.desOjt;
        const qIniciaOjt = Math.max(0, item.dia1 - item.desCt);
        const pctCT = item.dia1 > 0 ? Number(((item.desCt / item.dia1) * 100).toFixed(2)) : 0;
        const pctOJT = qIniciaOjt > 0 ? Number(((item.desOjt / qIniciaOjt) * 100).toFixed(2)) : 0;
        const pctGlobal = item.dia1 > 0 ? Number(((desertores / item.dia1) * 100).toFixed(2)) : 0;
        return {
          ...item,
          desertores,
          qIniciaOjt,
          pctCT,
          pctOJT,
          pctGlobal,
        };
      })
      .filter(r => r.dia1 > 0 || r.desertores > 0)
      .sort((a, b) => b.desertores - a.desertores || b.pctGlobal - a.pctGlobal);

    const totals = rows.reduce(
      (acc, r) => {
        acc.dia1 += r.dia1;
        acc.desCt += r.desCt;
        acc.desOjt += r.desOjt;
        acc.desertores += r.desertores;
        return acc;
      },
      { dia1: 0, desCt: 0, desOjt: 0, desertores: 0 }
    );
    const totQIniciaOjt = Math.max(0, totals.dia1 - totals.desCt);
    totals.pctCT = totals.dia1 > 0 ? Number(((totals.desCt / totals.dia1) * 100).toFixed(2)) : 0;
    totals.pctOJT = totQIniciaOjt > 0 ? Number(((totals.desOjt / totQIniciaOjt) * 100).toFixed(2)) : 0;
    totals.pctGlobal = totals.dia1 > 0 ? Number(((totals.desertores / totals.dia1) * 100).toFixed(2)) : 0;

    if (desercionTableOutRef) desercionTableOutRef.current = rows;
    return { rows, totals };
  }, [scopedData, tableMode, periodAxis, desercionTableOutRef]);

  const pctBadgeStyle = (val) => {
    if (val > 35) return 'bg-rose-500/90 text-white border-rose-400/50';
    if (val > 25) return 'bg-amber-500/85 text-slate-950 border-amber-400/50';
    return 'bg-emerald-500/80 text-white border-emerald-400/50';
  };

  const ComboTooltip = ({ active, payload, label }) => {
    if (!active || !payload || !payload.length) return null;
    const row = payload[0]?.payload;
    if (!row) return null;
    return (
      <div className="bg-[var(--surface-elevated)] border border-[var(--border-strong)] rounded-xl p-3 shadow-2xl text-xs space-y-1.5 min-w-[210px]">
        <div className="font-black text-cyan-400 border-b border-[var(--border-subtle)] pb-1 flex items-center justify-between">
          <span>PERIODO {label}</span>
          <span className="text-[10px] text-[var(--text-muted)] font-mono">{row.grupos} aulas</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[var(--text-secondary)]">% Dotación:</span>
          <span className={`font-black font-mono ${row.pctDotacion >= 80 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {row.pctDotacion.toFixed(2)}%
          </span>
        </div>
        <div className="flex justify-between gap-4 text-[11px] text-[var(--text-muted)]">
          <span>I-OP / RQ FTE:</span>
          <span className="font-mono">{row.iopFtes.toFixed(1)} / {row.rq.toFixed(1)}</span>
        </div>
        <div className="flex justify-between gap-4 pt-1 border-t border-[var(--border-subtle)]">
          <span className="text-[var(--text-secondary)]">% Deserción:</span>
          <span className="font-black font-mono text-rose-400">{row.pctDesercion.toFixed(2)}%</span>
        </div>
        <div className="flex justify-between gap-4 text-[11px] text-[var(--text-muted)]">
          <span>Desertores / Día 1:</span>
          <span className="font-mono">{row.desertoresTotal} / {row.dia1}</span>
        </div>
      </div>
    );
  };

  const DesercionTooltip = ({ active, payload, label }) => {
    if (!active || !payload || !payload.length) return null;
    const row = payload[0]?.payload;
    if (!row) return null;
    return (
      <div className="bg-[var(--surface-elevated)] border border-[var(--border-strong)] rounded-xl p-3 shadow-2xl text-xs space-y-1.5 min-w-[220px]">
        <div className="font-black text-cyan-400 border-b border-[var(--border-subtle)] pb-1">
          DESERCIÓN · PERIODO {label}
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-sky-400 font-semibold">Global:</span>
          <span className="font-black font-mono text-[var(--text-primary)]">{row.pctDesercion.toFixed(2)}% ({row.desertoresTotal}/{row.dia1})</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-indigo-400 font-semibold">Teórica (CT):</span>
          <span className="font-black font-mono text-[var(--text-primary)]">{row.pctDesercionCT.toFixed(2)}% ({row.desCt}/{row.dia1})</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-amber-400 font-semibold">OJT:</span>
          <span className="font-black font-mono text-[var(--text-primary)]">{row.pctDesercionOJT.toFixed(2)}% ({row.desOjt}/{row.qIniciaOjt})</span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Barra de controles del Evolutivo */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--surface)] px-4 py-3 rounded-2xl border border-[var(--border-subtle)] shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
            <TrendingUp className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-[var(--text-primary)] uppercase tracking-wide">
              Evolutivo - Informe de Capacitación
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Tendencia mensual de Dotación vs Deserción y desglose por tipo de baja ({scopedData.length} cohortes)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-[var(--surface-elevated)] p-1 rounded-xl border border-[var(--border-subtle)] text-[11px]">
            <Calendar className="w-3.5 h-3.5 text-cyan-400 ml-1.5 mr-1" />
            <button
              type="button"
              onClick={() => onChangePeriodAxis?.('CAP')}
              className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                periodAxis === 'CAP'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Periodo Cap.
            </button>
            <button
              type="button"
              onClick={() => onChangePeriodAxis?.('INGRESO')}
              className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                periodAxis === 'INGRESO'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Periodo Ingreso OP
            </button>
          </div>

          <button
            type="button"
            onClick={() => onToggleHistoric?.(!includeHistoric)}
            className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              includeHistoric
                ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                : 'bg-[var(--surface-elevated)] text-[var(--text-muted)] border-[var(--border-subtle)]'
            }`}
            title="Incluir o excluir periodos previos al corte oficial (ej. 202607)"
          >
            <Filter className="w-3.5 h-3.5" />
            {includeHistoric ? 'Serie Completa (desde 202607)' : 'Solo Corte ≥ 202608'}
          </button>
        </div>
      </div>

      {/* Gráfico 1: Evolutivo Dotación y Deserción */}
      <div className="bg-[var(--surface)] p-5 rounded-2xl border border-[var(--border-subtle)] shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-cyan-400">
              EVOLUTIVO - DOTACIÓN Y DESERCIÓN
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Barras: % Cumplimiento Dotación (Verde ≥80% · Rojo &lt;80%) · Línea: % Deserción Global
            </p>
          </div>
          <span className="text-[10px] font-mono px-2.5 py-1 rounded-md bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
            Eje: {periodAxis === 'CAP' ? 'PERIODO_CAP' : 'PERIODO_INGRESO_OP'}
          </span>
        </div>

        {periodSeries.length === 0 ? (
          <div className="h-[260px] flex items-center justify-center text-xs text-[var(--text-muted)] font-mono">
            No hay periodos con datos para los filtros seleccionados
          </div>
        ) : (
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={periodSeries} margin={{ top: 24, right: 20, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis
                  dataKey="periodo"
                  tick={{ fill: '#94A3B8', fontSize: 11, fontWeight: 700 }}
                  axisLine={{ stroke: 'rgba(148,163,184,0.2)' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#94A3B8', fontSize: 10 }}
                  tickFormatter={(v) => `${v}%`}
                  axisLine={false}
                  tickLine={false}
                />
                <RechartsTooltip content={<ComboTooltip />} />
                <Legend
                  wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }}
                  formatter={(v) => <span className="text-[var(--text-secondary)] font-semibold">{v}</span>}
                />
                <Bar dataKey="pctDotacion" name="% Dotación" radius={[8, 8, 0, 0]} maxBarSize={72}>
                  {periodSeries.map((entry, index) => (
                    <Cell
                      key={`bar-${index}`}
                      fill={entry.pctDotacion >= 80 ? '#10B981' : '#EF4444'}
                      fillOpacity={0.9}
                    />
                  ))}
                  <LabelList
                    dataKey="labelDotacion"
                    position="top"
                    fill="#E2E8F0"
                    fontSize={11}
                    fontWeight={800}
                  />
                </Bar>
                <Line
                  type="monotone"
                  dataKey="pctDesercion"
                  name="% Deserción Global"
                  stroke="#F43F5E"
                  strokeWidth={3}
                  dot={{ r: 5, fill: '#F43F5E', stroke: '#0F172A', strokeWidth: 2 }}
                  activeDot={{ r: 7 }}
                >
                  <LabelList
                    dataKey="labelDesercion"
                    position="top"
                    offset={10}
                    fill="#FDA4AF"
                    fontSize={10}
                    fontWeight={700}
                  />
                </Line>
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Gráfico 2: Evolutivo Tipos de Deserción */}
      <div className="bg-[var(--surface)] p-5 rounded-2xl border border-[var(--border-subtle)] shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-indigo-400">
              EVOLUTIVO - TIPOS DE DESERCIÓN
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Comparativa mensual entre Deserción Global, Teórica (Aula/CT) y OJT
            </p>
          </div>
        </div>

        {periodSeries.length === 0 ? (
          <div className="h-[240px] flex items-center justify-center text-xs text-[var(--text-muted)] font-mono">
            Sin datos de deserción para el periodo seleccionado
          </div>
        ) : (
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={periodSeries} margin={{ top: 20, right: 20, left: 0, bottom: 5 }}>
                <defs>
                  <linearGradient id="gradGlobalDes" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#38BDF8" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="gradTeoricaDes" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366F1" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#6366F1" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="gradOjtDes" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis
                  dataKey="periodo"
                  tick={{ fill: '#94A3B8', fontSize: 11, fontWeight: 700 }}
                  axisLine={{ stroke: 'rgba(148,163,184,0.2)' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fill: '#94A3B8', fontSize: 10 }}
                  tickFormatter={(v) => `${v}%`}
                  axisLine={false}
                  tickLine={false}
                />
                <RechartsTooltip content={<DesercionTooltip />} />
                <Legend
                  wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }}
                  formatter={(v) => <span className="text-[var(--text-secondary)] font-semibold">{v}</span>}
                />
                <Area
                  type="monotone"
                  dataKey="pctDesercion"
                  name="% Deserción Global"
                  stroke="#38BDF8"
                  strokeWidth={2.5}
                  fill="url(#gradGlobalDes)"
                  dot={{ r: 4, fill: '#38BDF8' }}
                />
                <Area
                  type="monotone"
                  dataKey="pctDesercionCT"
                  name="% Deserción Teórica (CT)"
                  stroke="#6366F1"
                  strokeWidth={2.5}
                  strokeDasharray="4 3"
                  fill="url(#gradTeoricaDes)"
                  dot={{ r: 4, fill: '#6366F1' }}
                />
                <Area
                  type="monotone"
                  dataKey="pctDesercionOJT"
                  name="% Deserción OJT"
                  stroke="#F59E0B"
                  strokeWidth={2.5}
                  strokeDasharray="2 2"
                  fill="url(#gradOjtDes)"
                  dot={{ r: 4, fill: '#F59E0B' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Tabla Inferior: Campaña y Grupo - Tipos de Deserción */}
      <div className="bg-[var(--surface)] p-5 rounded-2xl border border-[var(--border-subtle)] shadow-lg space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-cyan-400 flex items-center gap-2">
              <TableIcon className="w-4 h-4" />
              CAMPAÑA Y GRUPO - TIPOS DE DESERCIÓN
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Detalle comparativo de bajas en teoría vs OJT y tasa de deserción semaforizada
            </p>
          </div>

          <div className="flex items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1 text-[11px]">
            <button
              type="button"
              onClick={() => setTableMode('CAMPANA')}
              className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                tableMode === 'CAMPANA'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Agrupado Campaña
            </button>
            <button
              type="button"
              onClick={() => setTableMode('GPE')}
              className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                tableMode === 'GPE'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/35'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
              }`}
            >
              Desagregado por GPE
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px] border border-[var(--border-subtle)] rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--surface-elevated)] sticky top-0 z-10 text-[10px] uppercase font-black text-[var(--text-muted)] tracking-wider border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-3 px-3">Campaña</th>
                {tableMode === 'GPE' && <th className="py-3 px-3">Grupo / GPE</th>}
                {tableMode === 'GPE' && <th className="py-3 px-2 text-center">Periodo</th>}
                <th className="py-3 px-2 text-right">Día 1</th>
                <th className="py-3 px-2 text-right">Desertores Teórica</th>
                <th className="py-3 px-2 text-right">Desertores OJT</th>
                <th className="py-3 px-2 text-right">Total Desertores</th>
                <th className="py-3 px-2 text-right">% Deserción Teórica</th>
                <th className="py-3 px-2 text-right">% Deserción OJT</th>
                <th className="py-3 px-3 text-right">% Deserción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {tableData.rows.map(r => (
                <tr key={r.key} className="hover:bg-[var(--surface-hover)] transition-colors font-medium">
                  <td className="py-2.5 px-3 font-bold text-[var(--text-primary)]">{r.campana}</td>
                  {tableMode === 'GPE' && (
                    <td className="py-2.5 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap">{r.gpe}</td>
                  )}
                  {tableMode === 'GPE' && (
                    <td className="py-2.5 px-2 text-center font-mono text-[var(--text-muted)]">{r.periodo}</td>
                  )}
                  <td className="py-2.5 px-2 text-right font-mono text-[var(--text-secondary)]">{r.dia1}</td>
                  <td className="py-2.5 px-2 text-right font-mono text-indigo-300 font-bold">{r.desCt}</td>
                  <td className="py-2.5 px-2 text-right font-mono text-amber-300 font-bold">{r.desOjt}</td>
                  <td className="py-2.5 px-2 text-right font-mono text-rose-400 font-black">{r.desertores}</td>
                  <td className="py-2.5 px-2 text-right font-mono">
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-black border ${pctBadgeStyle(r.pctCT)}`}>
                      {r.pctCT.toFixed(2)}%
                    </span>
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono">
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-black border ${pctBadgeStyle(r.pctOJT)}`}>
                      {r.pctOJT.toFixed(2)}%
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-black border ${pctBadgeStyle(r.pctGlobal)}`}>
                      {r.pctGlobal.toFixed(2)}%
                    </span>
                  </td>
                </tr>
              ))}
              {tableData.rows.length === 0 && (
                <tr>
                  <td colSpan={tableMode === 'GPE' ? 10 : 8} className="py-10 text-center text-[var(--text-muted)] font-mono">
                    No existen registros con los filtros aplicados.
                  </td>
                </tr>
              )}
            </tbody>
            {tableData.rows.length > 0 && (
              <tfoot className="bg-[var(--surface-elevated)] sticky bottom-0 border-t-2 border-[var(--border-strong)] font-black text-xs">
                <tr>
                  <td className="py-3 px-3 text-cyan-400 uppercase" colSpan={tableMode === 'GPE' ? 3 : 1}>
                    Total General
                  </td>
                  <td className="py-3 px-2 text-right font-mono text-[var(--text-primary)]">{tableData.totals.dia1}</td>
                  <td className="py-3 px-2 text-right font-mono text-indigo-300">{tableData.totals.desCt}</td>
                  <td className="py-3 px-2 text-right font-mono text-amber-300">{tableData.totals.desOjt}</td>
                  <td className="py-3 px-2 text-right font-mono text-rose-400">{tableData.totals.desertores}</td>
                  <td className="py-3 px-2 text-right font-mono text-[var(--text-primary)]">{tableData.totals.pctCT.toFixed(2)}%</td>
                  <td className="py-3 px-2 text-right font-mono text-[var(--text-primary)]">{tableData.totals.pctOJT.toFixed(2)}%</td>
                  <td className="py-3 px-3 text-right font-mono text-rose-400">{tableData.totals.pctGlobal.toFixed(2)}%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
