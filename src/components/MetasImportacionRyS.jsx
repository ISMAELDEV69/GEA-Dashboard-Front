import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FileUp, Loader2, X } from 'lucide-react'
import { saveGrupoMetas } from '../lib/dataService'
import { ingresoGrupoMetas, leerExcelMetasRyS, prepararImportacionMetas } from '../lib/importarMetasRyS'

const pageSize = 25
const control = 'rounded-lg border border-[var(--border-normal)] bg-[var(--bg-elevated)] px-2 py-1.5 text-sm text-[var(--text-primary)]'

function ImportRow({ row, reclutadores, resultado, actualizar, saving }) {
  const status = resultado?.ok ? 'Guardado' : row.nota || row.omitir ? 'Omitido' : row.issues.length ? 'Revisar' : row.cambio ? 'Listo' : 'Sin cambios'
  return (
    <tr className="border-t border-[var(--border-normal)] align-top">
      <td className="p-3 text-xs">{row.hoja} · {row.linea}</td>
      <td className="p-3">
        <div className="font-semibold">{row.grupo} · {row.campana}</div>
        <div className="text-xs text-[var(--text-secondary)]">
          {row.semana ? `SEM ${row.semana} · ` : ''}Ingreso OP {row.ingreso || 'sin identificar'}
        </div>
        {!row.nota && !row.omitir && row.options.length > 0 && (
          <select aria-label={`Grupo en ${row.id}`} disabled={resultado?.ok} value={row.clave} onChange={e => actualizar(row.id, { grupo: e.target.value })} className={`${control} mt-1 max-w-[17rem]`}>
            <option value="">Detectar automáticamente</option>
            {row.options.map(group => (
              <option key={group.clave} value={group.clave}>
                {group.campana_nombre || group.campana} · {group.semana_label || group.semana} · OP {ingresoGrupoMetas(group) || '—'}
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="p-3">
        <div>{row.responsable || 'Sin responsable'}</div>
        {!row.nota && !row.omitir && (
          <select aria-label={`Reclutador en ${row.id}`} disabled={resultado?.ok} value={row.rec?.id ?? ''} onChange={e => actualizar(row.id, { reclutador: e.target.value })} className={`${control} mt-1 max-w-[16rem]`}>
            <option value="">Detectar automáticamente</option>
            {reclutadores.map(rec => <option key={rec.id} value={rec.id}>{rec.nombre_completo || rec.alias}{rec.alias && rec.nombre_completo ? ` · ${rec.alias}` : ''}</option>)}
          </select>
        )}
      </td>
      <td className="p-3 text-right tabular-nums">
        <div>{row.rq ?? '—'}</div>
        {row.existente && Number(row.existente.meta_rq_individual) !== row.rq && <div className="text-xs text-[var(--text-secondary)]">Actual {row.existente.meta_rq_individual}</div>}
      </td>
      <td className="p-3 text-right tabular-nums">
        <div>{row.dia1 ?? '—'}</div>
        {row.existente && Number(row.existente.meta_dia_1_individual) !== row.dia1 && <div className="text-xs text-[var(--text-secondary)]">Actual {row.existente.meta_dia_1_individual}</div>}
      </td>
      <td className="p-3">
        {!row.nota && !row.omitir && row.rec && (
          <select aria-label={`Participación en ${row.id}`} disabled={resultado?.ok} value={row.tipo} onChange={e => actualizar(row.id, { tipo: e.target.value })} className={control}>
            <option value="titular">Titular</option>
            <option value="apoyo">Apoyo</option>
          </select>
        )}
      </td>
      <td className="p-3">
        <div className={status === 'Revisar' ? 'font-semibold text-amber-600 dark:text-amber-400' : 'font-semibold'}>{status}</div>
        {[...row.issues, ...row.notes].map(message => <div key={message} className="mt-1 text-xs text-[var(--text-secondary)]">{message}</div>)}
        {!row.nota && !resultado?.ok && (
          <button type="button" disabled={saving} onClick={() => actualizar(row.id, { omitir: !row.omitir })} className="mt-1 text-xs underline">
            {row.omitir ? 'Restaurar fila' : 'Omitir fila'}
          </button>
        )}
      </td>
    </tr>
  )
}

export default function MetasImportacionRyS({ grupos, reclutadores, onClose }) {
  const dialog = useRef(null)
  const [rows, setRows] = useState([])
  const [selecciones, setSelecciones] = useState({})
  const [periodo, setPeriodo] = useState('')
  const [soloRevisar, setSoloRevisar] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [pagina, setPagina] = useState(0)
  const [leyendo, setLeyendo] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [resultados, setResultados] = useState({})

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  const { preview, lotes, periodos } = useMemo(
    () => prepararImportacionMetas(rows, grupos, reclutadores, selecciones, periodo),
    [rows, grupos, reclutadores, selecciones, periodo],
  )
  const pendientes = preview.filter(row => !row.nota && !row.omitir && row.issues.length)
  const consulta = busqueda.trim().toLocaleLowerCase('es')
  const visible = (soloRevisar ? pendientes : preview).filter(row =>
    [row.grupo, row.campana, row.responsable, row.rec?.nombre_completo, row.hoja].some(value => value?.toLocaleLowerCase('es').includes(consulta)),
  )
  const paginaActual = Math.min(pagina, Math.max(0, Math.ceil(visible.length / pageSize) - 1))
  const porGuardar = lotes.filter(item => !resultados[item.clave]?.ok)

  const cargar = async event => {
    const file = event.target.files?.[0]
    if (!file) return
    setLeyendo(true)
    setError('')
    setRows([])
    setSelecciones({})
    setResultados({})
    setPeriodo('')
    setSoloRevisar(false)
    setBusqueda('')
    setPagina(0)
    try {
      setRows(await leerExcelMetasRyS(await file.arrayBuffer()))
    } catch (err) {
      setError(err.message || 'No se pudo leer el Excel.')
      event.target.value = ''
    } finally {
      setLeyendo(false)
    }
  }

  const actualizar = (id, patch) => setSelecciones(prev => ({ ...prev, [id]: { ...prev[id], ...patch } }))

  const guardar = async () => {
    if (saving || !porGuardar.length) return
    setSaving(true)
    let actualizados = 0
    for (const { group, clave, team } of porGuardar) {
      const nombre = `${group.grupo_codigo} · ${group.campana_nombre || group.campana}`
      try {
        await saveGrupoMetas(group.grupo_codigo, team, {
          version: group.equipo_version,
          periodo: group.periodo,
          semana: group.semana_label || group.semana,
          campana: group.campana_nombre || group.campana,
          lista_actual: group.lista_actual,
          conectados_dia_0: group.conectados_dia_0,
          conectados_dia_1_grupal: group.conectados_dia_1_grupal,
        }, { notificar: false })
        setResultados(prev => ({ ...prev, [clave]: { nombre, ok: true, mensaje: 'Guardado' } }))
        actualizados++
      } catch (err) {
        setResultados(prev => ({ ...prev, [clave]: { nombre, ok: false, mensaje: err.message || 'Error de guardado' } }))
      }
    }
    // Incluye fallos de versión para refrescar el equipo antes de un reintento.
    window.dispatchEvent(new CustomEvent('gea-data-mutation', { detail: { source: 'asignacion_equipo_rys', actualizados } }))
    setSaving(false)
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="importar-metas-rys"
      onCancel={event => { event.preventDefault(); if (!saving && !leyendo) onClose() }}
      className="m-auto max-h-[92dvh] w-[min(96vw,90rem)] max-w-none overflow-hidden rounded-2xl border border-[var(--border-normal)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-2xl backdrop:bg-black/65"
    >
      <div className="flex max-h-[92dvh] flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-[var(--border-normal)] p-4">
          <div>
            <h3 id="importar-metas-rys" className="flex items-center gap-2 text-lg font-bold"><FileUp size={19} /> Importar equipos y metas</h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">Revisa el grupo, el responsable, el RQ individual y la meta individual de Día 1 antes de guardar.</p>
          </div>
          <button type="button" aria-label="Cerrar" disabled={saving || leyendo} onClick={onClose} className={control}><X size={18} /></button>
        </header>
        <div className="min-h-0 overflow-auto p-4">
          <fieldset disabled={saving || leyendo} className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-end gap-4">
              <label className="grid gap-1 text-sm font-semibold">
                Archivo Excel
                <input type="file" accept=".xlsx,.xls" onChange={cargar} className={control} />
              </label>
              {rows.length > 0 && (
                <>
                  <label className="grid gap-1 text-sm font-semibold">
                    Ingreso a Operaciones
                    <select value={periodo} onChange={e => { setPeriodo(e.target.value); setPagina(0) }} className={control}>
                      <option value="">Todos los ingresos</option>
                      {periodos.map(item => <option value={item} key={item}>{item}</option>)}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 pb-1 text-sm">
                    <input type="checkbox" checked={soloRevisar} onChange={e => { setSoloRevisar(e.target.checked); setPagina(0) }} />
                    Solo por revisar
                  </label>
                  <label className="grid gap-1 text-sm font-semibold">
                    Buscar en la vista previa
                    <input type="search" placeholder="Grupo, campaña o reclutador" value={busqueda} onChange={e => { setBusqueda(e.target.value); setPagina(0) }} className={control} />
                  </label>
                </>
              )}
            </div>
            {leyendo && <p role="status" className="text-sm">Leyendo el Excel…</p>}
            {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
            {rows.length > 0 && (
              <>
                <p className="text-sm">
                  <strong>{porGuardar.length} grupos listos para guardar</strong> · {pendientes.length} filas por revisar · {visible.length} de {preview.length} filas visibles
                </p>
                <p className="text-xs text-[var(--text-secondary)]">Capacidad provee las metas grupales y Nómina los conectados. La importación agrega o actualiza integrantes y conserva el resto del equipo. Los grupos con alguna fila pendiente quedan en revisión.</p>
                {visible.length ? (
                  <div className="overflow-x-auto rounded-xl border border-[var(--border-normal)]">
                    <table className="w-full text-sm">
                      <thead className="bg-[var(--bg-muted)] text-left text-xs">
                        <tr>{['Hoja y fila', 'Grupo y campaña', 'Reclutador', 'RQ indiv.', 'Día 1 indiv.', 'Participación', 'Estado'].map(label => <th key={label} scope="col" className="p-3">{label}</th>)}</tr>
                      </thead>
                      <tbody>
                        {visible.slice(paginaActual * pageSize, (paginaActual + 1) * pageSize).map(row => (
                          <ImportRow key={row.id} row={row} reclutadores={reclutadores} resultado={resultados[row.clave]} actualizar={actualizar} saving={saving} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="text-sm text-[var(--text-secondary)]">Sin filas para este filtro.</p>}
                {visible.length > pageSize && (
                  <div className="flex items-center justify-end gap-3 text-xs">
                    <button type="button" className={control} disabled={paginaActual === 0} onClick={() => setPagina(paginaActual - 1)}>Anterior</button>
                    <span>Página {paginaActual + 1} de {Math.ceil(visible.length / pageSize)}</span>
                    <button type="button" className={control} disabled={(paginaActual + 1) * pageSize >= visible.length} onClick={() => setPagina(paginaActual + 1)}>Siguiente</button>
                  </div>
                )}
              </>
            )}
          </fieldset>
          {Object.keys(resultados).length > 0 && (
            <section className="mt-4 border-t border-[var(--border-normal)] pt-3 text-sm" aria-label="Resultado del guardado" aria-live="polite">
              <h4 className="font-bold">Resultado del guardado</h4>
              <ul className="mt-1 space-y-1">
                {Object.entries(resultados).map(([clave, item]) => (
                  <li key={clave} className={item.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}>{item.nombre} · {item.mensaje}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <footer className="flex justify-end gap-2 border-t border-[var(--border-normal)] p-4">
          {rows.length > 0 && <span className="mr-auto self-center text-xs text-[var(--text-secondary)]">Alcance del guardado {periodo || 'todos los ingresos del archivo'}</span>}
          <button type="button" className={control} disabled={saving || leyendo} onClick={onClose}>Cerrar</button>
          <button type="button" className="btn-primary inline-flex items-center gap-2 disabled:opacity-50" disabled={saving || leyendo || !porGuardar.length} onClick={guardar}>
            {saving ? <><Loader2 size={16} className="animate-spin" /> Guardando…</> : `Guardar ${porGuardar.length} ${porGuardar.length === 1 ? 'grupo' : 'grupos'}`}
          </button>
        </footer>
      </div>
    </dialog>
  )
}
