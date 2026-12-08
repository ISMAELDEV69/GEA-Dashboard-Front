import { memo } from 'react'

const gaugeRules = {
  desercion: { warning: 30, critical: 40, referenceLabel: 'Umbral', metricLabel: 'Deserción' },
  dotacion: { warning: 80, target: 100, referenceLabel: 'Meta', metricLabel: 'Cobertura' },
}

const toneStyles = {
  healthy: { label: 'En rango', color: 'var(--status-a-text)', background: 'var(--status-a-bg)' },
  caution: {
    label: 'Alerta',
    color: 'var(--gauge-warning-text)',
    background: 'var(--gauge-warning-bg)',
    accent: 'var(--gauge-warning-accent)',
  },
  critical: { label: 'Crítico', color: 'var(--status-b-text)', background: 'var(--status-b-bg)' },
}

const percentFormat = new Intl.NumberFormat('es-PE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const scaleFormat = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 2 })
const arcPath = 'M 34.97 106 A 52 52 0 1 1 125.03 106'

function getTone(value, rules, type) {
  if (type === 'dotacion') {
    if (value < rules.warning) return 'critical'
    if (value < rules.target) return 'caution'
    return 'healthy'
  }

  if (value >= rules.critical) return 'critical'
  if (value >= rules.warning) return 'caution'
  return 'healthy'
}

function SemicircleGaugeComponent({ value = 0, title, type = 'desercion', metrics = [] }) {
  const numericValue = Number.isFinite(value) ? Math.max(0, value) : 0
  const rules = gaugeRules[type]
  const tone = getTone(numericValue, rules, type)
  const { label, color, background, accent = color } = toneStyles[tone]
  const isWarning = tone === 'caution'
  const roundedValue = Number(numericValue.toFixed(2))
  // Al quedar justo por debajo de un umbral, el texto debe mostrar el mismo rango que el color.
  const displayedValue = getTone(roundedValue, rules, type) === tone
    ? roundedValue
    : roundedValue - 0.01

  const scaleMax = Math.max(100, Math.ceil(numericValue / 50) * 50)
  const progress = (numericValue / scaleMax) * 100
  const reference = rules.target ?? rules.warning
  const referenceAngle = ((210 - (reference / scaleMax) * 240) * Math.PI) / 180

  return (
    <article className="min-w-0 rounded-2xl border border-[var(--border-normal)] bg-[var(--surface-card)] p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-[var(--border-normal)] pb-2.5">
        <h4 className="text-sm font-bold text-[var(--text-primary)]">{title}</h4>
        <span className="rounded-md bg-[var(--surface-elevated)] px-2 py-1 text-xs font-semibold text-[var(--text-secondary)]">
          {rules.referenceLabel} {reference}%
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2.5">
        <div className="relative mx-auto w-40 shrink-0">
          <svg viewBox="0 0 160 133" aria-hidden="true" className="block w-full">
            <path d={arcPath} fill="none" stroke="var(--bg-muted)" strokeWidth="10" strokeLinecap="round" />
            {progress > 0 && (
              <g
                fill="none"
                strokeLinecap="round"
                strokeDasharray="100"
                strokeDashoffset={100 - progress}
                className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-500"
              >
                {isWarning && <path d={arcPath} pathLength="100" stroke={color} strokeWidth="12" />}
                <path d={arcPath} pathLength="100" stroke={accent} strokeWidth="10" />
              </g>
            )}
            <circle
              cx={80 + 52 * Math.cos(referenceAngle)}
              cy={80 - 52 * Math.sin(referenceAngle)}
              r="4"
              fill="var(--surface-card)"
              stroke="var(--text-primary)"
              strokeWidth="1.5"
            />
            <g textAnchor="middle" className="fill-[var(--text-secondary)] text-[9px] font-semibold tabular-nums">
              <text x="26" y="126">0%</text>
              <text x="80" y="15">{scaleFormat.format(scaleMax / 2)}%</text>
              <text x="134" y="126">{scaleFormat.format(scaleMax)}%</text>
            </g>
          </svg>

          <div className="absolute inset-x-0 top-[59px] flex flex-col items-center">
            <span
              className={`text-[22px] font-extrabold leading-none tabular-nums ${isWarning ? 'rounded-md px-1.5 py-0.5' : ''}`}
              style={{ color, backgroundColor: isWarning ? background : undefined }}
            >
              {percentFormat.format(displayedValue)}%
            </span>
            <span className="mt-1 text-xs font-semibold text-[var(--text-secondary)]">{rules.metricLabel}</span>
          </div>
        </div>

        <dl className="min-w-0 flex-[1_1_12rem] divide-y divide-[var(--border-normal)]">
          {metrics.map(({ label: metricLabel, value: metricValue, highlight }) => {
            const rawValue = String(metricValue ?? '')
            const [, number, unit] = rawValue.match(/^([+-]?[\d.,]+)\s*(.*)$/) ?? []
            const metricColor = toneStyles[highlight]?.color ?? 'var(--text-primary)'

            return (
              <div key={metricLabel} className="flex items-baseline justify-between gap-2 py-1.5">
                <dt className="min-w-0 text-xs font-semibold text-[var(--text-secondary)]">{metricLabel}</dt>
                <dd className="max-w-[55%] min-w-0 text-right leading-tight">
                  <span className="break-words text-base font-bold tabular-nums" style={{ color: metricColor }}>
                    {number ?? rawValue}
                  </span>
                  {unit && <span className="ml-1 text-xs text-[var(--text-secondary)]">{unit}</span>}
                </dd>
              </div>
            )
          })}

          <div className="flex items-center justify-between gap-2 pt-2">
            <dt className="text-xs font-semibold text-[var(--text-secondary)]">Estado</dt>
            <dd
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold"
              style={{ color, backgroundColor: background }}
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: accent, boxShadow: isWarning ? `0 0 0 1px ${color}` : undefined }}
              />
              {label}
            </dd>
          </div>
        </dl>
      </div>
    </article>
  )
}

export const SemicircleGauge = memo(SemicircleGaugeComponent)
export default SemicircleGauge
