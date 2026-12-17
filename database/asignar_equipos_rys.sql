BEGIN;

ALTER TABLE public.metas_equipos
  ADD COLUMN IF NOT EXISTS equipo_reclutador_id bigint,
  ADD COLUMN IF NOT EXISTS tipo_asignacion text NOT NULL DEFAULT 'titular'
    CHECK (tipo_asignacion IN ('titular', 'apoyo'));

CREATE INDEX IF NOT EXISTS idx_metas_equipos_cohorte_rys ON public.metas_equipos (
  upper(btrim(grupo)),
  upper(btrim(campana)),
  btrim(COALESCE(periodo::text, '')),
  regexp_replace(COALESCE(semana::text, ''), '[^0-9]', '', 'g')
);

CREATE TABLE IF NOT EXISTS public.asignaciones_equipos_rys (
  grupo text NOT NULL,
  campana text NOT NULL,
  periodo text NOT NULL,
  semana text NOT NULL,
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  actualizado_por uuid NOT NULL,
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (grupo, campana, periodo, semana)
);

ALTER TABLE public.asignaciones_equipos_rys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asignaciones_equipos_rys FROM PUBLIC, anon, authenticated;
GRANT SELECT (grupo, campana, periodo, semana, version) ON public.asignaciones_equipos_rys TO authenticated;
DROP POLICY IF EXISTS leer_asignaciones_equipos_rys ON public.asignaciones_equipos_rys;
CREATE POLICY leer_asignaciones_equipos_rys ON public.asignaciones_equipos_rys
  FOR SELECT TO authenticated USING (true);

CREATE OR REPLACE FUNCTION public.guardar_equipo_rys(
  p_grupo text,
  p_campana text,
  p_periodo text,
  p_semana text,
  p_version uuid,
  p_equipo jsonb,
  p_resultados jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_group text := upper(btrim(p_grupo));
  v_campaign text := upper(btrim(p_campana));
  v_period text := btrim(COALESCE(p_periodo, ''));
  v_week text := regexp_replace(COALESCE(p_semana, ''), '[^0-9]', '', 'g');
  v_cap public.capacidad_rys%ROWTYPE;
  v_version uuid;
  v_before jsonb;
  v_scope text;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.perfiles
    WHERE id = v_actor AND rol::text IN ('admin', 'jefe_rys')
  ) THEN
    RAISE EXCEPTION 'Solo Jefatura RyS o Administración puede asignar equipos.' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(jsonb_typeof(p_equipo), '') <> 'array' THEN
    RAISE EXCEPTION 'El equipo enviado no es válido.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO STRICT v_cap
  FROM public.capacidad_rys c
  WHERE c.codigo = p_grupo AND c.campana = p_campana
    AND btrim(COALESCE(c.periodo::text, '')) = v_period
    AND regexp_replace(COALESCE(NULLIF(c.semana_label, ''), c.semana_trabajo::text, ''), '[^0-9]', '', 'g') = v_week
    AND upper(COALESCE(c.area_traslado, '')) LIKE '%RECLUTA%'
    AND upper(COALESCE(c.area_traslado, '')) NOT LIKE '%RECUPER%'
  FOR UPDATE;

  SELECT version INTO v_version FROM public.asignaciones_equipos_rys
  WHERE (grupo, campana, periodo, semana) = (v_group, v_campaign, v_period, v_week);

  IF v_version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'Otro usuario actualizó este equipo. Cierra y vuelve a abrir la asignación para revisar los cambios.'
      USING ERRCODE = '40001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_equipo) AS m(reclutador_id bigint, tipo text, rq integer, dia1 integer)
    LEFT JOIN public.reclutadores r ON r.id = m.reclutador_id
    WHERE r.id IS NULL OR m.tipo IS NULL OR m.tipo NOT IN ('titular', 'apoyo') OR
      m.rq IS NULL OR m.dia1 IS NULL OR m.rq < 0 OR m.dia1 < 0 OR
      (NOT COALESCE(r.activo, false) AND NOT EXISTS (
        SELECT 1 FROM public.metas_equipos e
        WHERE upper(btrim(e.grupo)) = v_group AND upper(btrim(e.campana)) = v_campaign
          AND btrim(COALESCE(e.periodo::text, '')) = v_period
          AND regexp_replace(COALESCE(e.semana::text, ''), '[^0-9]', '', 'g') = v_week
          AND (e.equipo_reclutador_id = r.id OR
            (e.equipo_reclutador_id IS NULL AND upper(btrim(e.responsable)) = upper(btrim(r.nombre_completo))))
      ))
  ) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_equipo) AS m(reclutador_id bigint)
    GROUP BY m.reclutador_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Revisa que el equipo tenga reclutadores válidos, sin duplicados, y cuotas no negativas.'
      USING ERRCODE = '22023';
  END IF;

  WITH removed AS (
    DELETE FROM public.metas_equipos e
    WHERE upper(btrim(e.grupo)) = v_group AND upper(btrim(e.campana)) = v_campaign
      AND btrim(COALESCE(e.periodo::text, '')) = v_period
      AND regexp_replace(COALESCE(e.semana::text, ''), '[^0-9]', '', 'g') = v_week
    RETURNING equipo_reclutador_id, responsable, tipo_asignacion, rq_individual, meta_dia_1_individual
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(removed)), '[]'::jsonb) INTO v_before FROM removed;

  INSERT INTO public.metas_equipos (
    grupo, campana, periodo, semana, sede, modalidad, horario, fecha, fecha_ingreso_op,
    rq, responsable, documento_responsable, equipo_reclutador_id, tipo_asignacion, rq_individual,
    conteo_individual, lista_actual, meta_dia_0, conectados_dia_0, meta_dia_1_individual,
    conectados_dia_1, meta_dia_1_grupal, total_dia_1, updated_at
  )
  SELECT v_cap.codigo, v_cap.campana, v_cap.periodo,
    COALESCE(NULLIF(v_cap.semana_label, ''), 'SEM ' || v_cap.semana_trabajo::text),
    v_cap.sede, v_cap.modalidad, v_cap.rango_horario, v_cap.fecha_registro, v_cap.fecha_ingreso_op,
    COALESCE(v_cap.rq_solicitado, 0), r.nombre_completo, NULLIF(m.documento, ''), r.id, m.tipo, m.rq,
    COALESCE(m.lista, 0), COALESCE((p_resultados->>'lista')::integer, 0),
    COALESCE(v_cap.meta_dia_0, 0), COALESCE((p_resultados->>'dia0')::integer, 0), m.dia1,
    COALESCE(m.dia1_real, 0), COALESCE(v_cap.meta_dia_1, 0), COALESCE((p_resultados->>'dia1')::integer, 0), now()
  FROM jsonb_to_recordset(p_equipo) AS m(
    reclutador_id bigint, documento text, tipo text, rq integer, dia1 integer, lista integer, dia1_real integer
  )
  JOIN public.reclutadores r ON r.id = m.reclutador_id;

  INSERT INTO public.asignaciones_equipos_rys (grupo, campana, periodo, semana, actualizado_por)
  VALUES (v_group, v_campaign, v_period, v_week, v_actor)
  ON CONFLICT (grupo, campana, periodo, semana) DO UPDATE
  SET version = gen_random_uuid(), actualizado_por = v_actor, actualizado_en = now()
  RETURNING version INTO v_version;

  v_scope := concat_ws(' | ', v_group, v_campaign, v_period, v_week);
  INSERT INTO public.audit_logs
    (tabla_afectada, operacion, id_registro, valores_anteriores, valores_nuevos, usuario_email)
  VALUES ('metas_equipos', 'UPDATE', left(v_scope, 100), v_before,
    jsonb_build_object('cohorte', v_scope, 'usuario_id', v_actor, 'equipo', p_equipo),
    auth.jwt()->>'email');

  RETURN v_version;
EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN
  RAISE EXCEPTION 'No se encontró una cohorte única y vigente en Capacidad para ese grupo.';
END;
$$;
REVOKE ALL ON FUNCTION public.guardar_equipo_rys(text, text, text, text, uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guardar_equipo_rys(text, text, text, text, uuid, jsonb, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
