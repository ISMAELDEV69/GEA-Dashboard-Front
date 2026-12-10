-- ==============================================================================
-- MIGRACIÓN INTEGRAL: Tabla Única de Capacitación (equipo_formacion) +
-- Vínculo directo user_id (Capacitación / Reclutamiento / Externos) +
-- Trazabilidad automática en audit_logs
-- ==============================================================================

-- 1. Ampliar equipo_formacion (Tabla Única de Capacitación)
ALTER TABLE public.equipo_formacion
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS campana VARCHAR(150),
  ADD COLUMN IF NOT EXISTS correo_acceso VARCHAR(255),
  ADD COLUMN IF NOT EXISTS rol_sistema VARCHAR(50),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS created_by UUID,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_by UUID;

-- Rellenar campana desde subcampana si aún está vacía
UPDATE public.equipo_formacion
SET campana = NULLIF(TRIM(subcampana), '')
WHERE campana IS NULL AND NULLIF(TRIM(subcampana), '') IS NOT NULL;

-- Índice único parcial por user_id para relación 1:1 con auth.users
CREATE UNIQUE INDEX IF NOT EXISTS uq_equipo_formacion_user_id
  ON public.equipo_formacion (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_equipo_formacion_segmento_campana
  ON public.equipo_formacion (segmento, campana);

-- 2. Ampliar equipo_reclutamiento con vínculo directo a auth.users y auditoría
ALTER TABLE public.equipo_reclutamiento
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS correo_acceso VARCHAR(255),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_by UUID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_equipo_reclutamiento_user_id
  ON public.equipo_reclutamiento (user_id)
  WHERE user_id IS NOT NULL;

-- 3. Ampliar perfiles para clasificar origen (CAPACITACION / RECLUTAMIENTO / EXTERNO)
ALTER TABLE public.perfiles
  ADD COLUMN IF NOT EXISTS tipo_usuario VARCHAR(25) DEFAULT 'EXTERNO',
  ADD COLUMN IF NOT EXISTS documento VARCHAR(30),
  ADD COLUMN IF NOT EXISTS empresa_externa VARCHAR(150),
  ADD COLUMN IF NOT EXISTS estado_acceso VARCHAR(20) DEFAULT 'ACTIVO',
  ADD COLUMN IF NOT EXISTS creado_por UUID,
  ADD COLUMN IF NOT EXISTS ultimo_acceso TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_perfiles_tipo_doc
  ON public.perfiles (tipo_usuario, documento);

-- 4. Ampliar audit_logs para trazabilidad completa
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS actor_user_id UUID,
  ADD COLUMN IF NOT EXISTS actor_rol VARCHAR(50),
  ADD COLUMN IF NOT EXISTS modulo VARCHAR(50),
  ADD COLUMN IF NOT EXISTS campos_modificados TEXT[];

CREATE INDEX IF NOT EXISTS idx_audit_logs_fecha_modulo
  ON public.audit_logs (fecha DESC, modulo);

-- 5. Unificar tabla física formadores -> equipo_formacion + re-apuntar FKs + Vista de compatibilidad
DO $$
DECLARE
  v_relkind CHAR;
  r RECORD;
  v_has_grupos_cap BOOLEAN;
  v_has_perfiles_form_doc BOOLEAN;
BEGIN
  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'formadores';

  IF v_relkind = 'r' THEN
    -- 5.1 Migrar registros de formadores hacia equipo_formacion sin perder datos existentes
    INSERT INTO public.equipo_formacion (
      documento,
      nombres_completos,
      datos_completos,
      sede,
      segmento,
      campana,
      subcampana,
      cargo_contractual,
      cargo_funcional,
      estado,
      fecha_inicio,
      fecha_cese,
      updated_at
    )
    SELECT
      TRIM(f.documento),
      UPPER(TRIM(f.nombre_completo)),
      UPPER(TRIM(f.nombre_completo)),
      NULLIF(TRIM(f.sede), ''),
      NULLIF(TRIM(f.segmento), ''),
      NULLIF(TRIM(f.subcampana), ''),
      NULLIF(TRIM(f.subcampana), ''),
      COALESCE(NULLIF(TRIM(f.cargo_contractual), ''), 'FORMADOR'),
      COALESCE(NULLIF(TRIM(f.cargo_funcional), ''), 'FORMADOR'),
      UPPER(COALESCE(NULLIF(TRIM(f.estado), ''), 'ACTIVO')),
      f.fecha_inicio,
      f.fecha_cese,
      NOW()
    FROM public.formadores f
    WHERE NULLIF(TRIM(f.documento), '') IS NOT NULL
    ON CONFLICT (documento) DO UPDATE SET
      sede              = COALESCE(NULLIF(TRIM(public.equipo_formacion.sede), ''), EXCLUDED.sede),
      segmento          = COALESCE(NULLIF(TRIM(public.equipo_formacion.segmento), ''), EXCLUDED.segmento),
      campana           = COALESCE(NULLIF(TRIM(public.equipo_formacion.campana), ''), EXCLUDED.campana),
      subcampana        = COALESCE(NULLIF(TRIM(public.equipo_formacion.subcampana), ''), EXCLUDED.subcampana),
      cargo_contractual = COALESCE(NULLIF(TRIM(public.equipo_formacion.cargo_contractual), ''), EXCLUDED.cargo_contractual),
      cargo_funcional   = COALESCE(NULLIF(TRIM(public.equipo_formacion.cargo_funcional), ''), EXCLUDED.cargo_funcional),
      estado            = COALESCE(NULLIF(TRIM(public.equipo_formacion.estado), ''), EXCLUDED.estado),
      fecha_inicio      = COALESCE(public.equipo_formacion.fecha_inicio, EXCLUDED.fecha_inicio),
      fecha_cese        = COALESCE(public.equipo_formacion.fecha_cese, EXCLUDED.fecha_cese);

    -- 5.2 Soltar cualquier Foreign Key que apunte a public.formadores
    FOR r IN
      SELECT con.conname, rel.relname AS src_table, nsp.nspname AS src_schema
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
      WHERE con.contype = 'f'
        AND con.confrelid = 'public.formadores'::regclass
    LOOP
      EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS %I', r.src_schema, r.src_table, r.conname);
    END LOOP;

    -- 5.3 Eliminar la tabla física duplicada formadores
    DROP TABLE public.formadores CASCADE;

    -- 5.4 Re-apuntar FKs conocidas hacia equipo_formacion(documento) como NOT VALID para seguridad
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'grupos_capacitacion' AND column_name = 'formador_documento'
    ) INTO v_has_grupos_cap;

    IF v_has_grupos_cap THEN
      ALTER TABLE public.grupos_capacitacion
        DROP CONSTRAINT IF EXISTS grupos_capacitacion_formador_documento_fkey,
        ADD CONSTRAINT grupos_capacitacion_formador_documento_fkey
          FOREIGN KEY (formador_documento) REFERENCES public.equipo_formacion(documento) ON DELETE SET NULL NOT VALID;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'perfiles' AND column_name = 'formador_documento'
    ) INTO v_has_perfiles_form_doc;

    IF v_has_perfiles_form_doc THEN
      ALTER TABLE public.perfiles
        DROP CONSTRAINT IF EXISTS perfiles_formador_documento_fkey,
        ADD CONSTRAINT perfiles_formador_documento_fkey
          FOREIGN KEY (formador_documento) REFERENCES public.equipo_formacion(documento) ON DELETE SET NULL NOT VALID;
    END IF;
  END IF;
END $$;

-- 6. Limpiar duplicación histórica de apellidos en equipo_formacion (ej. "NOMBRE APELLIDOS APELLIDOS")
DO $$
DECLARE
  r RECORD;
  v_ap TEXT;
  v_nom TEXT;
  v_clean_nom TEXT;
BEGIN
  FOR r IN
    SELECT documento, nombres_completos, apellido_paterno, apellido_materno
    FROM public.equipo_formacion
    WHERE NULLIF(TRIM(apellido_paterno), '') IS NOT NULL
      AND NULLIF(TRIM(apellido_materno), '') IS NOT NULL
      AND NULLIF(TRIM(nombres_completos), '') IS NOT NULL
  LOOP
    v_ap := UPPER(REGEXP_REPLACE(TRIM(r.apellido_paterno || ' ' || r.apellido_materno), '\s+', ' ', 'g'));
    v_nom := UPPER(REGEXP_REPLACE(TRIM(r.nombres_completos), '\s+', ' ', 'g'));
    v_clean_nom := v_nom;

    IF v_nom LIKE '% ' || v_ap THEN
      v_clean_nom := TRIM(LEFT(v_nom, LENGTH(v_nom) - LENGTH(v_ap) - 1));
    END IF;

    IF v_clean_nom <> '' AND v_clean_nom <> v_nom THEN
      UPDATE public.equipo_formacion
      SET
        nombres_completos = v_clean_nom,
        datos_completos = TRIM(v_clean_nom || ' ' || v_ap)
      WHERE documento = r.documento;
    END IF;
  END LOOP;
END $$;

-- 7. Vista de compatibilidad public.formadores sobre equipo_formacion
DROP VIEW IF EXISTS public.formadores;
CREATE OR REPLACE VIEW public.formadores AS
SELECT
  documento,
  UPPER(TRIM(COALESCE(
    NULLIF(TRIM(datos_completos), ''),
    TRIM(CONCAT_WS(' ', nombres_completos, apellido_paterno, apellido_materno))
  ))) AS nombre_completo,
  sede,
  segmento,
  COALESCE(NULLIF(TRIM(campana), ''), subcampana) AS subcampana,
  campana,
  cargo_contractual,
  cargo_funcional,
  estado,
  fecha_inicio,
  fecha_cese,
  usuario_alix,
  user_id,
  updated_at
FROM public.equipo_formacion;

-- Permitir lecturas y redirigir escrituras legacy de la vista formadores hacia equipo_formacion
GRANT SELECT, INSERT, UPDATE ON public.formadores TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.fn_formadores_view_upsert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.equipo_formacion (
    documento, nombres_completos, datos_completos, sede, segmento, campana, subcampana,
    cargo_contractual, cargo_funcional, estado, fecha_inicio, fecha_cese, usuario_alix, user_id, updated_at
  ) VALUES (
    TRIM(NEW.documento),
    UPPER(TRIM(NEW.nombre_completo)),
    UPPER(TRIM(NEW.nombre_completo)),
    NULLIF(TRIM(NEW.sede), ''),
    NULLIF(TRIM(NEW.segmento), ''),
    COALESCE(NULLIF(TRIM(NEW.campana), ''), NULLIF(TRIM(NEW.subcampana), '')),
    COALESCE(NULLIF(TRIM(NEW.subcampana), ''), NULLIF(TRIM(NEW.campana), '')),
    COALESCE(NULLIF(TRIM(NEW.cargo_contractual), ''), 'FORMADOR'),
    COALESCE(NULLIF(TRIM(NEW.cargo_funcional), ''), 'FORMADOR'),
    UPPER(COALESCE(NULLIF(TRIM(NEW.estado), ''), 'ACTIVO')),
    NEW.fecha_inicio,
    NEW.fecha_cese,
    NULLIF(TRIM(NEW.usuario_alix), ''),
    NEW.user_id,
    NOW()
  )
  ON CONFLICT (documento) DO UPDATE SET
    nombres_completos = COALESCE(NULLIF(TRIM(public.equipo_formacion.nombres_completos), ''), EXCLUDED.nombres_completos),
    datos_completos   = EXCLUDED.datos_completos,
    sede              = COALESCE(EXCLUDED.sede, public.equipo_formacion.sede),
    segmento          = COALESCE(EXCLUDED.segmento, public.equipo_formacion.segmento),
    campana           = COALESCE(EXCLUDED.campana, public.equipo_formacion.campana),
    subcampana        = COALESCE(EXCLUDED.subcampana, public.equipo_formacion.subcampana),
    cargo_contractual = COALESCE(EXCLUDED.cargo_contractual, public.equipo_formacion.cargo_contractual),
    cargo_funcional   = COALESCE(EXCLUDED.cargo_funcional, public.equipo_formacion.cargo_funcional),
    estado            = COALESCE(EXCLUDED.estado, public.equipo_formacion.estado),
    updated_at        = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_formadores_view_upsert ON public.formadores;
CREATE TRIGGER trg_formadores_view_upsert
  INSTEAD OF INSERT OR UPDATE ON public.formadores
  FOR EACH ROW EXECUTE FUNCTION public.fn_formadores_view_upsert();

-- 8. Backfill seguro de user_id en equipo_formacion, equipo_reclutamiento y perfiles
DO $$
BEGIN
  -- 8.1 Vincular equipo_formacion.user_id por usuario_alix <-> email prefix o perfiles.nombre (solo matches únicos 1:1)
  WITH candidates AS (
    SELECT
      ef.documento,
      au.id AS uid,
      au.email,
      p.rol::text AS rol_text,
      COUNT(*) OVER (PARTITION BY ef.documento) AS cnt_per_doc,
      COUNT(*) OVER (PARTITION BY au.id) AS cnt_per_uid
    FROM public.equipo_formacion ef
    JOIN public.perfiles p ON (
      NULLIF(TRIM(ef.usuario_alix), '') IS NOT NULL AND LOWER(TRIM(p.nombre)) = LOWER(TRIM(ef.usuario_alix))
    )
    JOIN auth.users au ON au.id = p.id
    WHERE ef.user_id IS NULL
  )
  UPDATE public.equipo_formacion ef
  SET
    user_id = c.uid,
    correo_acceso = COALESCE(ef.correo_acceso, c.email),
    rol_sistema = COALESCE(ef.rol_sistema, c.rol_text)
  FROM candidates c
  WHERE ef.documento = c.documento
    AND c.cnt_per_doc = 1
    AND c.cnt_per_uid = 1
    AND NOT EXISTS (SELECT 1 FROM public.equipo_formacion ef2 WHERE ef2.user_id = c.uid);

  -- Match adicional por prefijo de correo en auth.users
  WITH candidates_email AS (
    SELECT
      ef.documento,
      au.id AS uid,
      au.email,
      p.rol::text AS rol_text,
      COUNT(*) OVER (PARTITION BY ef.documento) AS cnt_per_doc,
      COUNT(*) OVER (PARTITION BY au.id) AS cnt_per_uid
    FROM public.equipo_formacion ef
    JOIN auth.users au ON NULLIF(TRIM(ef.usuario_alix), '') IS NOT NULL
      AND LOWER(SPLIT_PART(au.email, '@', 1)) = LOWER(TRIM(ef.usuario_alix))
    LEFT JOIN public.perfiles p ON p.id = au.id
    WHERE ef.user_id IS NULL
  )
  UPDATE public.equipo_formacion ef
  SET
    user_id = c.uid,
    correo_acceso = COALESCE(ef.correo_acceso, c.email),
    rol_sistema = COALESCE(ef.rol_sistema, c.rol_text)
  FROM candidates_email c
  WHERE ef.documento = c.documento
    AND c.cnt_per_doc = 1
    AND c.cnt_per_uid = 1
    AND NOT EXISTS (SELECT 1 FROM public.equipo_formacion ef2 WHERE ef2.user_id = c.uid);

  -- 8.2 Vincular equipo_reclutamiento.user_id por alix
  WITH rec_candidates AS (
    SELECT
      er.documento,
      au.id AS uid,
      au.email,
      COUNT(*) OVER (PARTITION BY er.documento) AS cnt_per_doc,
      COUNT(*) OVER (PARTITION BY au.id) AS cnt_per_uid
    FROM public.equipo_reclutamiento er
    JOIN auth.users au ON NULLIF(TRIM(er.alix), '') IS NOT NULL
      AND LOWER(SPLIT_PART(au.email, '@', 1)) = LOWER(TRIM(er.alix))
    WHERE er.user_id IS NULL
  )
  UPDATE public.equipo_reclutamiento er
  SET
    user_id = c.uid,
    correo_acceso = COALESCE(er.correo_acceso, c.email)
  FROM rec_candidates c
  WHERE er.documento = c.documento
    AND c.cnt_per_doc = 1
    AND c.cnt_per_uid = 1
    AND NOT EXISTS (SELECT 1 FROM public.equipo_reclutamiento er2 WHERE er2.user_id = c.uid);

  -- 8.3 Clasificar perfiles con tipo_usuario y documento
  UPDATE public.perfiles p
  SET
    tipo_usuario = 'CAPACITACION',
    documento = COALESCE(p.documento, ef.documento),
    segmento = COALESCE(NULLIF(TRIM(p.segmento), ''), ef.segmento)
  FROM public.equipo_formacion ef
  WHERE ef.user_id = p.id;

  UPDATE public.perfiles p
  SET
    tipo_usuario = 'RECLUTAMIENTO',
    documento = COALESCE(p.documento, er.documento)
  FROM public.equipo_reclutamiento er
  WHERE er.user_id = p.id
    AND (p.tipo_usuario IS NULL OR p.tipo_usuario = 'EXTERNO');

  UPDATE public.perfiles
  SET tipo_usuario = CASE
    WHEN rol::text IN ('formador', 'supervisor_capacitacion', 'coordinador_capacitacion', 'jefe_capacitacion') THEN 'CAPACITACION'
    WHEN rol::text IN ('reclutador', 'coordinador_rys', 'jefe_rys') THEN 'RECLUTAMIENTO'
    ELSE 'EXTERNO'
  END
  WHERE tipo_usuario IS NULL;
END $$;

-- 9. Actualizar RPC admin_create_user para guardar usuario + equipo_formacion / equipo_reclutamiento en una operación
DROP FUNCTION IF EXISTS public.admin_create_user(TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.admin_create_user(
  p_email           TEXT,
  p_password        TEXT,
  p_nombre          TEXT DEFAULT NULL,
  p_rol             TEXT DEFAULT 'visor',
  p_tipo_usuario    TEXT DEFAULT NULL,
  p_documento       TEXT DEFAULT NULL,
  p_segmento        TEXT DEFAULT NULL,
  p_campana         TEXT DEFAULT NULL,
  p_sede            TEXT DEFAULT NULL,
  p_cargo_funcional TEXT DEFAULT NULL,
  p_empresa_externa TEXT DEFAULT NULL,
  p_usuario_alix    TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_uid           UUID;
  v_safe_rol      TEXT;
  v_clean_email   TEXT;
  v_display_name  TEXT;
  v_caller_role   TEXT;
  v_tipo          TEXT;
  v_doc           TEXT;
  v_alix          TEXT;
  v_seg           TEXT;
  v_camp          TEXT;
  v_sede          TEXT;
  v_cargo         TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para realizar esta acción';
  END IF;

  SELECT rol::text INTO v_caller_role FROM public.perfiles WHERE id = auth.uid();

  IF v_caller_role NOT IN ('admin', 'coordinador_rys', 'jefe_rys', 'coordinador_capacitacion', 'jefe_capacitacion') THEN
    RAISE EXCEPTION 'No tienes permisos para crear o gestionar usuarios';
  END IF;

  IF v_caller_role != 'admin' AND p_rol = 'admin' THEN
    RAISE EXCEPTION 'Solo un Administrador puede crear usuarios con rol admin';
  END IF;

  IF v_caller_role IN ('coordinador_rys', 'jefe_rys') AND p_rol NOT IN ('reclutador', 'coordinador_rys', 'visor') THEN
    RAISE EXCEPTION 'Coordinadores de RyS solo pueden crear usuarios con rol reclutador o visor';
  END IF;

  IF v_caller_role IN ('coordinador_capacitacion', 'jefe_capacitacion') AND p_rol NOT IN ('formador', 'supervisor_capacitacion', 'coordinador_capacitacion', 'visor') THEN
    RAISE EXCEPTION 'Coordinadores de Capacitación solo pueden crear roles de su área';
  END IF;

  v_clean_email := lower(trim(p_email));
  IF v_clean_email IS NULL OR v_clean_email = '' THEN
    RAISE EXCEPTION 'El correo es obligatorio';
  END IF;

  IF p_password IS NULL OR length(p_password) < 6 THEN
    RAISE EXCEPTION 'La contraseña debe tener al menos 6 caracteres';
  END IF;

  v_safe_rol := coalesce(nullif(trim(p_rol), ''), 'visor');
  v_display_name := coalesce(nullif(trim(p_nombre), ''), split_part(v_clean_email, '@', 1));
  v_alix := coalesce(nullif(trim(p_usuario_alix), ''), split_part(v_clean_email, '@', 1));
  v_doc := nullif(trim(coalesce(p_documento, '')), '');
  IF v_doc = '—' THEN v_doc := NULL; END IF;

  v_tipo := upper(nullif(trim(coalesce(p_tipo_usuario, '')), ''));
  IF v_tipo IS NULL THEN
    IF v_safe_rol IN ('formador', 'supervisor_capacitacion', 'coordinador_capacitacion', 'jefe_capacitacion') THEN
      v_tipo := 'CAPACITACION';
    ELSIF v_safe_rol IN ('reclutador', 'coordinador_rys', 'jefe_rys') THEN
      v_tipo := 'RECLUTAMIENTO';
    ELSE
      v_tipo := 'EXTERNO';
    END IF;
  END IF;

  v_seg := upper(nullif(trim(coalesce(p_segmento, '')), ''));
  v_camp := upper(nullif(trim(coalesce(p_campana, '')), ''));
  v_sede := upper(nullif(trim(coalesce(p_sede, '')), ''));
  v_cargo := upper(nullif(trim(coalesce(p_cargo_funcional, '')), ''));

  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_clean_email) THEN
    SELECT id INTO v_uid FROM auth.users WHERE lower(email) = v_clean_email LIMIT 1;

    UPDATE auth.users
    SET encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
        updated_at = NOW(),
        raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('rol', v_safe_rol),
        raw_user_meta_data = jsonb_build_object('nombre', v_display_name, 'rol', v_safe_rol)
    WHERE id = v_uid;
  ELSE
    v_uid := gen_random_uuid();

    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token
    ) VALUES (
      '00000000-0000-0000-0000-000000000000'::uuid,
      v_uid, 'authenticated', 'authenticated', v_clean_email,
      extensions.crypt(p_password, extensions.gen_salt('bf')), NOW(),
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'rol', v_safe_rol),
      jsonb_build_object('nombre', v_display_name, 'rol', v_safe_rol),
      NOW(), NOW(), '', '', '', ''
    );

    INSERT INTO auth.identities (
      id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), v_uid,
      jsonb_build_object('sub', v_uid::text, 'email', v_clean_email),
      'email', NOW(), NOW(), NOW()
    );
  END IF;

  INSERT INTO public.perfiles (
    id, nombre, rol, segmento, tipo_usuario, documento, empresa_externa, estado_acceso, creado_por, must_change_password
  ) VALUES (
    v_uid, v_display_name, v_safe_rol::public.app_role, v_seg, v_tipo, v_doc, nullif(trim(coalesce(p_empresa_externa, '')), ''), 'ACTIVO', auth.uid(), false
  )
  ON CONFLICT (id) DO UPDATE SET
    nombre               = EXCLUDED.nombre,
    rol                  = EXCLUDED.rol,
    segmento             = COALESCE(EXCLUDED.segmento, public.perfiles.segmento),
    tipo_usuario         = EXCLUDED.tipo_usuario,
    documento            = COALESCE(EXCLUDED.documento, public.perfiles.documento),
    empresa_externa      = COALESCE(EXCLUDED.empresa_externa, public.perfiles.empresa_externa),
    estado_acceso        = 'ACTIVO',
    must_change_password = false;

  -- Si es CAPACITACION y tenemos documento, sincronizar en la tabla única equipo_formacion
  IF v_tipo = 'CAPACITACION' AND v_doc IS NOT NULL THEN
    INSERT INTO public.equipo_formacion (
      documento, nombres_completos, datos_completos, sede, segmento, campana, subcampana,
      cargo_contractual, cargo_funcional, estado, usuario_alix, user_id, correo_acceso, rol_sistema,
      created_by, updated_by, updated_at
    ) VALUES (
      v_doc,
      UPPER(v_display_name),
      UPPER(v_display_name),
      COALESCE(v_sede, 'LIMA'),
      v_seg,
      v_camp,
      v_camp,
      COALESCE(v_cargo, 'FORMADOR'),
      COALESCE(v_cargo, 'FORMADOR'),
      'ACTIVO',
      v_alix,
      v_uid,
      v_clean_email,
      v_safe_rol,
      auth.uid(),
      auth.uid(),
      NOW()
    )
    ON CONFLICT (documento) DO UPDATE SET
      user_id         = v_uid,
      usuario_alix    = COALESCE(NULLIF(v_alix, ''), public.equipo_formacion.usuario_alix),
      correo_acceso   = v_clean_email,
      rol_sistema     = v_safe_rol,
      segmento        = COALESCE(v_seg, public.equipo_formacion.segmento),
      campana         = COALESCE(v_camp, public.equipo_formacion.campana),
      subcampana      = COALESCE(v_camp, public.equipo_formacion.subcampana),
      sede            = COALESCE(v_sede, public.equipo_formacion.sede),
      cargo_funcional = COALESCE(v_cargo, public.equipo_formacion.cargo_funcional),
      updated_by      = auth.uid(),
      updated_at      = NOW();
  ELSIF v_tipo = 'RECLUTAMIENTO' AND v_doc IS NOT NULL THEN
    UPDATE public.equipo_reclutamiento
    SET
      user_id       = v_uid,
      alix          = COALESCE(NULLIF(v_alix, ''), alix),
      correo_acceso = v_clean_email,
      updated_by    = auth.uid(),
      updated_at    = NOW()
    WHERE documento = v_doc;
  END IF;

  RETURN jsonb_build_object(
    'id', v_uid,
    'email', v_clean_email,
    'nombre', v_display_name,
    'rol', v_safe_rol,
    'tipo_usuario', v_tipo,
    'documento', v_doc
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_create_user(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 10. Triggers automáticos de Trazabilidad en audit_logs y Suspensión automática por Cese
CREATE OR REPLACE FUNCTION public.fn_audit_usuarios_y_equipos()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor_uid    UUID;
  v_actor_email  TEXT;
  v_actor_rol    TEXT;
  v_old_json     JSONB;
  v_new_json     JSONB;
  v_changed      TEXT[] := ARRAY[]::TEXT[];
  v_key          TEXT;
  v_rec_id       TEXT;
  v_modulo       TEXT;
BEGIN
  v_actor_uid := auth.uid();
  IF v_actor_uid IS NOT NULL THEN
    SELECT email INTO v_actor_email FROM auth.users WHERE id = v_actor_uid;
    SELECT rol::text INTO v_actor_rol FROM public.perfiles WHERE id = v_actor_uid;
  END IF;

  v_modulo := CASE TG_TABLE_NAME
    WHEN 'perfiles' THEN 'USUARIOS'
    WHEN 'equipo_formacion' THEN 'CAPACITACION'
    WHEN 'equipo_reclutamiento' THEN 'RECLUTAMIENTO'
    ELSE 'SISTEMA'
  END;

  IF TG_OP = 'INSERT' THEN
    v_new_json := to_jsonb(NEW);
    v_rec_id := COALESCE(v_new_json->>'documento', v_new_json->>'id', '');
  ELSIF TG_OP = 'UPDATE' THEN
    v_old_json := to_jsonb(OLD);
    v_new_json := to_jsonb(NEW);
    v_rec_id := COALESCE(v_new_json->>'documento', v_new_json->>'id', '');
    FOR v_key IN SELECT jsonb_object_keys(v_new_json)
    LOOP
      IF v_key IN ('updated_at', 'updated_by') THEN CONTINUE; END IF;
      IF (v_old_json->v_key) IS DISTINCT FROM (v_new_json->v_key) THEN
        v_changed := array_append(v_changed, v_key);
      END IF;
    END LOOP;
    IF array_length(v_changed, 1) IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    v_old_json := to_jsonb(OLD);
    v_rec_id := COALESCE(v_old_json->>'documento', v_old_json->>'id', '');
  END IF;

  INSERT INTO public.audit_logs (
    tabla_afectada, operacion, id_registro, valores_anteriores, valores_nuevos,
    usuario_email, actor_user_id, actor_rol, modulo, campos_modificados, fecha
  ) VALUES (
    TG_TABLE_NAME, TG_OP, v_rec_id, v_old_json, v_new_json,
    COALESCE(v_actor_email, 'system'), v_actor_uid, v_actor_rol, v_modulo,
    NULLIF(v_changed, ARRAY[]::TEXT[]), NOW()
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_perfiles ON public.perfiles;
CREATE TRIGGER trg_audit_perfiles
  AFTER INSERT OR UPDATE OR DELETE ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_usuarios_y_equipos();

DROP TRIGGER IF EXISTS trg_audit_equipo_formacion ON public.equipo_formacion;
CREATE TRIGGER trg_audit_equipo_formacion
  AFTER INSERT OR UPDATE OR DELETE ON public.equipo_formacion
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_usuarios_y_equipos();

DROP TRIGGER IF EXISTS trg_audit_equipo_reclutamiento ON public.equipo_reclutamiento;
CREATE TRIGGER trg_audit_equipo_reclutamiento
  AFTER INSERT OR UPDATE OR DELETE ON public.equipo_reclutamiento
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_usuarios_y_equipos();

-- Suspender acceso automáticamente en perfiles cuando un colaborador pasa a CESE/CESADO/INACTIVO
CREATE OR REPLACE FUNCTION public.fn_sync_estado_acceso_cese()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_estado_up TEXT;
BEGIN
  IF NEW.user_id IS NULL THEN RETURN NEW; END IF;
  v_estado_up := UPPER(TRIM(COALESCE(NEW.estado, 'ACTIVO')));
  IF v_estado_up IN ('CESE', 'CESADO', 'INACTIVO', 'BAJA') THEN
    UPDATE public.perfiles SET estado_acceso = 'SUSPENDIDO' WHERE id = NEW.user_id AND estado_acceso IS DISTINCT FROM 'SUSPENDIDO';
  ELSIF v_estado_up = 'ACTIVO' THEN
    UPDATE public.perfiles SET estado_acceso = 'ACTIVO' WHERE id = NEW.user_id AND estado_acceso IS DISTINCT FROM 'ACTIVO';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_acceso_formacion ON public.equipo_formacion;
CREATE TRIGGER trg_sync_acceso_formacion
  AFTER INSERT OR UPDATE OF estado, user_id ON public.equipo_formacion
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_estado_acceso_cese();

DROP TRIGGER IF EXISTS trg_sync_acceso_reclutamiento ON public.equipo_reclutamiento;
CREATE TRIGGER trg_sync_acceso_reclutamiento
  AFTER INSERT OR UPDATE OF estado, user_id ON public.equipo_reclutamiento
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_estado_acceso_cese();
