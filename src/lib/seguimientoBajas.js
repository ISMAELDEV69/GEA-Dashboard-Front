export const claveBajaCohorte = (documento, campana, grupo) => JSON.stringify([documento, campana, grupo])
const claveCalendario = row => JSON.stringify([row._campana, row._gpe, row._periodo, row._segmento])
const fechaValida = fecha => /^\d{4}-\d{2}-\d{2}$/.test(fecha)

export function confirmarBajasCapacitacion(rows, descuentos, clasificar, esBaja) {
  const cohortes = new Map()
  for (const row of rows) {
    if (!row._doc) continue
    const key = claveBajaCohorte(row._doc, row._campana, row._gpe)
    if (!cohortes.has(key)) cohortes.set(key, [])
    cohortes.get(key).push(row)
  }

  for (const [key, historial] of cohortes) {
    const orden = historial.sort((a, b) => a._fecha.localeCompare(b._fecha) ||
      (Number(a.corte) || 1) - (Number(b.corte) || 1) ||
      String(a.created_at || '').localeCompare(String(b.created_at || '')))
    const ultima = orden.at(-1)
    if (clasificar(ultima, orden, descuentos.has(key)) !== 'CESADO') continue

    // Tomar el inicio de la baja vigente después de la última marca no baja.
    let index = orden.length - 1
    while (index > 0 && esBaja(orden[index - 1])) index--
    const baja = orden[index]._fecha ? orden[index] : orden.slice(index).find(row => row._fecha) || orden[index]
    baja._isBaja = true
    baja._isDia1 = false
  }
  return rows
}

export function buildSeguimientoBajas(bajas, asistencias, fase) {
  const grupos = new Map()
  const calendarios = new Map()
  let total = 0
  let sinFecha = 0

  for (const baja of bajas) {
    if (fase !== 'TODAS' && baja._fase_baja !== fase) continue

    const formador = baja._formador || 'SIN FORMADOR'
    const calendario = claveCalendario(baja)
    const key = JSON.stringify([formador, calendario])
    if (!calendarios.has(calendario)) calendarios.set(calendario, new Set())
    if (!grupos.has(key)) {
      grupos.set(key, {
        key, formador, segmento: baja._segmento, campana: baja._campana,
        grupo: baja._gpe, periodo: baja._periodo, calendario, total: 0, sinFecha: 0, fechas: new Map(),
      })
    }

    const row = grupos.get(key)
    row.total++
    total++
    if (fechaValida(baja._fecha)) {
      row.fechas.set(baja._fecha, (row.fechas.get(baja._fecha) || 0) + 1)
      calendarios.get(calendario).add(baja._fecha)
    } else {
      row.sinFecha++
      sinFecha++
    }
  }

  for (const asistencia of asistencias) {
    if (fechaValida(asistencia._fecha)) calendarios.get(claveCalendario(asistencia))?.add(asistencia._fecha)
  }
  const fechasOrdenadas = new Map([...calendarios].map(([key, fechas]) => [key, [...fechas].sort()]))

  let dias = 0
  let maxBajasDia = 0
  const rows = [...grupos.values()].map(({ fechas, calendario, ...row }) => {
    const detalle = fechasOrdenadas.get(calendario).map(fecha => [fecha, fechas.get(fecha) || 0])
    const primeraBaja = detalle.find(([, count]) => count > 0)?.[0]
    dias = Math.max(dias, detalle.length)
    for (const [, count] of detalle) maxBajasDia = Math.max(maxBajasDia, count)
    return { ...row, primeraBaja, detalle }
  }).sort((a, b) => a.formador.localeCompare(b.formador, 'es') || a.grupo.localeCompare(b.grupo, 'es') || a.campana.localeCompare(b.campana, 'es'))

  return { rows, dias, maxBajasDia, total, sinFecha }
}
