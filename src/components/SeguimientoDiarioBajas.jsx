import { useMemo } from 'react'
import { buildSeguimientoBajas } from '../lib/seguimientoBajas'

const cell = 'px-3 py-2 border-b border-[var(--border-subtle)]'
const fechaCorta = fecha => fecha ? `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}` : '—'

export default function SeguimientoDiarioBajas({ bajas, asistencias, fase, onFaseChange }) {
  const { rows, dias, maxBajasDia, total, sinFecha } = useMemo(() => buildSeguimientoBajas(bajas, asistencias, fase), [bajas, asistencias, fase])
  const columnas = Array.from({ length: dias }, (_, index) => `D${index + 1}`)

  return (
    <section aria-labelledby="seguimiento-diario-bajas" className="flex min-h-0 flex-1 flex-col rounded-xl border border-[var(--border-normal)] bg-[var(--bg-surface)]">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] p-4">
        <div>
          <h2 id="seguimiento-diario-bajas" className="text-sm font-bold">Bajas de capacitación por formador y día</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">D1, D2 y los siguientes siguen las fechas registradas en Control de Asistencia para cada grupo. Un 0 indica que ese día no hubo bajas.</p>
        </div>
        <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
          Fase
          <select value={fase} onChange={event => onFaseChange(event.target.value)} className="rounded-lg border border-[var(--border-normal)] bg-[var(--bg-elevated)] px-2 py-1.5 text-[var(--text-primary)]">
            <option value="TODAS">Todas las fases</option>
            <option value="TEÓRICA">Teórica</option>
            <option value="OJT">OJT</option>
          </select>
        </label>
      </header>

      {rows.length === 0 ? (
        <p className="py-10 text-center text-xs text-[var(--text-muted)]">No hay bajas de capacitación para los filtros seleccionados.</p>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-auto custom-scrollbar">
            <table aria-labelledby="seguimiento-diario-bajas" className="min-w-full border-separate border-spacing-0 text-left text-xs tabular-nums">
              <thead className="sticky top-0 z-20 bg-[var(--table-head-bg)] text-[var(--text-secondary)]">
                <tr>
                  <th scope="col" className={`${cell} sticky left-0 z-10 min-w-44 bg-[var(--table-head-bg)]`}>Formador</th>
                  {['Segmento', 'Campaña', 'Grupo'].map(label => <th key={label} scope="col" className={cell}>{label}</th>)}
                  <th scope="col" className={`${cell} whitespace-nowrap text-center`}>Primera baja</th>
                  <th scope="col" className={`${cell} text-center`}>Total</th>
                  {columnas.map(label => <th key={label} scope="col" className={`${cell} min-w-11 text-center`}>{label}</th>)}
                  {sinFecha > 0 && <th scope="col" className={`${cell} whitespace-nowrap text-center`}>Sin fecha</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.key} className="hover:bg-[var(--bg-muted)]">
                    <th scope="row" className={`${cell} sticky left-0 z-10 bg-[var(--bg-surface)] font-semibold`}>{row.formador}</th>
                    <td className={`${cell} whitespace-nowrap`}>{row.segmento}</td>
                    <td className={`${cell} min-w-40`}>{row.campana}</td>
                    <td className={`${cell} whitespace-nowrap font-mono text-[var(--accent)]`}>
                      {row.grupo}
                      {row.periodo && <span className="block text-[10px] text-[var(--text-muted)]">{row.periodo}</span>}
                    </td>
                    <td className={`${cell} text-center`} title={row.primeraBaja}>{fechaCorta(row.primeraBaja)}</td>
                    <td className={`${cell} text-center font-bold`}>{row.total}</td>
                    {columnas.map((label, index) => {
                      const [fecha, count] = row.detalle[index] || []
                      const estilo = count > 0 ? { backgroundColor: `rgb(244 63 94 / ${0.10 + 0.27 * count / maxBajasDia})` } : undefined
                      return (
                        <td key={label} className={`${cell} text-center`} style={estilo} title={fecha ? `${fecha}: ${count} ${count === 1 ? 'baja' : 'bajas'}` : undefined}>
                          <span className={count > 0 ? 'font-semibold' : 'text-[var(--text-muted)]'}>{count ?? '—'}</span>
                          {fecha && <span className="block text-[10px] text-[var(--text-muted)]">{fechaCorta(fecha)}</span>}
                        </td>
                      )
                    })}
                    {sinFecha > 0 && <td className={`${cell} text-center`}>{row.sinFecha || '—'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="shrink-0 border-t border-[var(--border-subtle)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
            <strong className="text-[var(--text-primary)]">{total}</strong> {total === 1 ? 'baja' : 'bajas'} en el corte{sinFecha > 0 && ` · ${sinFecha} sin fecha`}
          </footer>
        </>
      )}
    </section>
  )
}
