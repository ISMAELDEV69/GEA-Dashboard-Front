-- ============================================================================
-- VISTA OFICIAL DE RENDIMIENTO DE CAPACITACIÓN POR COHORTE
-- Nombre: v_resumen_capacitacion_cohortes
-- Propósito: Pre-calcular métricas de dotación, conversión, deserción e I-OP
--           directamente en PostgreSQL para acelerar el Dashboard de >5s a <100ms.
-- ============================================================================

-- 1. Función inmutable para normalizar segmentos oficiales
CREATE OR REPLACE FUNCTION normalize_segmento_oficial(raw_seg text, campana text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
SELECT CASE 
  -- 1. CLARO CHILE
  WHEN UPPER(COALESCE(campana, '')) LIKE '%TUVES%' 
    OR UPPER(COALESCE(campana, '')) LIKE '%CHILE%' 
    OR UPPER(COALESCE(raw_seg, '')) = 'CLARO CHILE'
    OR UPPER(COALESCE(raw_seg, '')) LIKE '%CHILE%' THEN 'CLARO CHILE'

  -- 2. LIPIGAS
  WHEN UPPER(COALESCE(campana, '')) LIKE '%LIPIGAS%' 
    OR UPPER(COALESCE(campana, '')) LIKE '%LIMAGAS%' 
    OR UPPER(COALESCE(raw_seg, '')) = 'LIPIGAS'
    OR UPPER(COALESCE(raw_seg, '')) LIKE '%LIPIGAS%' THEN 'LIPIGAS'

  -- 3. EXCEPCIÓN: Claro Postpago pertenece a CLARO PERU
  WHEN UPPER(COALESCE(campana, '')) LIKE '%CLARO POSTPAGO%' THEN 'CLARO PERU'

  -- 4. EXCEPCIÓN: Retenciones Fija pertenece a CLARO PERU
  WHEN UPPER(COALESCE(campana, '')) LIKE '%RETENCIONES FIJA%' 
    OR UPPER(COALESCE(campana, '')) LIKE '%RETENCION FIJA%' 
    OR UPPER(COALESCE(campana, '')) LIKE '%FIJA INBOUND%' THEN 'CLARO PERU'

  -- 5. Subtipos de RETENCIONES
  WHEN UPPER(COALESCE(raw_seg, '')) = 'CLARO PERU RETENCIONES'
    OR UPPER(COALESCE(raw_seg, '')) LIKE '%RETENCION%'
    OR UPPER(COALESCE(campana, '')) LIKE '%RETENCION%'
    OR UPPER(COALESCE(campana, '')) LIKE '%CONTACTADOS%'
    OR UPPER(COALESCE(campana, '')) LIKE '%CONTENCI%'
    OR UPPER(COALESCE(campana, '')) LIKE '%DESCUENTO%'
    OR UPPER(COALESCE(campana, '')) LIKE '%BABYSTING%'
    OR UPPER(COALESCE(campana, '')) LIKE '%CONSULTA PREVIA%'
    OR UPPER(COALESCE(campana, '')) LIKE '%MI CLARO%'
    OR UPPER(COALESCE(campana, '')) LIKE '%ENCUESTAS IZO%'
    OR UPPER(COALESCE(campana, '')) LIKE '%CANAL DIGITAL%'
    OR UPPER(COALESCE(campana, '')) LIKE '%WSP INBOUND%' THEN 'CLARO PERU RETENCIONES'

  -- 6. Subtipos de OUT
  WHEN UPPER(COALESCE(raw_seg, '')) = 'CLARO PERU OUT'
    OR UPPER(COALESCE(raw_seg, '')) LIKE '%OUT%'
    OR UPPER(COALESCE(campana, '')) LIKE '%OUT%'
    OR UPPER(COALESCE(campana, '')) LIKE '%PREVENTIVA%'
    OR UPPER(COALESCE(campana, '')) LIKE '%PORTA OUT%'
    OR UPPER(COALESCE(campana, '')) LIKE '%RENO%'
    OR UPPER(COALESCE(campana, '')) LIKE '%VENTAS%'
    OR UPPER(COALESCE(campana, '')) LIKE '%CROSS%'
    OR UPPER(COALESCE(campana, '')) LIKE '%MIGRACIONES%'
    OR UPPER(COALESCE(campana, '')) LIKE '%UPGRADE%'
    OR UPPER(COALESCE(campana, '')) LIKE '%VENTA%' THEN 'CLARO PERU OUT'

  -- 7. CLARO PERU
  ELSE 'CLARO PERU'
END;
$$;

-- 2. Función inmutable para parsear fechas de asistencia en formato DD/MM/YYYY o YYYY-MM-DD
CREATE OR REPLACE FUNCTION parse_fecha_asistencia(raw_date text)
RETURNS date LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  clean_str text := TRIM(raw_date);
  parts text[];
BEGIN
  IF clean_str IS NULL OR clean_str = '' OR clean_str = '-' THEN
    RETURN NULL;
  END IF;

  IF clean_str ~ '^\d{4}-\d{2}-\d{2}' THEN
    RETURN SUBSTRING(clean_str FROM 1 FOR 10)::date;
  END IF;

  parts := REGEXP_SPLIT_TO_ARRAY(clean_str, '[\/\-]');
  IF ARRAY_LENGTH(parts, 1) = 3 AND LENGTH(parts[3]) = 4 THEN
    RETURN TO_DATE(LPAD(parts[1], 2, '0') || '/' || LPAD(parts[2], 2, '0') || '/' || parts[3], 'DD/MM/YYYY');
  END IF;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

-- 3. Índices de soporte de alto rendimiento (si no existen)
CREATE INDEX IF NOT EXISTS idx_asistencias_grupo_campana_sigla 
  ON public.consolidado_asistencias (codigo_grupo, campana, sigla);

CREATE INDEX IF NOT EXISTS idx_nominas_grupo_campana_activo 
  ON public.nominas (grupo_codigo, campana, activo);

CREATE INDEX IF NOT EXISTS idx_descuentos_dni_campana
  ON public.descuentos (dni_ce, campana);

-- 4. Vista Principal: v_resumen_capacitacion_cohortes
-- Deserción (todas las campañas): último corte sigla B, sin Baja Día 1,
-- sin Sobredotación, sin Descuento, sin I-OP posterior. Quien se recuperó a A/I-OP no cuenta.
-- CT vs OJT: OJT solo si hubo asistencia real en ventana OJT (A/FJ/OJT).
-- B arrastrada a fechas de OJT sin pisar piso cuenta como deserción de aula.
DROP VIEW IF EXISTS public.v_resumen_capacitacion_cohortes CASCADE;
CREATE OR REPLACE VIEW public.v_resumen_capacitacion_cohortes AS
WITH cohortes_base AS MATERIALIZED (
  SELECT 
    c.codigo AS grupo_codigo,
    c.campana,
    normalize_segmento_oficial(c.segmento, c.campana) AS segmento,
    COALESCE(c.periodo_ingreso_op, TO_CHAR(c.fecha_ingreso_op, 'YYYYMM'))::character varying(100) AS periodo,
    COALESCE(c.periodo_ingreso_op, TO_CHAR(c.fecha_ingreso_op, 'YYYYMM')) AS periodo_ingreso_op,
    c.periodo AS periodo_capacitacion,
    COALESCE(c.semana_label, CASE WHEN c.semana_trabajo IS NOT NULL THEN 'SEM ' || c.semana_trabajo ELSE '' END) AS semana,
    COALESCE(c.modalidad, 'PRESENCIAL') AS modalidad,
    c.sede,
    c.estado,
    c.area_traslado,
    c.fecha_registro,
    c.fecha_inicio_ojt,
    c.fecha_ingreso_op,
    REGEXP_REPLACE(UPPER(COALESCE(c.codigo::text, '')), '[^A-Z0-9]', '', 'g') AS grupo_clean,
    RIGHT(REGEXP_REPLACE(COALESCE(c.codigo::text, ''), '[^0-9]', '', 'g'), 3) AS grupo_tail3,
    -- Meta RQ FTEs: Solo se consideran las áreas RECLUTAMIENTO y RECUPERADO
    CASE 
      WHEN UPPER(TRIM(COALESCE(c.area_traslado, ''))) IN ('RECLUTAMIENTO', 'RECUPERADO')
        OR UPPER(TRIM(COALESCE(c.area_traslado, ''))) LIKE '%RECUPER%'
        OR UPPER(TRIM(COALESCE(c.area_traslado, ''))) LIKE '%RECLUTA%'
      THEN COALESCE(c.rq_ftes_solicitado::numeric, c.rq_solicitado::numeric, 0)
      ELSE 0
    END AS rq_solicitado,
    COALESCE(c.rq_ftes_solicitado::numeric, c.rq_solicitado::numeric, 0) AS rq_ftes_original,
    COALESCE(c.meta_dia_0::numeric, 0) AS meta_dia_0,
    COALESCE(c.meta_dia_1::numeric, 0) AS meta_dia_1,
    COALESCE(ef.datos_completos, c.formador_documento, 'SIN ASIGNAR') AS formador
  FROM public.capacidad_rys c
  LEFT JOIN public.equipo_formacion ef ON ef.documento = c.formador_documento
  WHERE c.periodo_ingreso_op >= '202608'
    AND UPPER(COALESCE(c.estado, '')) NOT LIKE '%CANCEL%'
    AND UPPER(COALESCE(c.estado, '')) NOT LIKE '%ANULAD%'
    AND UPPER(COALESCE(c.estado, '')) NOT LIKE '%INACT%'
),
nominas_agg AS (
  SELECT 
    n.grupo_codigo,
    n.campana,
    COUNT(DISTINCT n.documento) AS total_nomina,
    COUNT(DISTINCT CASE WHEN UPPER(COALESCE(n.dia_0, '')) = 'ASISTIO' THEN n.documento END) AS nom_asistio_dia0,
    COUNT(DISTINCT CASE WHEN UPPER(COALESCE(n.dia_1, '')) = 'ASISTIO' THEN n.documento END) AS nom_asistio_dia1
  FROM public.nominas n
  JOIN cohortes_base cb
    ON cb.grupo_codigo::text = n.grupo_codigo::text
   AND cb.campana::text = n.campana::text
  WHERE n.activo = true
  GROUP BY n.grupo_codigo, n.campana
),
consolidado_filtrado AS MATERIALIZED (
  SELECT
    ca.id,
    ca.codigo_grupo,
    ca.campana,
    ca.documento,
    UPPER(TRIM(COALESCE(ca.documento::text, ''))) AS doc_u,
    UPPER(TRIM(COALESCE(ca.campana::text, ''))) AS camp_u,
    UPPER(TRIM(COALESCE(ca.sigla::text, ''))) AS sigla_u,
    UPPER(TRIM(COALESCE(ca.motivo_baja::text, ''))) AS motivo_u,
    UPPER(TRIM(COALESCE(ca.estado::text, ''))) AS estado_u,
    UPPER(COALESCE(ca.condicion_laboral::text, '')) AS cond_u,
    parse_fecha_asistencia(ca.fecha_registro_asistencia::text) AS fecha_d,
    cb.fecha_registro,
    cb.fecha_inicio_ojt,
    cb.fecha_ingreso_op,
    cb.grupo_clean,
    cb.grupo_tail3
  FROM public.consolidado_asistencias ca
  JOIN cohortes_base cb
    ON cb.grupo_codigo::text = ca.codigo_grupo::text
   AND cb.campana::text = ca.campana::text
),
ultimo_corte AS (
  SELECT DISTINCT ON (cf.codigo_grupo, cf.campana, cf.documento)
    cf.codigo_grupo,
    cf.campana,
    cf.documento,
    cf.sigla_u AS sigla,
    cf.motivo_u AS motivo,
    cf.estado_u AS estado,
    cf.fecha_d AS fecha_corte
  FROM consolidado_filtrado cf
  ORDER BY cf.codigo_grupo, cf.campana, cf.documento,
           cf.fecha_d DESC NULLS LAST,
           cf.id DESC
),
flags_asistencia AS (
  SELECT
    cf.codigo_grupo,
    cf.campana,
    cf.documento,
    MAX(cf.doc_u) AS doc_u,
    MAX(cf.camp_u) AS camp_u,
    MAX(cf.fecha_registro) AS fecha_registro,
    MAX(cf.fecha_ingreso_op) AS fecha_ingreso_op,
    MAX(cf.grupo_clean) AS grupo_clean,
    MAX(cf.grupo_tail3) AS grupo_tail3,
    -- Solo asistencia real en aula/operación (nunca FJ/B solos ni Día 1 de Reclutamiento)
    BOOL_OR(cf.sigla_u = ANY (ARRAY['A', 'I-OP', 'CAPACITACION', 'OJT'])) AS has_asistencia_valida,
    BOOL_OR(
      cf.sigla_u = 'I-OP'
      OR cf.estado_u IN ('INGRESO A OPERACION', 'I-OP')
    ) AS has_iop,
    BOOL_OR(
      cf.sigla_u IN ('A', 'FJ', 'OJT', 'CAPACITACION')
      AND cf.fecha_inicio_ojt IS NOT NULL
      AND cf.fecha_d >= cf.fecha_inicio_ojt
    ) AS attended_ojt,
    BOOL_OR(
      cf.motivo_u LIKE '%BAJA DIA 1%'
      OR cf.motivo_u LIKE '%BAJA D1%'
      OR cf.motivo_u LIKE '%NO SHOW%'
      OR cf.motivo_u LIKE '%NO_SHOW%'
      OR cf.motivo_u LIKE '%NO-SHOW%'
      OR cf.motivo_u LIKE '%PERIODO GRACIA%'
      OR cf.motivo_u LIKE '%ABANDONO DIA 1%'
      OR cf.motivo_u LIKE '%DESISTIMIENTO DIA 1%'
      OR cf.motivo_u LIKE '%NO SE PRESENTO%'
      OR cf.motivo_u LIKE '%NO ASISTIO DIA 1%'
      OR cf.estado_u LIKE '%BAJA DIA 1%'
      OR cf.estado_u LIKE '%BAJA D1%'
    ) AS had_baja_dia1_anytime,
    BOOL_OR(
      cf.motivo_u LIKE '%SOBREDOT%'
      OR cf.estado_u LIKE '%SOBREDOT%'
    ) AS is_sobredotacion,
    BOOL_OR(
      cf.motivo_u LIKE '%DESCUENTO%'
      OR cf.estado_u LIKE '%DESCUENTO%'
      OR cf.sigla_u = 'DESC'
    ) AS is_descuento
  FROM consolidado_filtrado cf
  GROUP BY cf.codigo_grupo, cf.campana, cf.documento
),
descuentos_norm AS MATERIALIZED (
  SELECT
    UPPER(TRIM(COALESCE(d.dni_ce::text, ''))) AS dni_u,
    UPPER(TRIM(COALESCE(d.campana::text, ''))) AS camp_u,
    REGEXP_REPLACE(UPPER(COALESCE(d.grupo_cap::text, '')), '[^A-Z0-9]', '', 'g') AS grupo_clean,
    RIGHT(REGEXP_REPLACE(COALESCE(d.grupo_cap::text, ''), '[^0-9]', '', 'g'), 3) AS tail3,
    COALESCE(d.fecha_registro::date, d.fecha_baja::date) AS fecha_d
  FROM public.descuentos d
  WHERE UPPER(TRIM(COALESCE(d.dni_ce::text, ''))) <> ''
    AND UPPER(TRIM(COALESCE(d.campana::text, ''))) <> ''
    AND UPPER(TRIM(COALESCE(d.procede::text, ''))) NOT IN ('NO PROCEDE', 'NO')
    AND UPPER(TRIM(COALESCE(d.autoriza_rys::text, ''))) <> 'NO'
    AND (
      UPPER(TRIM(COALESCE(d.procede::text, ''))) IN ('PROCEDE', 'APROBADO')
      OR (
        UPPER(TRIM(COALESCE(d.autoriza_rys::text, ''))) = 'SI'
        AND UPPER(TRIM(COALESCE(d.autoriza_cap::text, ''))) IN ('SI', '')
      )
      OR (
        COALESCE(d.fecha_registro, d.fecha_baja::timestamptz) IS NOT NULL
        AND COALESCE(d.fecha_registro, d.fecha_baja::timestamptz) < (NOW() - INTERVAL '72 hours')
      )
    )
),
postulantes_desc AS (
  SELECT
    f.codigo_grupo,
    f.campana,
    f.documento,
    f.has_asistencia_valida,
    f.has_iop,
    f.attended_ojt,
    f.is_sobredotacion,
    f.had_baja_dia1_anytime,
    f.is_descuento AS is_descuento_asistencia,
    (
      NOT COALESCE(f.has_iop, false)
      AND NOT COALESCE(f.is_descuento, false)
      AND EXISTS (
        SELECT 1
        FROM descuentos_norm dn
        WHERE dn.dni_u = f.doc_u
          AND dn.camp_u = f.camp_u
          AND (
            dn.grupo_clean = f.grupo_clean
            OR (
              dn.tail3 <> ''
              AND dn.tail3 = f.grupo_tail3
              AND dn.fecha_d BETWEEN (COALESCE(f.fecha_registro, DATE '2026-01-01') - 7)
                                 AND (COALESCE(f.fecha_ingreso_op, f.fecha_registro + 45, CURRENT_DATE) + 15)
            )
          )
      )
    ) AS has_descuento_tabla
  FROM flags_asistencia f
),
postulantes_asistencias AS (
  SELECT
    f.codigo_grupo,
    f.campana,
    f.documento,
    f.has_asistencia_valida,
    f.has_iop,
    f.attended_ojt,
    f.is_sobredotacion,
    (
      NOT COALESCE(f.has_iop, false)
      AND (
        COALESCE(f.is_descuento_asistencia, false)
        OR COALESCE(u.motivo, '') LIKE '%DESCUENTO%'
        OR COALESCE(u.estado, '') LIKE '%DESCUENTO%'
        OR UPPER(COALESCE(u.sigla, '')) = 'DESC'
        OR COALESCE(f.has_descuento_tabla, false)
      )
    ) AS is_descuento,
    u.fecha_corte,
    -- Baja Día 1: solo quienes NUNCA asistieron (ni 'A' ni 'I-OP'), igual que Control de Asistencia
    (
      NOT COALESCE(f.has_asistencia_valida, false)
      AND NOT COALESCE(f.has_iop, false)
      AND (
        f.had_baja_dia1_anytime
        OR COALESCE(u.motivo, '') LIKE '%BAJA DIA 1%'
        OR COALESCE(u.motivo, '') LIKE '%BAJA D1%'
        OR COALESCE(u.estado, '') LIKE '%BAJA DIA 1%'
        OR COALESCE(u.estado, '') LIKE '%BAJA D1%'
        OR COALESCE(u.sigla, '') = 'B'
        OR COALESCE(u.estado, '') = 'CESADO'
      )
    ) AS is_baja_dia1,
    -- Quien sí asistió en aula ('A') y luego causó baja ('B') es Desertor de Formación (salvo Sobredotación o Descuento)
    (
      COALESCE(u.sigla, '') = 'B'
      AND COALESCE(f.has_asistencia_valida, false)
      AND NOT COALESCE(f.has_iop, false)
      AND NOT COALESCE(f.is_sobredotacion, false)
      AND NOT COALESCE(f.is_descuento_asistencia, false)
      AND NOT COALESCE(f.has_descuento_tabla, false)
      AND COALESCE(u.motivo, '') NOT LIKE '%SOBREDOT%'
      AND COALESCE(u.motivo, '') NOT LIKE '%DESCUENTO%'
      AND COALESCE(u.estado, '') NOT LIKE '%DESCUENTO%'
    ) AS is_desertor_formacion
  FROM postulantes_desc f
  LEFT JOIN ultimo_corte u
    ON u.codigo_grupo = f.codigo_grupo
   AND u.campana = f.campana
   AND u.documento = f.documento
),
asistencias_agg AS (
  SELECT
    pa.codigo_grupo,
    pa.campana,
    COUNT(DISTINCT CASE
      WHEN (pa.has_asistencia_valida OR pa.has_iop)
        AND NOT pa.is_baja_dia1
        AND NOT COALESCE(pa.is_sobredotacion, false)
        AND NOT COALESCE(pa.is_descuento, false)
      THEN pa.documento
    END) AS asis_dia1,
    COUNT(DISTINCT CASE
      WHEN pa.is_desertor_formacion
        AND pa.has_asistencia_valida
        AND NOT COALESCE(pa.attended_ojt, false)
      THEN pa.documento
    END) AS desertores_ct,
    COUNT(DISTINCT CASE
      WHEN pa.is_desertor_formacion
        AND pa.has_asistencia_valida
        AND COALESCE(pa.attended_ojt, false)
      THEN pa.documento
    END) AS desertores_ojt,
    COUNT(DISTINCT CASE
      WHEN NOT pa.has_iop
        AND NOT pa.is_desertor_formacion
        AND NOT COALESCE(pa.is_baja_dia1, false)
        AND NOT COALESCE(pa.is_sobredotacion, false)
        AND NOT COALESCE(pa.is_descuento, false)
        AND pa.attended_ojt
      THEN pa.documento
    END) AS activos_ojt
  FROM postulantes_asistencias pa
  GROUP BY pa.codigo_grupo, pa.campana
),
iop_personas AS (
  SELECT 
    cf.codigo_grupo,
    cf.campana,
    cf.documento,
    MAX(CASE WHEN cf.cond_u LIKE '%PART%' THEN 0.5 ELSE 1.0 END) AS fte
  FROM consolidado_filtrado cf
  WHERE cf.sigla_u = 'I-OP' OR cf.estado_u IN ('INGRESO A OPERACION', 'I-OP')
  GROUP BY cf.codigo_grupo, cf.campana, cf.documento
),
iop_agg AS (
  SELECT 
    codigo_grupo,
    campana,
    COUNT(DISTINCT documento) AS ingresos_iop,
    SUM(fte) AS ingresos_iop_ftes
  FROM iop_personas
  GROUP BY codigo_grupo, campana
)
SELECT 
  cb.grupo_codigo,
  cb.campana,
  cb.segmento,
  cb.periodo,
  cb.periodo_ingreso_op,
  cb.periodo_capacitacion,
  cb.semana,
  cb.modalidad,
  cb.sede,
  cb.estado,
  cb.area_traslado,
  cb.formador,
  cb.fecha_registro,
  cb.fecha_inicio_ojt,
  cb.fecha_ingreso_op,
  cb.rq_solicitado,
  cb.rq_ftes_original,
  cb.meta_dia_0,
  cb.meta_dia_1,
  COALESCE(na.total_nomina, 0) AS total_nomina,
  COALESCE(na.nom_asistio_dia0, 0) AS asistio_dia0,
  -- Día 1 Oficial de Capacitación: Asistencia efectiva registrada por Capacitación (excluye caídas de reclutamiento / Baja Día 1)
  COALESCE(aa.asis_dia1, 0) AS asistio_dia1,
  COALESCE(aa.activos_ojt, 0) AS activos_ojt,
  COALESCE(aa.desertores_ct, 0) AS desertores_ct,
  COALESCE(aa.desertores_ojt, 0) AS desertores_ojt,
  COALESCE(ia.ingresos_iop, 0) AS ingresos_iop,
  COALESCE(ia.ingresos_iop_ftes, 0) AS ingresos_iop_ftes,
  CASE 
    WHEN cb.rq_solicitado > 0 THEN 
      ROUND((COALESCE(ia.ingresos_iop_ftes, 0) / cb.rq_solicitado) * 100, 2)
    ELSE 0 
  END AS pct_cumplimiento
FROM cohortes_base cb
LEFT JOIN nominas_agg na ON na.grupo_codigo = cb.grupo_codigo AND na.campana = cb.campana
LEFT JOIN asistencias_agg aa ON aa.codigo_grupo = cb.grupo_codigo AND aa.campana = cb.campana
LEFT JOIN iop_agg ia ON ia.codigo_grupo = cb.grupo_codigo AND ia.campana = cb.campana;

-- 5. Permisos de lectura en Supabase
GRANT SELECT ON public.v_resumen_capacitacion_cohortes TO authenticated, anon, service_role;

