export const CONDICIONES_LABORALES = ['FULL TIME', 'PART TIME', 'MINFULL']
export const MINFULL_FTE = 6 / 8

export function etiquetaCondicionLaboral(condicion) {
  return condicion === 'MINFULL' ? 'MINFULL (6 horas)' : condicion
}

export function esMinfull(condicion) {
  return /^MIN[\s-]*FULL+(?:\s*\(6 HORAS\))?$/i.test(String(condicion ?? '').trim())
}
