import { supabase } from './supabase'

export async function fetchNotificacionesBajasOjt(userId, limit = 35) {
  if (!supabase || !userId) return []
  const { data, error } = await supabase.from('notificaciones_bajas_ojt')
    .select('id,campana,grupo_codigo,documento,postulante,fecha_baja,dia_ojt,motivo,anulada,leido,created_at')
    .eq('usuario_destinatario_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit)
  // Permite publicar la campana antes de aplicar la migración.
  if (error?.code === 'PGRST205' || error?.code === '42P01') return []
  if (error) throw error
  return (data || []).map(n => ({
    ...n,
    esBajaOjt: true,
    titulo: n.anulada ? 'Baja de OJT corregida' : 'Baja confirmada en OJT',
    mensaje: `Día ${n.dia_ojt} de OJT · ${n.motivo}`,
    datos: { codigo: n.grupo_codigo, campana: n.campana }
  }))
}

export async function marcarNotificacionesBajasOjtLeidas(userId, id) {
  if (!supabase || !userId) return
  let query = supabase.from('notificaciones_bajas_ojt').update({ leido: true })
    .eq('usuario_destinatario_id', userId).eq('leido', false)
  if (id) query = query.eq('id', id)
  const { error } = await query
  if (error && error.code !== 'PGRST205' && error.code !== '42P01') throw error
}
