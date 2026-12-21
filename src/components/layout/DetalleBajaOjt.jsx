import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'

export default function DetalleBajaOjt({ alerta, onClose }) {
  const dialog = useRef(null)
  const titleId = useId()
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  const fecha = alerta.fecha_baja.split('-').reverse().join('/')
  const fields = [
    ['Campaña', alerta.campana],
    ['Grupo', alerta.grupo_codigo],
    ['Asesor', alerta.postulante],
    ['Documento', alerta.documento],
    ['Fecha efectiva', fecha],
    ['Día de OJT', alerta.dia_ojt],
    ['Motivo registrado', alerta.motivo],
  ]

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-2xl border border-[var(--border-normal)] bg-[var(--bg-surface)] p-5 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/60"
    >
      <header className="flex items-center justify-between gap-3">
        <h2 id={titleId} className="text-lg font-bold">{alerta.titulo}</h2>
        <button type="button" autoFocus aria-label="Cerrar detalle" onClick={onClose} className="rounded-md p-2 hover:bg-[var(--bg-elevated)]">
          <X size={18} />
        </button>
      </header>
      {alerta.anulada && <p className="mt-3 text-sm text-amber-500">Esta baja ya no figura como confirmada en ese corte.</p>}
      <dl className="mt-4 grid grid-cols-[minmax(7rem,1fr)_2fr] gap-x-3 gap-y-3 text-sm">
        {fields.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-[var(--text-muted)]">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </dialog>
  )
}
