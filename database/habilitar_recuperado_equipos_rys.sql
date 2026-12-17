BEGIN;

DO $migration$
DECLARE
  definition text;
  previous_filter constant text := $filter$    AND upper(COALESCE(c.area_traslado, '')) LIKE '%RECLUTA%'
    AND upper(COALESCE(c.area_traslado, '')) NOT LIKE '%RECUPER%'$filter$;
  new_filter constant text := $filter$    AND (
      upper(btrim(COALESCE(c.area_traslado, ''))) = 'RECUPERADO'
      OR (upper(COALESCE(c.area_traslado, '')) LIKE '%RECLUTA%'
          AND upper(COALESCE(c.area_traslado, '')) NOT LIKE '%RECUPER%')
    )$filter$;
BEGIN
  SELECT pg_get_functiondef('public.guardar_equipo_rys(text,text,text,text,uuid,jsonb,jsonb)'::regprocedure) INTO definition;

  IF strpos(definition, new_filter) > 0 THEN
    RETURN;
  END IF;
  IF strpos(definition, previous_filter) = 0 THEN
    RAISE EXCEPTION 'No se encontró el filtro esperado en guardar_equipo_rys. Revisa la definición vigente.';
  END IF;

  EXECUTE replace(definition, previous_filter, new_filter);
END;
$migration$;

NOTIFY pgrst, 'reload schema';

COMMIT;
