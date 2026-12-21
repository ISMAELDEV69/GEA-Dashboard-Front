BEGIN;

-- Extiende el piloto sobre la función instalada, conservando la lógica de episodios.
DO $migration$
DECLARE
  funcion regprocedure := 'public.sincronizar_alerta_baja_ojt(text,text,text,date)'::regprocedure;
  definicion text := pg_get_functiondef(funcion);
  antes text := $guard$p_campana IS DISTINCT FROM 'CLARO POSTPAGO'$guard$;
  despues text := $guard$(p_campana IS NULL OR p_campana NOT IN ('CLARO POSTPAGO', 'CLARO POSTPAGO - CROSS'))$guard$;
BEGIN
  IF position(despues in definicion) > 0 THEN
    RETURN;
  END IF;
  IF length(definicion) - length(replace(definicion, antes, '')) <> length(antes) THEN
    RAISE EXCEPTION 'La función de alertas OJT no coincide con la versión esperada.';
  END IF;
  EXECUTE replace(definicion, antes, despues);
END;
$migration$;

INSERT INTO public.responsables_alertas_ojt (campana, grupo_codigo, cargo, usuario_id)
SELECT 'CLARO POSTPAGO - CROSS', '', r.cargo, r.usuario_id
FROM public.responsables_alertas_ojt r
JOIN public.perfiles p ON p.id = r.usuario_id
WHERE r.campana = 'CLARO POSTPAGO' AND r.grupo_codigo = ''
  AND upper(btrim(p.estado)) = 'ACTIVO' AND upper(btrim(p.estado_acceso)) = 'ACTIVO'
  AND ((r.cargo = 'supervisor' AND p.nombre = 'pe_manriquerc')
    OR (r.cargo = 'jefe' AND p.nombre = 'NAVARRO RUIZ JESUS DANIEL'))
ON CONFLICT (campana, grupo_codigo, cargo) DO NOTHING;

DO $validate$
BEGIN
  IF (SELECT count(*)
      FROM public.responsables_alertas_ojt r
      JOIN public.perfiles p ON p.id = r.usuario_id
      WHERE r.campana = 'CLARO POSTPAGO - CROSS' AND r.grupo_codigo = ''
        AND upper(btrim(p.estado)) = 'ACTIVO' AND upper(btrim(p.estado_acceso)) = 'ACTIVO'
        AND ((r.cargo = 'supervisor' AND p.nombre = 'pe_manriquerc')
          OR (r.cargo = 'jefe' AND p.nombre = 'NAVARRO RUIZ JESUS DANIEL'))) <> 2
  THEN
    RAISE EXCEPTION 'No se confirmaron las dos cuentas del piloto Cross.';
  END IF;
END;
$validate$;

COMMIT;
