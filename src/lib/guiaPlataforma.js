export const rolesGuia = [
  'admin', 'reclutador', 'coordinador_rys', 'jefe_rys', 'formador',
  'supervisor_capacitacion', 'coordinador_capacitacion', 'jefe_capacitacion'
]

export const guiaRutas = {
  reclutamiento: { label: 'Reclutamiento', temas: ['nominas'] },
  capacitacion: { label: 'Capacitación', temas: ['marcacion', 'regularizacion', 'nominas'] },
}

export function resolverGuiaInicial(rol, tema) {
  const rolesCapa = ['formador', 'supervisor_capacitacion', 'coordinador_capacitacion', 'jefe_capacitacion']
  const abrirCapacitacion = rolesCapa.includes(rol) || (rol === 'admin' && (tema === 'marcacion' || tema === 'regularizacion'))
  const ruta = abrirCapacitacion ? 'capacitacion' : 'reclutamiento'
  const temas = guiaRutas[ruta].temas
  return { ruta, tema: temas.includes(tema) ? tema : temas[0] }
}

const reglasBajaDia1 = [
  { titulo: 'Cortes 1 y 2', detalle: 'Una baja confirmada que califica como Baja Día 1 se atribuye a Reclutamiento.' },
  { titulo: 'Corte 3', detalle: 'Una baja confirmada en este corte se atribuye a Formación, incluso si el asesor faltó en el Corte 2.' },
  { titulo: 'Asesores Agregados', detalle: 'Tienen un plazo de tres días para reportar Baja Día 1 si corresponde. Vencido el plazo, la baja se atribuye a Formación.' },
]

export const guiaTemas = {
  nominas: {
    titulo: 'Nóminas',
    videos: { capacitacion: 'nominas-formacion' },
    descripcion: 'Adjudica postulantes al grupo correcto y comprueba que queden visibles en Nóminas.',
    accesos: [
      { id: 'nomina', label: 'Abrir Bolsa de Postulantes' },
      { id: 'nominas_completar', label: 'Abrir Nóminas' },
    ],
    pasos: {
      reclutamiento: [
        'En Bolsa de Postulantes, elige el período de inicio, la semana, el segmento, la campaña y el grupo GPE.',
        'Selecciona a los postulantes y pulsa Adjudicar a mi Grupo. Si aparece una advertencia de reasignación, verifica el grupo y el reclutador de origen antes de confirmarla.',
        'Abre Nóminas con los mismos filtros. En la edición del grupo, pulsa Actualizar y comprueba el documento y el reclutador de cada persona.',
        'En Operación & Capa, registra ASISTIO o FALTA en Día 0 y Día 1, según lo ocurrido. Completa las observaciones cuando corresponda.',
      ],
      capacitacion: [
        'Abre Nóminas y selecciona el período de inicio, la semana, el segmento, la campaña y el grupo de Capacidad.',
        'Pulsa Actualizar en la edición del grupo. Verifica la lista por documento y compárala con la entrega de Reclutamiento o Bolsa de Capa.',
        'En Operación & Capa, consulta el estado de Día 1 y las observaciones. Como formador, registra la asistencia del grupo en Marcación de Asistencia.',
      ],
    },
    resultado: { comun: 'El postulante figura una sola vez en el corte esperado. Su documento, campaña, GPE, período y semana coinciden con el destino de la carga.' },
    casos: [
      { pregunta: 'La carga dice «exitosa» y el postulante no aparece', respuesta: 'Pulsa Actualizar. Revisa período de inicio, semana, campaña y grupo, y limpia los filtros de la tabla. Si sigue sin aparecer, comparte con soporte el documento, el corte esperado y la hora de la carga.' },
      { pregunta: 'El mismo GPE aparece en dos campañas', respuesta: 'Verifica la campaña y el período antes de adjudicar. Un GPE por sí solo no identifica el destino. Si la persona ya está en otra campaña o semana, revisa la ficha histórica antes de volver a cargarla.' },
      { pregunta: 'El grupo inicia en un mes e ingresa a Operaciones en otro', respuesta: 'En Nóminas selecciona el período de inicio registrado en Capacidad. La fecha de ingreso a Operaciones puede estar en un mes distinto, por ejemplo inicio en diciembre e ingreso en enero.' },
      { pregunta: 'El reclutador que aportó postulantes figura como Apoyo', respuesta: 'En Nóminas revisa a qué reclutador está atribuido cada postulante. En Metas y Equipos, Apoyo identifica una contribución al grupo sin una asignación como titular. La persona cuenta una vez en el total grupal.' },
    ],
  },
  marcacion: {
    titulo: 'Marcación de Día 1',
    descripcion: 'El equipo de Formación registra la asistencia de cada asesor en la fecha y el corte que corresponde.',
    reglas: reglasBajaDia1,
    accesos: [
      { id: 'asistencia', label: 'Abrir Marcación' },
      { id: 'reportedia1', label: 'Abrir Reporte Día 1' },
    ],
    pasos: {
      capacitacion: [
        'Abre Marcación de Asistencia, selecciona el grupo y verifica la fecha oficial de Día 1 y el corte que corresponde.',
        'Busca al asesor por documento. Marca A si asistió, FI para falta injustificada o FJ para falta justificada, según lo ocurrido en ese corte.',
        'Pulsa Guardar Cambios y vuelve a comprobar la marca. Si un APTO faltó y avisa que llegará el Día 2, deja la falta registrada y revisa su resultado al día siguiente.',
      ],
    },
    resultado: {
      capacitacion: 'La asistencia queda guardada con el documento, la fecha y el corte correctos. El Día 1 conserva lo que realmente ocurrió.',
    },
    casos: [
      { pregunta: 'El asesor avisó que faltará el Día 1 y se incorporará el Día 2', respuesta: 'Registra la falta del Día 1 que corresponda y comprueba el Día 2 si se presentó. Si asiste, marca A el Día 2. Si vuelve a faltar, verifica la regla de Baja Día 1 antes de confirmar el motivo.' },
      { pregunta: 'Asistió en el primer corte y faltó en el segundo', respuesta: 'Conserva la falta del Corte 2. Si la baja se confirma en el Corte 3, corresponde a Formación.' },
      { pregunta: 'RyS marcó Falta y Formación marcó Baja Día 1', respuesta: 'En el Reporte Día 1, estas marcas son compatibles para el mismo asesor confirmado como Baja Día 1. Si aparece otra diferencia, revisa el detalle de la persona en la conciliación del grupo.' },
      { pregunta: 'Falta una fecha anterior en la marcación del grupo', respuesta: 'Si el portal avisa de días pendientes, revisa qué ocurrió realmente en esas fechas y complétalos antes de cerrar la marcación.' },
    ],
  },
  regularizacion: {
    titulo: 'Regularización de Día 1',
    descripcion: 'Corrige una marca guardada y registra qué ocurrió con el asesor el Día 2.',
    reglas: reglasBajaDia1,
    accesos: [{ id: 'asistencia', label: 'Abrir Marcación' }, { id: 'reportedia1', label: 'Abrir Reporte Día 1' }],
    pasos: {
      comunes: [
        'En Marcación de Asistencia, elige la campaña y el grupo. Busca al asesor y abre Regularizar en su fila.',
        'Revisa la fecha oficial de Día 1, las marcas previas y sus cortes. Haz el cambio en la fecha en que ocurrió el hecho.',
        'Si un APTO faltó el Día 1 y se presenta el Día 2, registra A en Día 2 y conserva la falta de Día 1.',
        'Si se confirmó el cese, marca B en la fecha real y revisa el corte y el tipo de ingreso para elegir el motivo. Pulsa Guardar Regularización y vuelve a revisar el historial.',
      ],
    },
    resultado: { comun: 'El historial refleja las fechas reales. Una reincorporación conserva la falta anterior y una Baja Día 1 confirmada queda registrada con su motivo.' },
    casos: [
      { pregunta: 'APTO con falta en Día 1 y asistencia en Día 2', respuesta: 'Registra A en Día 2. Si ya tenía una baja registrada, revisa el historial y regularízala para que el asesor quede incorporado. El Día 1 conserva la falta.' },
      { pregunta: 'APTO con falta en Día 1 y nueva falta en Día 2', respuesta: 'Si se confirma que no continuará y el portal habilita el motivo, registra B con Baja Día 1. Una segunda falta, por sí sola, no confirma un cese.' },
      { pregunta: 'Día 1 estaba sin marcar y no aparece el motivo en Día 2', respuesta: 'Para un APTO en seguimiento, el portal necesita una falta registrada en Día 1 y que no exista asistencia que descarte el motivo. Revisa el historial y regulariza la fecha original solo si confirmas lo ocurrido.' },
      { pregunta: 'Un Agregado causa baja al tercer día o después', respuesta: 'El tercer día todavía está dentro del plazo para reportar Baja Día 1 si corresponde. Desde el cuarto día, la baja se atribuye a Formación. Verifica que la ficha figure como Agregado antes de aplicar esta regla.' },
      { pregunta: 'El asesor figura como Observado o Recuperado CAP', respuesta: 'Revisa el tipo registrado en la ficha. El plazo de tres días corresponde a Agregados. Recuperado CAP sigue su propio flujo.' },
      { pregunta: 'El asesor sí asistió y la baja ocurrió después', respuesta: 'Conserva las asistencias previas y registra la baja en su fecha efectiva con el motivo que corresponda. Si una Baja Día 1 no está habilitada, verifica el corte y las marcas antes de guardar.' },
    ],
  },
}
