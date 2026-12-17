import { Fragment, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { modalidadMetas, resumirCumplimientoDia1 } from '../lib/metasNomina'
import Card from './ui/Card'
import MetasAvanceGrupal from './MetasAvanceGrupal'

const number = new Intl.NumberFormat('es-PE')
const percent = new Intl.NumberFormat('es-PE', { style: 'percent', maximumFractionDigits: 2 })
const cell = 'px-4 py-2.5 border-b border-[var(--border-subtle)]'
const metricHeaders = ['Meta individual', 'Conectados reales', 'Cumplimiento real', 'Conectados con tope', 'Cumplimiento con tope']

export function ParticipacionRyS({ tipo }) {
  const color = tipo === 'Apoyo'
    ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
    : 'bg-[var(--accent)]/10 text-[var(--accent)]'
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${color}`}>{tipo}</span>
}

function MetricasDia1({ row }) {
  const cumplimiento = row.meta > 0 ? (row.real - row.sinMeta) / row.meta : null
  const cumplimientoTope = row.meta > 0 ? row.tope / row.meta : null
  return (
    <>
      <td className={`${cell} text-right`}>{row.meta > 0 ? number.format(row.meta) : '—'}</td>
      <td className={`${cell} text-right`}>
        {number.format(row.real)}
        {row.sinMeta > 0 && <span className="block text-[10px] text-[var(--text-muted)]">{number.format(row.sinMeta)} sin meta</span>}
      </td>
      <td className={`${cell} text-right font-semibold`}>{cumplimiento === null ? 'Sin meta' : percent.format(cumplimiento)}</td>
      <td className={`${cell} text-right`}>{cumplimientoTope === null ? '—' : number.format(row.tope)}</td>
      <td className={`${cell} text-right font-semibold`}>{cumplimientoTope === null ? 'Sin meta' : percent.format(cumplimientoTope)}</td>
    </>
  )
}

function TablaDia1({ title, headers, total, children }) {
  return (
    <Card noPadding>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-xs tabular-nums">
          <caption className="px-4 py-3 text-left text-sm font-bold">{title}</caption>
          <thead className="bg-[var(--table-head-bg)] text-[var(--text-secondary)]">
            <tr>
              {headers.map(header => <th key={header} scope="col" className={cell}>{header}</th>)}
              {metricHeaders.map(header => <th key={header} scope="col" className={`${cell} text-right`}>{header}</th>)}
            </tr>
          </thead>
          <tbody>{children}</tbody>
          {total && (
            <tfoot className="bg-[var(--bg-muted)] font-bold">
              <tr>
                <th scope="row" className={cell}>Total del corte</th>
                {headers.length === 3 && <td className={cell}>—</td>}
                <td className={cell}>{number.format(total.grupos)}</td>
                <MetricasDia1 row={total} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </Card>
  )
}

export default function MetasCumplimientoDia1({ grupos, getPeriodo, getSemana, getGroupKey }) {
  const [modalidad, setModalidad] = useState('')
  const [reclutadorAbierto, setReclutadorAbierto] = useState(null)
  const modalidades = useMemo(() => [...new Set(grupos.map(modalidadMetas))].sort(), [grupos])
  const modalidadVisible = modalidades.includes(modalidad) ? modalidad : ''
  const gruposVisibles = useMemo(() => modalidadVisible ? grupos.filter(grupo => modalidadMetas(grupo) === modalidadVisible) : grupos, [grupos, modalidadVisible])
  const { periodos, reclutadores, total } = useMemo(() => resumirCumplimientoDia1(gruposVisibles, getPeriodo), [gruposVisibles, getPeriodo])

  return (
    <section className="space-y-4" aria-label="Cumplimiento Día 1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
          Modalidad
          <select value={modalidadVisible} onChange={event => setModalidad(event.target.value)} className="form-input min-w-44">
            <option value="">Todas las modalidades</option>
            {modalidades.map(option => <option key={option}>{option}</option>)}
          </select>
        </label>
        <p className="text-sm text-[var(--text-secondary)]">
          <strong className="text-[var(--text-primary)]">{number.format(total.real + total.sinAtribuir)}</strong> conectados en Nómina · {number.format(total.sinAtribuir)} sin atribuir
        </p>
      </div>

      {total.grupos === 0 ? <p className="py-8 text-center text-sm text-[var(--text-muted)]">No hay grupos para los filtros seleccionados.</p> : (
        <>
          <MetasAvanceGrupal grupos={gruposVisibles} getPeriodo={getPeriodo} getSemana={getSemana} getGroupKey={getGroupKey} />
          <TablaDia1 title="Resumen por período y modalidad" headers={['Período', 'Modalidad', 'Grupos']} total={total}>
            {periodos.map(row => (
              <tr key={row.key}>
                <th scope="row" className={`${cell} font-semibold`}>{row.periodo}</th>
                <td className={cell}>{row.modalidad}</td>
                <td className={cell}>{number.format(row.grupos)}</td>
                <MetricasDia1 row={row} />
              </tr>
            ))}
          </TablaDia1>

          <TablaDia1 title="Detalle por reclutador" headers={['Reclutador', 'Grupos']} total={total}>
            {reclutadores.length === 0 && (
              <tr><td colSpan={7} className={`${cell} text-[var(--text-muted)]`}>Aún no hay reclutadores asignados ni conectados atribuidos en este corte.</td></tr>
            )}
            {reclutadores.map(reclutador => {
              const abierto = reclutadorAbierto === reclutador.id
              const Chevron = abierto ? ChevronDown : ChevronRight
              return (
                <Fragment key={reclutador.id}>
                  <tr className="hover:bg-[var(--bg-muted)]">
                    <th scope="row" className={cell}>
                      <button type="button" aria-expanded={abierto} onClick={() => setReclutadorAbierto(abierto ? null : reclutador.id)} className="inline-flex items-center gap-1.5 text-left font-semibold hover:text-[var(--accent)]">
                        <Chevron size={14} aria-hidden="true" /> {reclutador.nombre}
                      </button>
                      <span className="ml-2 inline-flex gap-1">
                        {[...new Set(reclutador.detalle.map(row => row.tipo))].map(tipo => <ParticipacionRyS key={tipo} tipo={tipo} />)}
                      </span>
                    </th>
                    <td className={cell}>{number.format(reclutador.grupos)}</td>
                    <MetricasDia1 row={reclutador} />
                  </tr>
                  {abierto && reclutador.detalle.map(row => (
                    <tr key={getGroupKey(row.group)} className="bg-[var(--bg-muted)]">
                      <th scope="row" className={`${cell} pl-9 font-medium`}>
                        <span className="mr-2">{row.group.grupo_codigo} · {row.group.campana_nombre || row.group.campana}</span>
                        <ParticipacionRyS tipo={row.tipo} />
                        <span className="block text-[10px] text-[var(--text-muted)]">{row.periodo} · {row.group.semana_label || row.group.semana || 'Sin semana'} · {row.modalidad}</span>
                      </th>
                      <td className={cell}>—</td>
                      <MetricasDia1 row={row} />
                    </tr>
                  ))}
                </Fragment>
              )
            })}
          </TablaDia1>
          <p className="text-xs text-[var(--text-secondary)]">
            El cumplimiento usa las asignaciones con meta. El tope se aplica por reclutador y grupo antes de sumar. Los grupos compartidos cuentan una vez en el total.
          </p>
        </>
      )}
    </section>
  )
}
