BEGIN;

-- Configuración privada. La fila por grupo prevalece sobre la de campaña
-- para el mismo cargo. Sin responsable se omite ese destinatario.
CREATE TABLE IF NOT EXISTS public.responsables_alertas_ojt (
  campana text NOT NULL CHECK (campana = upper(btrim(campana))),
  grupo_codigo text NOT NULL DEFAULT '' CHECK (grupo_codigo = upper(btrim(grupo_codigo))),
  cargo text NOT NULL CHECK (cargo IN ('supervisor', 'jefe')),
  usuario_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (campana, grupo_codigo, cargo)
);

ALTER TABLE public.responsables_alertas_ojt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.responsables_alertas_ojt FROM PUBLIC, anon, authenticated;

-- Responsables del piloto confirmados para Claro Postpago.
WITH destinatarios (cuenta, cargo, rol) AS (
  VALUES
    ('pe_manriquerc', 'supervisor', 'supervisor_capacitacion'),
    ('NAVARRO RUIZ JESUS DANIEL', 'jefe', 'jefe_capacitacion')
)
INSERT INTO public.responsables_alertas_ojt (campana, grupo_codigo, cargo, usuario_id)
SELECT 'CLARO POSTPAGO', '', d.cargo, p.id
FROM destinatarios d
JOIN public.perfiles p ON p.nombre = d.cuenta AND p.rol::text = d.rol
WHERE upper(btrim(p.estado)) = 'ACTIVO' AND upper(btrim(p.estado_acceso)) = 'ACTIVO'
ON CONFLICT (campana, grupo_codigo, cargo) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.notificaciones_bajas_ojt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_destinatario_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  campana text NOT NULL,
  grupo_codigo text NOT NULL,
  documento text NOT NULL,
  postulante text NOT NULL,
  fecha_evento date NOT NULL,
  fecha_baja date NOT NULL,
  ultima_marca date NOT NULL,
  dia_ojt integer NOT NULL,
  motivo text NOT NULL,
  anulada boolean NOT NULL DEFAULT false,
  leido boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (usuario_destinatario_id, campana, grupo_codigo, documento, fecha_evento)
);

CREATE INDEX IF NOT EXISTS notificaciones_bajas_ojt_bandeja
  ON public.notificaciones_bajas_ojt (usuario_destinatario_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notificaciones_bajas_ojt_episodios
  ON public.notificaciones_bajas_ojt (campana, grupo_codigo, documento);

ALTER TABLE public.notificaciones_bajas_ojt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notificaciones_bajas_ojt FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (leido) ON public.notificaciones_bajas_ojt TO authenticated;

DROP POLICY IF EXISTS leer_alerta_baja_ojt ON public.notificaciones_bajas_ojt;
CREATE POLICY leer_alerta_baja_ojt ON public.notificaciones_bajas_ojt
  FOR SELECT TO authenticated USING (usuario_destinatario_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS marcar_alerta_baja_ojt ON public.notificaciones_bajas_ojt;
CREATE POLICY marcar_alerta_baja_ojt ON public.notificaciones_bajas_ojt
  FOR UPDATE TO authenticated
  USING (usuario_destinatario_id = (SELECT auth.uid()))
  WITH CHECK (usuario_destinatario_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.fecha_marca_baja_ojt(p_fecha text)
RETURNS date LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = '' AS $$
DECLARE
  partes text[];
BEGIN
  partes := regexp_match(btrim(p_fecha), '^([0-9]{4})[-/]([0-9]{1,2})[-/]([0-9]{1,2})([ T].*)?$');
  IF partes IS NOT NULL THEN
    RETURN make_date(partes[1]::integer, partes[2]::integer, partes[3]::integer);
  END IF;
  partes := regexp_match(btrim(p_fecha), '^([0-9]{1,2})[-/]([0-9]{1,2})[-/]([0-9]{4})$');
  IF partes IS NOT NULL THEN
    RETURN make_date(partes[3]::integer, partes[2]::integer, partes[1]::integer);
  END IF;
  RETURN NULL;
EXCEPTION WHEN datetime_field_overflow THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.sincronizar_alerta_baja_ojt(
  p_campana text, p_grupo text, p_documento text, p_fecha date
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inicio_ojt date;
  ingreso_op date;
  episodio record;
  destinatario uuid;
  alerta_id uuid;
  actualizadas uuid[] := '{}';
BEGIN
  IF p_campana IS DISTINCT FROM 'CLARO POSTPAGO' OR p_fecha IS NULL
     OR nullif(p_grupo, '') IS NULL OR nullif(p_documento, '') IS NULL THEN
    RETURN;
  END IF;

  SELECT min(c.fecha_inicio_ojt), min(c.fecha_ingreso_op) INTO inicio_ojt, ingreso_op
  FROM public.capacidad_rys c
  WHERE upper(btrim(c.campana)) = p_campana
    AND upper(btrim(c.codigo)) = p_grupo
    AND translate(upper(btrim(c.segmento)), 'ÁÉÍÓÚ', 'AEIOU') = 'CLARO PERU'
  HAVING count(*) = 1;
  IF inicio_ojt IS NULL OR ingreso_op IS NULL OR inicio_ojt >= ingreso_op THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.responsables_alertas_ojt
    WHERE campana = p_campana AND grupo_codigo IN ('', p_grupo)
  ) AND NOT EXISTS (
    SELECT 1 FROM public.notificaciones_bajas_ojt
    WHERE campana = p_campana AND grupo_codigo = p_grupo AND documento = p_documento
  ) THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('baja_ojt'), hashtext(p_campana || '|' || p_grupo || '|' || p_documento));

  -- Consolida los cortes de un día y trata una secuencia de marcas B como
  -- un solo episodio, hasta que haya una marca diaria distinta de baja.
  FOR episodio IN
    WITH marcas AS (
      SELECT public.fecha_marca_baja_ojt(a.fecha_registro_asistencia) AS fecha,
        upper(btrim(a.sigla)) = 'B' AND upper(btrim(a.estado)) IN ('CESADO', 'BAJA') AS confirmada,
        coalesce(nullif(btrim(a.motivo_baja), ''), 'Sin motivo registrado') AS motivo,
        concat_ws(' ', a.nombres, a.apellido_paterno, a.apellido_materno) AS nombre,
        a.corte, a.created_at, a.id
      FROM public.consolidado_asistencias a
      WHERE a.documento = p_documento
        AND upper(btrim(a.campana)) = p_campana
        AND upper(coalesce(nullif(btrim(a.codigo_grupo), ''), btrim(a.grupo))) = p_grupo
    ), dias AS (
      SELECT DISTINCT ON (fecha) fecha, coalesce(confirmada, false) AS confirmada, motivo, nombre
      FROM marcas WHERE fecha IS NOT NULL
      ORDER BY fecha, confirmada DESC NULLS LAST, corte DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
    ), bloques AS (
      SELECT *, count(*) FILTER (WHERE NOT confirmada) OVER (ORDER BY fecha) AS bloque
      FROM dias
    ), bajas AS (
      SELECT min(fecha) AS inicio, max(fecha) AS fin,
        (array_agg(motivo ORDER BY fecha))[1] AS motivo,
        (array_agg(nombre ORDER BY fecha))[1] AS nombre
      FROM bloques WHERE confirmada GROUP BY bloque
    )
    SELECT b.* FROM bajas b
    WHERE b.inicio >= inicio_ojt AND b.inicio < ingreso_op
      AND (
        p_fecha BETWEEN b.inicio AND b.fin
        OR EXISTS (
          SELECT 1 FROM public.notificaciones_bajas_ojt n
          WHERE n.campana = p_campana AND n.grupo_codigo = p_grupo AND n.documento = p_documento
            AND NOT n.anulada AND p_fecha BETWEEN n.fecha_baja AND n.ultima_marca
            AND b.inicio <= n.ultima_marca AND b.fin >= n.fecha_baja
        )
      )
    ORDER BY b.inicio
  LOOP
    FOR destinatario IN
      SELECT DISTINCT usuario_id FROM (
        SELECT DISTINCT ON (r.cargo) r.usuario_id
        FROM public.responsables_alertas_ojt r
        JOIN public.perfiles p ON p.id = r.usuario_id
        WHERE r.campana = p_campana AND r.grupo_codigo IN ('', p_grupo)
          AND upper(btrim(p.estado)) = 'ACTIVO' AND upper(btrim(p.estado_acceso)) = 'ACTIVO'
        ORDER BY r.cargo, r.grupo_codigo DESC
      ) responsables ORDER BY usuario_id
    LOOP
      SELECT n.id INTO alerta_id
      FROM public.notificaciones_bajas_ojt n
      WHERE n.usuario_destinatario_id = destinatario AND n.campana = p_campana
        AND n.grupo_codigo = p_grupo AND n.documento = p_documento
        AND n.id <> ALL(actualizadas)
        AND (n.fecha_evento = episodio.inicio
          OR (NOT n.anulada AND episodio.inicio <= n.ultima_marca AND episodio.fin >= n.fecha_baja))
      ORDER BY (n.fecha_evento = episodio.inicio) DESC, n.fecha_evento
      LIMIT 1;

      IF alerta_id IS NOT NULL THEN
        UPDATE public.notificaciones_bajas_ojt
        SET fecha_baja = episodio.inicio, ultima_marca = episodio.fin,
            dia_ojt = episodio.inicio - inicio_ojt + 1, motivo = episodio.motivo,
            postulante = coalesce(nullif(btrim(episodio.nombre), ''), p_documento),
            leido = leido AND NOT anulada, anulada = false
        WHERE id = alerta_id;
      ELSIF p_fecha = episodio.inicio THEN
        INSERT INTO public.notificaciones_bajas_ojt (
          usuario_destinatario_id, campana, grupo_codigo, documento, postulante,
          fecha_evento, fecha_baja, ultima_marca, dia_ojt, motivo
        ) VALUES (
          destinatario, p_campana, p_grupo, p_documento,
          coalesce(nullif(btrim(episodio.nombre), ''), p_documento),
          episodio.inicio, episodio.inicio, episodio.fin, episodio.inicio - inicio_ojt + 1, episodio.motivo
        )
        ON CONFLICT (usuario_destinatario_id, campana, grupo_codigo, documento, fecha_evento)
          DO NOTHING RETURNING id INTO alerta_id;
      END IF;
      IF alerta_id IS NOT NULL THEN
        actualizadas := array_append(actualizadas, alerta_id);
      END IF;
    END LOOP;
  END LOOP;

  UPDATE public.notificaciones_bajas_ojt n
  SET anulada = true, leido = false
  WHERE n.campana = p_campana AND n.grupo_codigo = p_grupo AND n.documento = p_documento
    AND NOT n.anulada AND p_fecha BETWEEN n.fecha_baja AND n.ultima_marca
    AND n.id <> ALL(actualizadas);
END;
$$;

CREATE OR REPLACE FUNCTION public.notificar_baja_confirmada_ojt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
    (NEW.documento, NEW.campana, NEW.codigo_grupo, NEW.grupo, NEW.fecha_registro_asistencia, NEW.sigla, NEW.estado, NEW.motivo_baja, NEW.corte)
    IS NOT DISTINCT FROM
    (OLD.documento, OLD.campana, OLD.codigo_grupo, OLD.grupo, OLD.fecha_registro_asistencia, OLD.sigla, OLD.estado, OLD.motivo_baja, OLD.corte)
  THEN
    RETURN NULL;
  END IF;

  IF TG_OP <> 'DELETE' THEN
    PERFORM public.sincronizar_alerta_baja_ojt(
      upper(btrim(NEW.campana)), upper(coalesce(nullif(btrim(NEW.codigo_grupo), ''), btrim(NEW.grupo))),
      NEW.documento, public.fecha_marca_baja_ojt(NEW.fecha_registro_asistencia)
    );
  END IF;
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND
    (NEW.documento, NEW.campana, NEW.codigo_grupo, NEW.grupo, NEW.fecha_registro_asistencia)
    IS DISTINCT FROM
    (OLD.documento, OLD.campana, OLD.codigo_grupo, OLD.grupo, OLD.fecha_registro_asistencia)) THEN
    PERFORM public.sincronizar_alerta_baja_ojt(
      upper(btrim(OLD.campana)), upper(coalesce(nullif(btrim(OLD.codigo_grupo), ''), btrim(OLD.grupo))),
      OLD.documento, public.fecha_marca_baja_ojt(OLD.fecha_registro_asistencia)
    );
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fecha_marca_baja_ojt(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sincronizar_alerta_baja_ojt(text, text, text, date) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notificar_baja_confirmada_ojt() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS bajas_confirmadas_ojt ON public.consolidado_asistencias;
CREATE CONSTRAINT TRIGGER bajas_confirmadas_ojt
  AFTER INSERT OR UPDATE OR DELETE ON public.consolidado_asistencias
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION public.notificar_baja_confirmada_ojt();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notificaciones_bajas_ojt'
    ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notificaciones_bajas_ojt;
  END IF;
END;
$$;

COMMIT;
