export const rolesGuia = [
  'admin', 'reclutador', 'coordinador_rys', 'jefe_rys', 'formador',
  'supervisor_capacitacion', 'coordinador_capacitacion', 'jefe_capacitacion'
]

export const guiaRutas = {
  reclutamiento: { label: 'Reclutamiento', temas: ['nominas', 'marcacion'] },
  capacitacion: { label: 'Capacitación', temas: ['nominas', 'marcacion', 'regularizacion'] },
}

export function resolverGuiaInicial(rol, tema) {
  const rolesCapa = ['formador', 'supervisor_capacitacion', 'coordinador_capacitacion', 'jefe_capacitacion']
  const ruta = tema === 'regularizacion' || rolesCapa.includes(rol) ? 'capacitacion' : 'reclutamiento'
  const temas = guiaRutas[ruta].temas
  return { ruta, tema: temas.includes(tema) ? tema : temas[0] }
}

export const guiaTemas = {
  nominas: {
    titulo: 'Nóminas',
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
        'En Operación & Capa, consulta el estado de Día 1 y las observaciones. Registra la asistencia del formador en Marcación de Asistencia.',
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
    descripcion: 'Registra la presencia o falta de cada asesor en la fecha oficial de inicio.',
    accesos: [
      { id: 'asistencia', label: 'Abrir Marcación' },
      { id: 'nominas_completar', label: 'Abrir Nóminas' },
      { id: 'reportedia1', label: 'Abrir Reporte Día 1' },
    ],
    pasos: {
      reclutamiento: [
        'En Nóminas, selecciona el mismo período, semana, segmento, campaña y GPE que se usaron para adjudicar.',
        'En Operación & Capa, registra ASISTIO o FALTA en la columna Día 1 y agrega una observación cuando corresponda.',
        'Si tienes acceso al Reporte Día 1, abre el detalle del grupo y revisa la auditoría y conciliación de Día 1.',
      ],
      capacitacion: [
        'Abre Marcación de Asistencia, selecciona el grupo y verifica la fecha oficial de Día 1 y el corte que corresponde.',
        'Busca al asesor por documento. Marca A si asistió, FI para falta injustificada o FJ para falta justificada, según lo ocurrido en ese corte.',
        'Pulsa Guardar Cambios y vuelve a comprobar la marca. Si un APTO faltó y avisa que llegará el Día 2, deja la falta registrada y revisa su resultado al día siguiente.',
      ],
    },
    resultado: {
      reclutamiento: 'La marca de RyS aparece en Nóminas y puede compararse por persona con la marca de Formación.',
      capacitacion: 'La asistencia queda guardada con el documento, la fecha y el corte correctos. El Día 1 conserva lo que realmente ocurrió.',
    },
    casos: [
      { pregunta: 'El asesor avisó que faltará el Día 1 y se incorporará el Día 2', respuesta: 'Registra la falta del Día 1 que corresponda y comprueba el Día 2 si se presentó. Si asiste, marca A el Día 2. Si vuelve a faltar, verifica la regla de Baja Día 1 antes de confirmar el motivo.' },
      { pregunta: 'Asistió en el primer corte y faltó en el segundo', respuesta: 'Conserva el registro de cada corte. Si se confirma la baja en el tercer corte después de la falta del segundo, revisa si el portal habilita Baja Día 1 para ese caso.' },
      { pregunta: 'RyS marcó Falta y Formación marcó Baja Día 1', respuesta: 'En el Reporte Día 1, estas marcas son compatibles para el mismo asesor confirmado como Baja Día 1. Si aparece otra diferencia, revisa el detalle de la persona en la conciliación del grupo.' },
      { pregunta: 'Falta una fecha anterior en la marcación del grupo', respuesta: 'Si el portal avisa de días pendientes, revisa qué ocurrió realmente en esas fechas y complétalos antes de cerrar la marcación.' },
    ],
  },
  regularizacion: {
    titulo: 'Regularización de Día 1',
    descripcion: 'Corrige una marca guardada y registra qué ocurrió con el asesor el Día 2.',
    accesos: [{ id: 'asistencia', label: 'Abrir Marcación' }, { id: 'reportedia1', label: 'Abrir Reporte Día 1' }],
    pasos: {
      comunes: [
        'En Marcación de Asistencia, elige la campaña y el grupo. Busca al asesor y abre Regularizar en su fila.',
        'Revisa la fecha oficial de Día 1, las marcas previas y sus cortes. Haz el cambio en la fecha en que ocurrió el hecho.',
        'Si un APTO faltó el Día 1 y se presenta el Día 2, registra A en Día 2 y conserva la falta de Día 1.',
        'Si volvió a faltar y se confirmó el cese, elige B y el motivo Baja Día 1 cuando el portal lo habilite. Pulsa Guardar Regularización y vuelve a revisar el historial.',
      ],
    },
    resultado: { comun: 'El historial refleja las fechas reales. Una reincorporación conserva la falta anterior y una Baja Día 1 confirmada queda registrada con su motivo.' },
    casos: [
      { pregunta: 'APTO con falta en Día 1 y asistencia en Día 2', respuesta: 'Registra A en Día 2. Si ya tenía una baja registrada, revisa el historial y regularízala para que el asesor quede incorporado. El Día 1 conserva la falta.' },
      { pregunta: 'APTO con falta en Día 1 y nueva falta en Día 2', respuesta: 'Si se confirma que no continuará y el portal habilita el motivo, registra B con Baja Día 1. Una segunda falta, por sí sola, no confirma un cese.' },
      { pregunta: 'Día 1 estaba sin marcar y no aparece el motivo en Día 2', respuesta: 'Para un APTO en seguimiento, el portal necesita una falta registrada en Día 1 y que no exista asistencia que descarte el motivo. Revisa el historial y regulariza la fecha original solo si confirmas lo ocurrido.' },
      { pregunta: 'Es Agregado, Observado o Recuperado CAP', respuesta: 'Revisa su tipo de ingreso antes de aplicar un motivo. Agregado u Observado pueden tener habilitado Baja Día 1 hasta el Día 2 si cumplen la regla. Recuperado CAP sigue su propio flujo y no se marca como Baja Día 1.' },
      { pregunta: 'El asesor sí asistió y la baja ocurrió después', respuesta: 'Conserva las asistencias previas y registra la baja en su fecha efectiva con el motivo que corresponda. Si una Baja Día 1 no está habilitada, verifica el corte y las marcas antes de guardar.' },
    ],
  },
}
