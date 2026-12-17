import { Fragment, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { resumirAvanceGrupal } from '../lib/metasNomina'
import Card from './ui/Card'

const number = new Intl.NumberFormat('es-PE')
const percent = new Intl.NumberFormat('es-PE', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
const cell = 'border-b border-[var(--border-subtle)] px-3 py-2.5'
const headers = ['Grupos', 'Req.', 'Meta Día 0', 'Conectados Día 0', 'Cumplimiento Día 0', 'Meta Día 1', 'Conectados Día 1', 'Cumplimiento Día 1']

function Cumplimiento({ real, meta }) {
  const ratio = meta > 0 ? real / meta : null
  return (
    <td className={`${cell} text-right font-semibold ${ratio >= 1 ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : ''}`}>
      {ratio === null ? 'Sin meta' : percent.format(ratio)}
    </td>
  )
}

function ValoresGrupales({ row }) {
  return (
    <>
      <td className={`${cell} text-right`}>{number.format(row.grupos)}</td>
      <td className={`${cell} text-right`}>{number.format(row.rq)}</td>
      <td className={`${cell} text-right`}>{number.format(row.metaDia0)}</td>
      <td className={`${cell} text-right`}>{number.format(row.dia0)}</td>
      <Cumplimiento real={row.dia0} meta={row.metaDia0} />
      <td className={`${cell} text-right`}>{number.format(row.metaDia1)}</td>
      <td className={`${cell} text-right`}>{number.format(row.dia1)}</td>
      <Cumplimiento real={row.dia1} meta={row.metaDia1} />
    </>
  )
}

function Expandir({ abierto, onClick, children }) {
  const Chevron = abierto ? ChevronDown : ChevronRight
  return (
    <button type="button" aria-expanded={abierto} onClick={onClick} className="inline-flex items-center gap-1.5 text-left hover:text-[var(--accent)]">
      <Chevron size={14} aria-hidden="true" /> {children}
    </button>
  )
}

export default function MetasAvanceGrupal({ grupos, getPeriodo, getSemana, getGroupKey }) {
  const { semanas, total } = useMemo(() => resumirAvanceGrupal(grupos, getPeriodo, getSemana, getGroupKey), [grupos, getPeriodo, getSemana, getGroupKey])
  const [semanasCerradas, setSemanasCerradas] = useState({})
  const [detalleAbierto, setDetalleAbierto] = useState(null)

  return (
    <Card noPadding>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-xs tabular-nums">
          <caption className="px-4 py-3 text-left text-sm font-bold">Avance grupal por semana y modalidad</caption>
          <thead className="bg-[var(--table-head-bg)] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" className={cell}>Semana / Modalidad</th>
              {headers.map(header => <th key={header} scope="col" className={`${cell} text-right`}>{header}</th>)}
            </tr>
          </thead>
          <tbody>
            {semanas.length === 0 && <tr><td colSpan={9} className={`${cell} text-[var(--text-muted)]`}>No hay grupos de Capacidad para este corte.</td></tr>}
            {semanas.map(row => (
              <Fragment key={row.key}>
                <tr className="bg-[var(--bg-muted)] font-bold">
                  <th scope="row" className={cell}>
                    <Expandir abierto={!semanasCerradas[row.key]} onClick={() => setSemanasCerradas(prev => ({ ...prev, [row.key]: !prev[row.key] }))}>
                      {row.semana} · {row.periodo}
                    </Expandir>
                  </th>
                  <ValoresGrupales row={row} />
                </tr>
                {!semanasCerradas[row.key] && [...row.modalidades.values()].sort((a, b) => a.modalidad.localeCompare(b.modalidad, 'es')).map(modalidad => {
                  const key = JSON.stringify([row.key, modalidad.modalidad])
                  const abierto = detalleAbierto === key
                  return (
                    <Fragment key={key}>
                      <tr>
                        <th scope="row" className={`${cell} pl-7 font-semibold`}>
                          <Expandir abierto={abierto} onClick={() => setDetalleAbierto(abierto ? null : key)}>{modalidad.modalidad}</Expandir>
                        </th>
                        <ValoresGrupales row={modalidad} />
                      </tr>
                      {abierto && modalidad.detalle.map(item => (
                        <tr key={item.id}>
                          <th scope="row" className={`${cell} pl-12 font-medium whitespace-normal min-w-52`}>
                            {item.group.grupo_codigo} · {item.group.campana_nombre || item.group.campana}
                          </th>
                          <ValoresGrupales row={item} />
                        </tr>
                      ))}
                    </Fragment>
                  )
                })}
              </Fragment>
            ))}
          </tbody>
          {total.grupos > 0 && (
            <tfoot className="bg-[var(--bg-muted)] font-bold">
              <tr><th scope="row" className={cell}>Total del corte</th><ValoresGrupales row={total} /></tr>
            </tfoot>
          )}
        </table>
      </div>
    </Card>
  )
}
