-- ============================================================================
-- Migración: Unificación Canónica de Proveedores y Prevención de Duplicados
-- Fecha: 2026-12-06
-- ============================================================================

ALTER TABLE public.proveedores
  ADD COLUMN IF NOT EXISTS nombre_normalizado TEXT;

CREATE INDEX IF NOT EXISTS idx_proveedores_nombre_normalizado
  ON public.proveedores (nombre_normalizado);

DO $$
DECLARE
  rec RECORD;
  v_mappings JSONB := '[
    {
      "keep_id": "9ebff85b-7518-45ea-8dfa-2996d61ed1bf",
      "canonical_name": "Gabriel Andrés Ramírez Cubillos (Acuática)",
      "merge_ids": [
        "c67c5b60-bbea-40b2-92ec-aed3aa17e7d5",
        "aa0d820c-0dc4-4a75-9e19-39fd1813474b",
        "791d4c68-3693-4874-beeb-81b356ea37c7",
        "2f47506d-4a31-48b4-b032-b4be52a619bf"
      ],
      "old_names": [
        "ACUATICA PESCADOS Y MARISCOS - GABRIEL ANDRES RAMIREZ CUBILLOS",
        "Gabriel Andres Ramirez Cubillos",
        "GABRIEL ANDRES RAMIREZ CUBILLOS (ACUATICA)",
        "Gabriel Andrés Ramírez Cubillos (Acuática)",
        "Gabriel Andrés Ramírez Cubillos (Peces Acuática)"
      ]
    },
    {
      "keep_id": "46ff7444-f994-4925-8a9a-97ad567f1a0e",
      "canonical_name": "Alexis Valencia Castro (Cárnicos Valencia)",
      "merge_ids": [
        "b0e46c63-afa8-45ad-8b76-b592dc640894",
        "c4692db8-c513-4a5e-af35-a3e3e4ee0a43",
        "063f9ba0-50b0-431f-969b-b7a8e2912e25"
      ],
      "old_names": [
        "Alexis Valencia Castro (Cárnicos Valencia)",
        "CARNICOS VALENCIA (VALENCIA CASTRO ALEXIS)",
        "VALENCIA CASTRO ALEXIS",
        "Valencia Castro Alexis (Cárnicos Valencia)",
        "VALENCIA CASTRO ALEXIS (Cárnicos Valencia)"
      ]
    },
    {
      "keep_id": "6d8eb6cb-e7de-48d8-9c16-dad17fd2946b",
      "canonical_name": "Granero Piamonte (Ángela María Arroyave Ceballos)",
      "merge_ids": [
        "a6c28f9e-8e37-44aa-a4ae-f6efcd9d676c",
        "fa5befd7-9295-45a2-bd54-24f97132eef9",
        "ca39b6cc-cba5-4358-93e2-a22b31cf4591",
        "0a7f18ff-be92-4440-9e14-1c9739832a5b"
      ],
      "old_names": [
        "ANGELA MARIA ARROYAVE CEBALLOS (GRANERO PIAMONTE)",
        "GRANERO PIAMONTE (ANGELA MARIA ARROYAVE CEBALLOS)",
        "Granero Piamonte (Ángela María Arroyave Ceballos)",
        "Granero Piamonte (Angela Maria Arroyave)",
        "Granero Piamonte (Ángela María Arroyave)"
      ]
    },
    {
      "keep_id": "6d4049c9-100f-4d7f-8463-5113b90ea9e7",
      "canonical_name": "Armar Alimentos S.A.S.",
      "merge_ids": [],
      "old_names": ["Armar Alimentos S.A.S.", "ARMAR ALIMENTOS S.A.S."]
    },
    {
      "keep_id": "bb5645b1-f5c0-45ae-8c76-b09fbdfcddb4",
      "canonical_name": "Colombiana de Comercio S.A. (Alkosto)",
      "merge_ids": [],
      "old_names": ["COLOMBIANA DE COMERCIO S.A. (ALKOSTO)", "Colombiana de Comercio S.A. (Alkosto)"]
    },
    {
      "keep_id": "d10aa4df-a9d6-4086-be3e-7ceb8ee30f53",
      "canonical_name": "Comercializadora Global Liquors S.A.S.",
      "merge_ids": ["ae35abf3-1543-4951-92ff-2d8c1c633c85"],
      "old_names": [
        "Comercializadora Global Liquors S.A.S.",
        "Comercializadora Global Liquors SAS",
        "COMERCIALIZADORA GLOBAL LIQUORS SAS"
      ]
    },
    {
      "keep_id": "ebbf773a-9e81-4875-92db-3600ee5be305",
      "canonical_name": "Distribuidora de Carnes ET Los Monos S.A.S.",
      "merge_ids": ["8866db47-6c94-494f-a097-f10d9c693454"],
      "old_names": [
        "Distribuidora de Carnes Et Los Monos SAS",
        "DISTRIBUIDORA DE CARNES ET LOS MONOS SAS",
        "Distribuidora de Carnes Los Monos S.A.S."
      ]
    },
    {
      "keep_id": "bd4444d3-0475-4ba9-9859-64a3aa84e372",
      "canonical_name": "Distribuidora M y C S.A.S.",
      "merge_ids": ["13bab061-5075-4f71-bd13-0190f185d85e"],
      "old_names": [
        "Distribuidora M Y C S.A.S.",
        "DISTRIBUIDORA M Y C S.A.S.",
        "Distribuidora M y C S.A.S. (Districarnes MYC)"
      ]
    },
    {
      "keep_id": "b5817714-9c6b-4077-8d5a-46bdbe47397e",
      "canonical_name": "El Gran Surtidor PS S.A.S.",
      "merge_ids": [],
      "old_names": ["El Gran Surtidor PS S.A.S.", "EL GRAN SURTIDOR PS S.A.S."]
    },
    {
      "keep_id": "5ce6bbd5-a958-463a-b4e7-4bb2d28bb831",
      "canonical_name": "Gerson Alexander Valencia Ángel (Frío Sabor)",
      "merge_ids": [
        "7061470e-9196-4b5d-bd61-f34c0acbe5b4",
        "4bce29cd-b3a8-4b34-ad7d-6542bc763df4",
        "5a00fae5-6dd0-4956-94fd-8243f0ccc938"
      ],
      "old_names": [
        "Frío Sabor (Gerson Alexander Valencia Angel)",
        "Gerson Alexander Valencia Angel",
        "GERSON ALEXANDER VALENCIA ANGEL",
        "GERSON ALEXANDER VALENCIA ANGEL (FRIO SABOR)",
        "Gerson Alexander Valencia Angel (Frío Sabor)"
      ]
    },
    {
      "keep_id": "bb2da3fe-8b71-4ce9-a84a-3d9774fd43e9",
      "canonical_name": "Henry Antonio Castaño Toro (Surtifruit)",
      "merge_ids": [
        "39633254-8d64-4d4d-ac51-da359a39d43a",
        "7208333a-143c-4f77-9ed6-41ef0583df31"
      ],
      "old_names": [
        "Henry Antonio Castaño Toro",
        "Henry Antonio Castaño Toro (Su Despensa / Surtifruit)",
        "Henry Antonio Castaño Toro (Surtifruit)"
      ]
    },
    {
      "keep_id": "5aa74e37-a26d-4f28-934c-b3cf96ef5070",
      "canonical_name": "Industria Hielo El Nevado S.A.S.",
      "merge_ids": ["1b042c59-3edc-474c-8283-72302b4670a2"],
      "old_names": [
        "Industria Hielo El Nevado S.A.S.",
        "Industria Hielo El Nevado SAS",
        "INDUSTRIA HIELO EL NEVADO SAS"
      ]
    },
    {
      "keep_id": "3402285b-ed48-442c-b97d-fba5b2591b56",
      "canonical_name": "Industria Nacional de Gaseosas S.A.S. (Coca-Cola FEMSA)",
      "merge_ids": [
        "670b9a0f-b958-442e-bb50-3378658ee3d7",
        "75755a52-6ef4-4213-93d9-470b0d9e5567"
      ],
      "old_names": [
        "Industria Nacional de Gaseosas S.A.S.",
        "INDUSTRIA NACIONAL DE GASEOSAS S.A.S.",
        "Industria Nacional de Gaseosas S.A.S. (Coca-Cola FEMSA)",
        "INDUSTRIA NACIONAL DE GASEOSAS S.A.S. (Coca-Cola FEMSA)",
        "Industria Nacional de Gaseosas S.A.S. (Coca-Cola)"
      ]
    },
    {
      "keep_id": "c04b77a9-9f6a-43d2-9f2e-58ffdbfd4dc8",
      "canonical_name": "Jesús Alfonso Tobón López (Fruver Los Monos)",
      "merge_ids": [
        "428a56cd-6f48-4b7d-82fb-dd38af644c46",
        "e22ad47b-ba43-4762-916e-90be6d934eef"
      ],
      "old_names": [
        "JESUS ALFONSO TOBON LOPEZ",
        "Jesus Alfonso Tobon Lopez",
        "Jesús Alfonso Tobón López (Fruver Los Monos)",
        "Distribuidora de Frutas y Verduras Los Monos"
      ]
    },
    {
      "keep_id": "a3b95122-9ef8-4367-a454-38773ca774ed",
      "canonical_name": "Postobón S.A.",
      "merge_ids": ["4500cd35-7b10-4ac8-b57f-094838e64627"],
      "old_names": ["POSTOBON S.A.", "Postobón S.A."]
    },
    {
      "keep_id": "7916b029-9fa3-4c07-83df-c28ce78ee002",
      "canonical_name": "Productos Naturales de la Sabana S.A.S. BIC (Alquería)",
      "merge_ids": ["f93eff75-e928-4ddc-b567-6f43d1f6ea9e"],
      "old_names": [
        "PRODUCTOS NATURALES DE LA SABANA S.A.S. BIC",
        "Productos Naturales de la Sabana S.A.S. BIC (Alquería)",
        "PRODUCTOS NATURALES DE LA SABANA S.A.S. BIC (Alquería)"
      ]
    },
    {
      "keep_id": "8e7357ca-4bc4-4bf1-a048-e803c364ecb8",
      "canonical_name": "Supertiendas Cañaveral S.A.S.",
      "merge_ids": [],
      "old_names": ["Supertiendas Cañaveral S.A.S.", "SUPERTIENDAS CAÑAVERAL S.A.S."]
    },
    {
      "keep_id": "c250aa32-0fb1-40a8-ae0d-54c4b4fae6a2",
      "canonical_name": "Tienda y Abarrotes Los Desechables Doña Mary S.A.S.",
      "merge_ids": [
        "ae9f395f-3c5a-44f0-97e5-98803c7ac23d",
        "3bba45e5-c630-4bac-8080-b1970b46394a"
      ],
      "old_names": [
        "TIENDA Y ABARROTES LOS DESECHABLES DOÑA MARY SAS",
        "TIENDAS Y ABARROTES LOS DESECHABLES DE DOÑA MARY SAS",
        "TIENDAS Y ABARROTES LOS DESECHABLES DOÑA MARY SAS"
      ]
    },
    {
      "keep_id": "c374fe28-2652-4a82-837d-828d8dbb2e78",
      "canonical_name": "Banco Davivienda S.A. / Seguros Comerciales Bolívar S.A.",
      "merge_ids": ["ce2be175-2f10-4b83-be04-4cd28aed1b3d"],
      "old_names": [
        "Banco Davivienda / Finanseguros",
        "BANCO DAVIVIENDA S.A. / SEGUROS COMERCIALES BOLIVAR S.A."
      ]
    },
    {
      "keep_id": "15051043-873b-4c96-880c-00b1abb2de0d",
      "canonical_name": "Empresas Municipales de Cali E.I.C.E. E.S.P. (EMCALI)",
      "merge_ids": [
        "b0c66459-03eb-4585-a57f-7e1450d77d84",
        "d321d08c-c29c-403d-b068-58ff192c4e16"
      ],
      "old_names": [
        "Empresas Municipales de Cali (EMCALI)",
        "Empresas Municipales de Cali E.I.C.E. E.S.P.",
        "EMPRESAS MUNICIPALES DE CALI E.I.C.E. E.S.P. (EMCALI)"
      ]
    },
    {
      "keep_id": "df29f017-aacc-4618-a6d5-8a91194bb37a",
      "canonical_name": "GIT Organizacional EST S.A.S.",
      "merge_ids": ["eb4918bf-5cd6-4a43-92eb-0263f17f8c73"],
      "old_names": ["GIT Organizacional EST S.A.S.", "GIT Organizacional EST SAS"]
    },
    {
      "keep_id": "6fe03049-9ced-4cfc-b39c-5d0ba914452e",
      "canonical_name": "Health Care IPS S.A.S.",
      "merge_ids": ["4bb20bc5-4a11-40d4-9c77-f8894abd3f50"],
      "old_names": ["Health Care IPS S.A.S", "Health Care IPS S.A.S."]
    },
    {
      "keep_id": "7a71370d-ae4b-4290-b355-44dc7f1e4670",
      "canonical_name": "Luz Aide Garcera Sandoval",
      "merge_ids": ["136f3d38-ec3d-4ed0-95ff-6ce8c84b2a5e"],
      "old_names": ["Luz Ade Garcera Sandoval", "LUZ AIDE GARCERA SANDOVAL"]
    },
    {
      "keep_id": "c465ba3a-6b13-4e63-bb1b-e13e7365f696",
      "canonical_name": "Nómina Directa (Enith Mosquera Mosquera / BBVA)",
      "merge_ids": [
        "fadb39aa-5005-45f5-ba89-f331fb2c40bb",
        "4e841b93-a2a2-443d-bf69-7d194551f2dd"
      ],
      "old_names": [
        "ENITH MOSQUERA MOSQUERA Y OTROS (NÓMINA BBVA)",
        "Nómina Directa (5 Empleados BBVA)",
        "Nómina Directa (Enith Mosquera Mosquera / BBVA)"
      ]
    }
  ]';
  v_item JSONB;
  v_keep_id UUID;
  v_name TEXT;
  v_merge_ids UUID[];
  v_old_names TEXT[];
BEGIN
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_mappings)
  LOOP
    v_keep_id := (v_item->>'keep_id')::uuid;
    v_name := v_item->>'canonical_name';
    SELECT ARRAY(SELECT jsonb_array_elements_text(v_item->'merge_ids')::uuid) INTO v_merge_ids;
    SELECT ARRAY(SELECT jsonb_array_elements_text(v_item->'old_names')) INTO v_old_names;

    -- 1. Actualizar nombre canónico en el proveedor principal
    UPDATE public.proveedores
    SET nombre = v_name,
        activo = true,
        updated_at = NOW()
    WHERE id = v_keep_id;

    -- 2. Reasignar comprobantes_egreso por ID absorbido o nombre antiguo
    UPDATE public.comprobantes_egreso
    SET proveedor_id = v_keep_id,
        proveedor_nombre = v_name
    WHERE proveedor_id = ANY(v_merge_ids)
       OR proveedor_id = v_keep_id
       OR LOWER(TRIM(proveedor_nombre)) = ANY(SELECT LOWER(TRIM(x)) FROM unnest(v_old_names) x);

    -- 3. Actualizar compras y compras_detalle
    UPDATE public.compras
    SET proveedor = v_name
    WHERE LOWER(TRIM(proveedor)) = ANY(SELECT LOWER(TRIM(x)) FROM unnest(v_old_names) x);

    UPDATE public.compras_detalle
    SET proveedor = v_name
    WHERE LOWER(TRIM(proveedor)) = ANY(SELECT LOWER(TRIM(x)) FROM unnest(v_old_names) x);

    -- 4. Eliminar filas duplicadas en proveedores
    IF array_length(v_merge_ids, 1) > 0 THEN
      DELETE FROM public.proveedores
      WHERE id = ANY(v_merge_ids);
    END IF;
  END LOOP;

  -- 5. Rellenar nombre_normalizado limpio en todos los proveedores restantes
  UPDATE public.proveedores
  SET nombre_normalizado = LOWER(
    REGEXP_REPLACE(
      TRANSLATE(
        TRIM(nombre),
        'ÁÉÍÓÚÜÑáéíóúüñ',
        'AEIOUUNaeiouun'
      ),
      '\s+',
      ' ',
      'g'
    )
  );
END $$;
