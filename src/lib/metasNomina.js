const normalize = value => String(value ?? '').trim().toUpperCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ')
const normalizeDocument = value => normalize(value).replace(/[.\s-]/g, '')
const normalizeWeek = value => Number(String(value ?? '').replace(/\D/g, ''))
const cohortKey = (group, campaign) => JSON.stringify([normalize(group), normalize(campaign)])
const attended = mark => ['ASISTIO', 'A', 'PRESENTE'].includes(normalize(mark))
const emptyCounts = { conteo_individual: 0, conectados_dia_0_individual: 0, conectados_dia_1_individual: 0 }

export function esAreaEquipoRyS(value) {
  const area = normalize(value)
  return area === 'RECUPERADO' || (area.includes('RECLUTA') && !area.includes('RECUPER'))
}

export function metasRecruiterKey(recruiter) {
  const id = normalize(recruiter.reclutador_id ?? recruiter.id)
  const document = normalizeDocument(recruiter.documento)
  return id ? `id:${id}` : document ? `doc:${document}` : `name:${normalize(recruiter.nombre_completo)}`
}

export function tipoParticipacionRyS(recruiter) {
  return recruiter.tipo_asignacion === 'apoyo' ? 'Apoyo' : 'Titular'
}

export function attachResultadosNomina(groups, nominalRows, recruiterNames) {
  const rowsByCohort = new Map()
  const groupCounts = new Map()
  const recruitersByName = new Map()
  for (const [id, name] of recruiterNames) {
    const key = normalize(name)
    if (key) recruitersByName.set(key, recruitersByName.has(key) ? null : id)
  }
  for (const row of nominalRows) {
    const key = cohortKey(row.grupo_codigo, row.campana)
    if (!rowsByCohort.has(key)) rowsByCohort.set(key, [])
    rowsByCohort.get(key).push(row)
  }
  for (const group of groups) {
    const key = cohortKey(group.grupo_codigo, group.campana)
    groupCounts.set(key, (groupCounts.get(key) || 0) + 1)
  }

  return groups.map(group => {
    const key = cohortKey(group.grupo_codigo, group.campana)
    const rows = rowsByCohort.get(key) || []
    const shared = groupCounts.get(key) > 1
    const seen = new Set()
    const byRecruiter = new Map()
    let dia0 = 0
    let dia1 = 0
    let dia1SinAtribuir = 0
    for (const row of rows) {
      if (shared && (normalize(row.periodo_reclutado) !== normalize(group.periodo) ||
        normalizeWeek(row.semana_trabajo) !== normalizeWeek(group.semana_trabajo || group.semana_label))) continue
      const document = normalizeDocument(row.documento)
      if (!document || seen.has(document)) continue
      // La consulta entrega primero la versión más reciente de la nómina.
      seen.add(document)
      const d0 = Number(attended(row.dia_0))
      const d1 = Number(attended(row.dia_1))
      dia0 += d0
      dia1 += d1
      const recruiterId = String(row.reclutador_id ?? '').trim() || recruitersByName.get(normalize(row.reclutador))
      if (!recruiterId) {
        dia1SinAtribuir += d1
        continue
      }

      const recruiterKey = metasRecruiterKey({ reclutador_id: recruiterId })
      let counts = byRecruiter.get(recruiterKey)
      if (!counts) {
        counts = {
          ...emptyCounts,
          reclutador_id: row.reclutador_id || recruiterId,
          nombre_completo: recruiterNames.get(recruiterId) || row.reclutador || `Reclutador ${recruiterId}`,
          tipo_asignacion: 'apoyo',
        }
        byRecruiter.set(recruiterKey, counts)
      }
      counts.conteo_individual++
      counts.conectados_dia_0_individual += d0
      counts.conectados_dia_1_individual += d1
    }

    const assignedKeys = new Set(group.reclutadores_metas.map(metasRecruiterKey))
    return {
      ...group,
      lista_actual: seen.size,
      conectados_dia_0: dia0,
      conectados_dia_1_grupal: dia1,
      conectados_dia_1_sin_atribuir: dia1SinAtribuir,
      reclutadores_metas: group.reclutadores_metas.map(recruiter => {
        const counts = byRecruiter.get(metasRecruiterKey(recruiter))
        return {
          ...recruiter,
          conteo_individual: counts?.conteo_individual ?? 0,
          conectados_dia_0_individual: counts?.conectados_dia_0_individual ?? 0,
          conectados_dia_1_individual: counts?.conectados_dia_1_individual ?? 0,
        }
      }),
      apoyos_nomina: [...byRecruiter.entries()].filter(([recruiterKey]) => !assignedKeys.has(recruiterKey))
        .map(([, counts]) => counts),
    }
  })
}

const emptyDia1 = () => ({ grupos: 0, meta: 0, real: 0, sinMeta: 0, tope: 0, sinAtribuir: 0 })

export const modalidadMetas = group => normalize(group.modalidad) || 'Sin modalidad'

function sumarDia1(target, values) {
  target.meta += values.meta
  target.real += values.real
  target.sinMeta += values.sinMeta
  target.tope += values.tope
}

export function resumirCumplimientoDia1(groups, getPeriodo) {
  const periodos = new Map()
  const reclutadores = new Map()
  const total = emptyDia1()

  for (const group of groups) {
    const periodo = getPeriodo(group) || 'Sin período'
    const modalidad = modalidadMetas(group)
    const key = JSON.stringify([periodo, modalidad])
    if (!periodos.has(key)) periodos.set(key, { ...emptyDia1(), key, periodo, modalidad })
    const summary = periodos.get(key)
    const sinAtribuir = group.conectados_dia_1_sin_atribuir || 0
    summary.grupos++
    summary.sinAtribuir += sinAtribuir
    total.grupos++
    total.sinAtribuir += sinAtribuir

    const participants = new Map()
    for (const recruiter of [...(group.reclutadores_metas || []), ...(group.apoyos_nomina || [])]) {
      const id = metasRecruiterKey(recruiter)
      if (!participants.has(id)) participants.set(id, recruiter)
    }
    for (const [id, recruiter] of participants) {
      const meta = Number(recruiter.meta_dia_1_individual) || 0
      const real = recruiter.conectados_dia_1_individual || 0
      const values = { meta, real, sinMeta: meta > 0 ? 0 : real, tope: Math.min(real, meta) }
      if (!reclutadores.has(id)) {
        reclutadores.set(id, { ...emptyDia1(), id, nombre: recruiter.nombre_completo || recruiter.alias || 'Reclutador', detalle: [] })
      }
      const person = reclutadores.get(id)
      person.grupos++
      person.detalle.push({ ...values, group, periodo, modalidad, tipo: tipoParticipacionRyS(recruiter) })
      sumarDia1(person, values)
      sumarDia1(summary, values)
      sumarDia1(total, values)
    }
  }

  return {
    periodos: [...periodos.values()].sort((a, b) => b.periodo.localeCompare(a.periodo) || a.modalidad.localeCompare(b.modalidad)),
    reclutadores: [...reclutadores.values()].sort((a, b) => b.tope - a.tope || b.real - a.real || a.nombre.localeCompare(b.nombre, 'es')),
    total,
  }
}

const emptyAvance = () => ({ grupos: 0, rq: 0, metaDia0: 0, dia0: 0, metaDia1: 0, dia1: 0 })

export function resumirAvanceGrupal(groups, getPeriodo, getSemana, getGroupKey) {
  const semanas = new Map()
  const total = emptyAvance()
  const vistos = new Set()

  for (const group of groups) {
    if (group.meta_dia_1_origen !== 'capacidad') continue
    const id = getGroupKey(group)
    if (vistos.has(id)) continue
    vistos.add(id)
    const periodo = getPeriodo(group) || 'Sin período'
    const semana = getSemana(group) || 'Sin semana'
    const key = JSON.stringify([periodo, semana])
    if (!semanas.has(key)) semanas.set(key, { ...emptyAvance(), key, periodo, semana, modalidades: new Map() })
    const semanaRow = semanas.get(key)
    const modalidad = modalidadMetas(group)
    if (!semanaRow.modalidades.has(modalidad)) {
      semanaRow.modalidades.set(modalidad, { ...emptyAvance(), modalidad, detalle: [] })
    }
    const modalidadRow = semanaRow.modalidades.get(modalidad)
    const avance = {
      grupos: 1,
      rq: Number(group.rq_solicitado_capacidad) || 0,
      metaDia0: Number(group.meta_dia_0_capacidad) || 0,
      dia0: Number(group.conectados_dia_0) || 0,
      metaDia1: Number(group.meta_dia_1_grupal) || 0,
      dia1: Number(group.conectados_dia_1_grupal) || 0,
    }
    modalidadRow.detalle.push({ ...avance, id, group })
    for (const row of [total, semanaRow, modalidadRow]) {
      for (const campo of Object.keys(avance)) row[campo] += avance[campo]
    }
  }

  return {
    semanas: [...semanas.values()].sort((a, b) => a.periodo.localeCompare(b.periodo, 'es') || a.semana.localeCompare(b.semana, 'es', { numeric: true })),
    total,
  }
}
