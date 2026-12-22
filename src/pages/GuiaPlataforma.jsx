import { useId, useState } from 'react'
import { ArrowUpRight, BookOpen, ChevronDown, CircleCheck, ClipboardCheck, FolderOpen, RotateCcw } from 'lucide-react'
import { guiaTemas, guiaRutas, resolverGuiaInicial } from '../lib/guiaPlataforma'

const iconos = { nominas: FolderOpen, marcacion: ClipboardCheck, regularizacion: RotateCcw }

export default function GuiaPlataforma({ rol, temaInicial, navItems, onNavigate }) {
  const id = useId()
  const [seleccion, setSeleccion] = useState(() => resolverGuiaInicial(rol, temaInicial))
  const ruta = guiaRutas[seleccion.ruta]
  const tema = guiaTemas[seleccion.tema]
  const pasos = tema.pasos[seleccion.ruta] || tema.pasos.comunes
  const accesos = tema.accesos.filter(acceso => navItems.some(item => item.id === acceso.id))
  const Icono = iconos[seleccion.tema]
  const video = tema.videos?.[seleccion.ruta] || seleccion.tema
  const media = `${import.meta.env.BASE_URL}guia/${video}`
  const versionVideo = 'voz-y-musica'

  return (
    <div className="h-full overflow-y-auto bg-[var(--bg-base)] text-[var(--text-primary)]">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-5 sm:px-7 sm:py-8">
        <header className="flex flex-wrap items-start justify-between gap-5 border-b border-[var(--border-subtle)] pb-5">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-cyan-500/10 p-3 text-cyan-600 dark:text-cyan-300"><BookOpen size={23} /></div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Guía de la plataforma</h1>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">Pasos, videos y casos de Nóminas y Día 1.</p>
            </div>
          </div>
          <div aria-label="Área de la guía" role="group" className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1">
            {Object.entries(guiaRutas).map(([clave, opcion]) => (
              <button
                key={clave}
                type="button"
                aria-pressed={clave === seleccion.ruta}
                onClick={() => setSeleccion(actual => ({
                  ruta: clave,
                  tema: opcion.temas.includes(actual.tema) ? actual.tema : opcion.temas[0]
                }))}
                className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${clave === seleccion.ruta ? 'bg-cyan-600 text-white' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'}`}
              >
                {opcion.label}
              </button>
            ))}
          </div>
        </header>

        <div className="grid items-start gap-5 lg:grid-cols-[235px_minmax(0,1fr)]">
          <nav aria-label={`Temas de ${ruta.label}`} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            {ruta.temas.map(clave => {
              const IconoTema = iconos[clave]
              const activo = clave === seleccion.tema
              return (
                <button key={clave} type="button" aria-pressed={activo}
                  onClick={() => setSeleccion(actual => ({ ...actual, tema: clave }))}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left text-sm font-semibold transition-colors ${activo ? 'border-cyan-500/50 bg-cyan-500/10 text-[var(--text-primary)]' : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-cyan-500/40'}`}>
                  <IconoTema size={18} className={activo ? 'text-cyan-600 dark:text-cyan-300' : ''} />
                  {guiaTemas[clave].titulo}
                </button>
              )
            })}
          </nav>

          <article key={`${seleccion.ruta}-${seleccion.tema}`} aria-labelledby={`${id}-tema`} className="min-w-0 space-y-5">
            <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 id={`${id}-tema`} className="flex items-center gap-2 text-xl font-bold"><Icono size={20} className="text-cyan-600 dark:text-cyan-300" />{tema.titulo}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{tema.descripcion}</p>
                </div>
                {accesos.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {accesos.map(acceso => (
                      <button key={acceso.id} type="button" onClick={() => onNavigate(acceso.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-normal)] px-3 py-1.5 text-sm font-semibold hover:border-cyan-500">
                        {acceso.label}<ArrowUpRight size={14} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {tema.reglas && (
                <section className="mt-5 rounded-xl border border-[var(--border-subtle)] p-4">
                  <h3 className="text-base font-bold">¿A qué equipo corresponde la baja?</h3>
                  <dl className="mt-3 space-y-3 text-sm">
                    {tema.reglas.map(({ titulo, detalle }) => (
                      <div key={titulo} className="grid gap-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
                        <dt className="font-semibold">{titulo}</dt>
                        <dd className="text-[var(--text-secondary)]">{detalle}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-4 text-sm text-[var(--text-secondary)]">
                    Si la opción de la pantalla difiere de estos criterios, consulta a tu supervisor antes de guardar el motivo.
                  </p>
                </section>
              )}
              <figure className="mt-5">
                <video key={media} controls playsInline preload="none" poster={`${media}.jpg?v=${versionVideo}`} aria-label={`Demostración de ${tema.titulo}`}
                  className="aspect-video w-full rounded-xl bg-slate-950 object-contain">
                  <source src={`${media}.mp4?v=${versionVideo}`} type="video/mp4" />
                  <track kind="captions" label="Español" srcLang="es" src={`${media}.vtt?v=${versionVideo}`} default />
                  Tu navegador no puede reproducir el video.
                </video>
                <figcaption className="mt-2 text-xs text-[var(--text-muted)]">Capturas del portal con datos ficticios · voz grabada y subtítulos en español.</figcaption>
              </figure>
              <h3 className="mt-6 text-base font-bold">Pasos</h3>
              <ol className="mt-3 list-decimal space-y-3 pl-6 text-sm leading-relaxed marker:font-bold marker:text-cyan-600 dark:marker:text-cyan-300">
                {pasos.map(paso => <li key={paso} className="pl-1">{paso}</li>)}
              </ol>
              <div className="mt-5 flex items-start gap-2 rounded-xl bg-emerald-500/10 px-3 py-2.5 text-sm leading-relaxed">
                <CircleCheck size={17} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <p>{tema.resultado[seleccion.ruta] || tema.resultado.comun}</p>
              </div>
            </section>

            <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-6">
              <h3 className="text-base font-bold">Casos frecuentes</h3>
              <div className="mt-3 divide-y divide-[var(--border-subtle)]">
                {tema.casos.map(({ pregunta, respuesta }) => (
                  <details key={pregunta} className="group">
                    <summary className="flex cursor-pointer list-none items-start justify-between gap-3 py-3 text-sm font-semibold marker:hidden [&::-webkit-details-marker]:hidden">
                      {pregunta}<ChevronDown size={17} className="shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" />
                    </summary>
                    <p className="pb-3 pr-5 text-sm leading-relaxed text-[var(--text-secondary)]">{respuesta}</p>
                  </details>
                ))}
              </div>
            </section>
          </article>
        </div>
      </div>
    </div>
  )
}
