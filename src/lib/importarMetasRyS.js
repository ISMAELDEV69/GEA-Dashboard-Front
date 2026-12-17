import { getXLSX } from './exportExcel.js'

const norm = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
const texto = value => String(value ?? '').trim()
const semanaNum = value => Number(texto(value).match(/\d{1,2}/)?.[0]) || 0
const cantidad = value => {
  if (!/^\d+$/.test(texto(value))) return null
  const number = Number(value)
  return number <= 2147483647 ? number : null
}

const equivalencias = new Map([
  ['CLARO POSTPAGO PERU', 'CLARO POSTPAGO'],
  ['POSTPAGO CHILE', 'POSTPAGO'],
  ['DESCUENTOS', 'DESCUENTO'],
  ['RETENCION FIJA IN', 'RETENCIONES FIJA INBOUND'],
])
const campana = value => equivalencias.get(norm(value)) || norm(value)
const grupoClave = group => JSON.stringify([
  norm(group.grupo_codigo), norm(group.campana_nombre || group.campana), texto(group.periodo), semanaNum(group.semana_label || group.semana),
])

function fechaExcel(value, xlsx, date1904) {
  let parts
  if (typeof value === 'number') {
    const time = (xlsx.SSF || xlsx.default.SSF).parse_date_code(value, { date1904 })
    if (time) parts = [time.y, time.m, time.d]
  } else {
    const iso = texto(value).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
    const dmy = texto(value).match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/)
    if (iso) parts = iso.slice(1).map(Number)
    else if (dmy) parts = [+dmy[3] + (dmy[3].length === 2 ? 2000 : 0), +dmy[2], +dmy[1]]
  }
  if (!parts) return ''
  const [y, m, d] = parts
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() + 1 === m && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : ''
}

const periodoFecha = fecha => fecha.slice(0, 7).replace('-', '')
export const ingresoGrupoMetas = group => texto(group.periodo_ingreso_op).replace(/\D/g, '').slice(0, 6) || periodoFecha(texto(group.fecha_ingreso_op))

export async function leerExcelMetasRyS(buffer) {
  const xlsx = await getXLSX()
  const libro = xlsx.read(buffer, { type: 'array', cellDates: false, cellHTML: false })
  const date1904 = Boolean(libro.Workbook?.WBProps?.date1904)
  const rows = []

  for (const hoja of libro.SheetNames) {
    const ws = libro.Sheets[hoja]
    const matrix = xlsx.utils.sheet_to_json(ws, { header: 1, raw: true, blankrows: true, range: 0, defval: null })
    const merged = new Map()
    for (const { s, e } of ws['!merges'] || []) {
      if (s.c !== e.c) continue
      for (let r = s.r + 1; r <= e.r; r++) merged.set(r * 16384 + s.c, matrix[s.r]?.[s.c])
    }

    let header = null
    let semana = 0
    for (const [i, row] of matrix.entries()) {
      const labels = row.map(norm)
      const heading = labels.find(label => /^SEM(?:ANA)? \d{1,2}$/.test(label))
      if (heading) { semana = semanaNum(heading); header = null; continue }
      if (labels.includes('GRUPO') && labels.includes('RESPONSABLE')) {
        const dia1s = labels.flatMap((label, index) => label === 'META DIA 1' || label === 'META DIA 1 INDIVIDUAL' ? [index] : [])
        const realDia1 = labels.indexOf('CONECTADOS DIA 1')
        const individual = labels.indexOf('META DIA 1 INDIVIDUAL')
        const dia1 = individual >= 0 ? individual : dia1s.length <= 1 ? dia1s[0] : dia1s.find(col => realDia1 >= 0 && col < realDia1)
        const rq = labels.indexOf('RQ INDIVIDUAL')
        header = dia1 != null && rq >= 0 && labels.includes('CAMPANA') ? {
          grupo: labels.indexOf('GRUPO'), campana: labels.indexOf('CAMPANA'), responsable: labels.indexOf('RESPONSABLE'), rq, dia1,
          dia0: labels.indexOf('META DIA 0'), inicio: labels.indexOf('FECHA'), ingreso: labels.findIndex(label => label.includes('INGRESO') && label.includes('OP')),
        } : null
        continue
      }
      if (!header) continue
      const value = col => row[col] ?? merged.get(i * 16384 + col)
      const grupo = texto(value(header.grupo))
      const responsable = texto(row[header.responsable])
      if (!/^GP[A-Z0-9]+[- ]\d/i.test(grupo) || (!responsable && row[header.rq] == null && row[header.dia1] == null)) continue

      rows.push({
        id: `${hoja}:${i + 1}`, hoja, linea: i + 1, grupo, semana, responsable,
        campana: texto(value(header.campana)), rq: cantidad(row[header.rq]), dia1: cantidad(row[header.dia1]), dia0: cantidad(value(header.dia0)),
        inicio: fechaExcel(value(header.inicio), xlsx, date1904), ingreso: fechaExcel(value(header.ingreso), xlsx, date1904),
      })
    }
  }
  if (!rows.length) throw Error('El Excel no contiene filas con grupo, campaña, responsable, RQ individual y meta individual de Día 1.')
  return rows
}

export function prepararImportacionMetas(rows, grupos, reclutadores, selecciones = {}, corte = '') {
  const porCodigo = new Map()
  for (const group of grupos) {
    if (group.meta_dia_1_origen !== 'capacidad') continue
    const code = norm(group.grupo_codigo)
    if (!porCodigo.has(code)) porCodigo.set(code, [])
    porCodigo.get(code).push(group)
  }

  const porNombre = new Map()
  for (const rec of reclutadores) {
    for (const key of new Set([norm(rec.alias), norm(rec.nombre_completo)].filter(Boolean))) {
      if (!porNombre.has(key)) porNombre.set(key, [])
      porNombre.get(key).push(rec)
    }
  }

  const periodosIngreso = new Set()
  const preview = rows.flatMap(row => {
    const selected = selecciones[row.id] || {}
    const options = porCodigo.get(norm(row.grupo)) || []
    const exact = options.filter(group => row.semana && row.inicio &&
      semanaNum(group.semana_label || group.semana) === row.semana && texto(group.periodo).replace(/\D/g, '') === periodoFecha(row.inicio) &&
      campana(group.campana_nombre || group.campana) === campana(row.campana))
    const group = selected.grupo ? options.find(item => grupoClave(item) === selected.grupo) : exact.length === 1 ? exact[0] : null
    const ingresoExcel = periodoFecha(row.ingreso)
    const ingreso = group ? ingresoGrupoMetas(group) || ingresoExcel : ingresoExcel
    if (ingreso) periodosIngreso.add(ingreso)

    const issues = []
    const notes = []
    const nota = /^(SE UNIO|SE UNE|REPROGRAM|CANCEL|(NO|SIN) (SE |APLICA|ASIGNAR|RESPONSABLE))/.test(norm(row.responsable))
    const matches = porNombre.get(norm(row.responsable)) || []
    const rec = selected.reclutador ? reclutadores.find(r => String(r.id) === selected.reclutador) : matches.length === 1 ? matches[0] : null
    if (nota) issues.push('Nota del Excel')
    else {
      if (!group) issues.push(options.length ? 'Confirma campaña, semana y grupo' : 'Grupo ausente de Capacidad')
      if (!rec) issues.push(matches.length > 1 ? 'Alias ambiguo' : 'Reclutador por confirmar')
      if (row.rq === null || row.dia1 === null) issues.push('RQ o Día 1 vacío o inválido')
    }
    if (row.dia1 === 0) notes.push('Meta Día 1 en cero')
    if (group && row.dia0 !== null && group.meta_dia_0_capacidad != null && row.dia0 !== Number(group.meta_dia_0_capacidad)) {
      notes.push(`Meta Día 0 en Capacidad: ${group.meta_dia_0_capacidad} · Excel: ${row.dia0}`)
    }
    if (group && ingresoExcel && ingreso && ingresoExcel !== ingreso) notes.push(`Ingreso OP en Capacidad: ${ingreso} · Excel: ${ingresoExcel}`)
    const existente = rec && group?.reclutadores_metas?.find(item => String(item.reclutador_id) === String(rec.id))
    const tipo = selected.tipo || existente?.tipo_asignacion || 'titular'
    if (group?.reclutadores_metas?.some(member => !member.reclutador_id)) issues.push('El equipo actual tiene integrantes sin identificar. Corrígelo en Asignar equipo.')
    const cambio = !existente || Number(existente.meta_rq_individual) !== row.rq || Number(existente.meta_dia_1_individual) !== row.dia1 || (existente.tipo_asignacion || 'titular') !== tipo
    return [{ ...row, group, options: options.map(option => ({ ...option, clave: grupoClave(option) })), rec, tipo, existente, cambio, ingreso, issues, notes, nota, omitir: Boolean(selected.omitir), clave: group ? grupoClave(group) : '' }]
  })

  const grouped = new Map()
  const duplicates = new Map()
  for (const row of preview) {
    if (row.omitir || row.nota) continue
    const bucket = row.clave || JSON.stringify([norm(row.grupo), campana(row.campana), row.semana, periodoFecha(row.inicio)])
    if (!grouped.has(bucket)) grouped.set(bucket, [])
    grouped.get(bucket).push(row)
    if (!row.clave || !row.rec) continue
    const key = JSON.stringify([row.clave, row.rec.id])
    if (!duplicates.has(key)) duplicates.set(key, [])
    duplicates.get(key).push(row)
  }
  for (const duplicate of duplicates.values()) {
    if (duplicate.length > 1) for (const row of duplicate) row.issues.push('Reclutador repetido en el grupo. Omite las filas duplicadas.')
  }

  const blockedGroups = new Set(preview.filter(row => !row.omitir && !row.nota && !row.group)
    .flatMap(row => row.options.filter(group => !row.ingreso || ingresoGrupoMetas(group) === row.ingreso).map(grupoClave)))
  for (const row of preview) {
    if (blockedGroups.has(row.clave) && !row.omitir && !row.nota) row.issues.push('Otra fila de este grupo requiere revisión. Revisa también Todos los ingresos.')
  }
  const lotes = [...grouped.values()].flatMap(items => {
    const { group, clave } = items[0]
    if (!group || (corte && items.some(row => row.ingreso !== corte)) || items.some(row => row.issues.length) || !items.some(row => row.cambio)) return []
    const team = new Map((group.reclutadores_metas || []).map(member => [String(member.reclutador_id), member]))
    const resultados = new Map([...(group.apoyos_nomina || []), ...team.values()].map(member => [String(member.reclutador_id), member]))
    for (const { rec, tipo, rq, dia1 } of items) {
      const id = String(rec.id)
      team.set(id, {
        ...resultados.get(id), reclutador_id: rec.id, documento: rec.documento || team.get(id)?.documento,
        tipo_asignacion: tipo, meta_rq_individual: rq, meta_dia_1_individual: dia1,
      })
    }
    return [{ clave, group, team: [...team.values()] }]
  })
  return { preview: corte ? preview.filter(row => row.ingreso === corte) : preview, lotes, periodos: [...periodosIngreso].sort().reverse() }
}
