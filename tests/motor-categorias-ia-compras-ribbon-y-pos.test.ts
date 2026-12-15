import { describe, expect, it } from 'vitest';
import {
  normalizeInsumoKey,
  normalizeTextKey,
  resolveClassificationForContext,
  type HierarchyFlatOption,
} from '@/lib/categoryHierarchyEngine';
import {
  buildMasterAIPrompt,
  createAITemplateWorkbookBuffer,
  parseAIInvoiceBatchBuffer,
  parseAIInvoiceBatchText,
} from '@/lib/aiInvoiceBatchEngine';
import type { CategoriaPrincipal } from '@/types/categorias';

const MOCK_FLAT: HierarchyFlatOption[] = [
  {
    subcategoria_id: 'sub-carnes-fac',
    subcategoria_nombre: 'Carnes y Proteínas',
    subcategoria_norm: 'carnes y proteinas',
    categoria_principal_id: 'prin-costo-fac',
    categoria_principal_nombre: 'COSTO DIRECTO FACTURA PROVEEDOR',
    categoria_principal_slug: 'COSTO_DIRECTO_FACTURA',
    naturaleza_gerencial: 'COSTO_DIRECTO',
    codigo_puc: null,
    aplica_factura_proveedor: true,
    visible_en_pos: false,
    grupo_pos: null,
    categoria_par_caja_id: 'prin-costo-caja',
    display_label: 'COSTO DIRECTO FACTURA PROVEEDOR -> Carnes y Proteínas',
    activa: true,
    tipo_control_inventario_sugerido: 'KARDEX_POS',
    medida_sistema_sugerida: 'KGS',
  },
  {
    subcategoria_id: 'sub-carnes-caja',
    subcategoria_nombre: 'Carnes y Proteínas',
    subcategoria_norm: 'carnes y proteinas',
    categoria_principal_id: 'prin-costo-caja',
    categoria_principal_nombre: 'COSTO DIRECTO PAGADO EN CAJA',
    categoria_principal_slug: 'COSTO_DIRECTO_CAJA',
    naturaleza_gerencial: 'COSTO_DIRECTO',
    codigo_puc: null,
    aplica_factura_proveedor: false,
    visible_en_pos: true,
    grupo_pos: 'INSUMOS_COSTOS',
    categoria_par_caja_id: null,
    display_label: 'COSTO DIRECTO PAGADO EN CAJA -> Carnes y Proteínas',
    activa: true,
    tipo_control_inventario_sugerido: 'KARDEX_POS',
    medida_sistema_sugerida: 'KGS',
  },
  {
    subcategoria_id: 'sub-aseo-fac',
    subcategoria_nombre: 'Limpieza y Aseo',
    subcategoria_norm: 'limpieza y aseo',
    categoria_principal_id: 'prin-gasto-fac',
    categoria_principal_nombre: 'GASTOS OPERATIVOS DEL RESTAURANTE FACTURA PROVEEDOR',
    categoria_principal_slug: 'GASTO_OP_FACTURA',
    naturaleza_gerencial: 'GASTO_OPERATIVO',
    codigo_puc: null,
    aplica_factura_proveedor: true,
    visible_en_pos: false,
    grupo_pos: null,
    categoria_par_caja_id: 'prin-gasto-caja',
    display_label: 'GASTOS OPERATIVOS DEL RESTAURANTE FACTURA PROVEEDOR -> Limpieza y Aseo',
    activa: true,
    tipo_control_inventario_sugerido: 'SOLO_COSTO',
    medida_sistema_sugerida: 'UNIDADES',
  },
  {
    subcategoria_id: 'sub-prestamo-caja',
    subcategoria_nombre: 'Vales y Préstamos a Empleados',
    subcategoria_norm: 'vales y prestamos a empleados',
    categoria_principal_id: 'prin-prest-caja',
    categoria_principal_nombre: 'PRESTAMOS Y ANTICIPOS PAGADOS EN CAJA',
    categoria_principal_slug: 'PRESTAMOS_CAJA',
    naturaleza_gerencial: 'CUENTA_POR_COBRAR',
    codigo_puc: null,
    aplica_factura_proveedor: false,
    visible_en_pos: true,
    grupo_pos: 'PRESTAMOS_VALES',
    categoria_par_caja_id: null,
    display_label: 'PRESTAMOS Y ANTICIPOS PAGADOS EN CAJA -> Vales y Préstamos a Empleados',
    activa: true,
    tipo_control_inventario_sugerido: 'SOLO_COSTO',
    medida_sistema_sugerida: 'UNIDADES',
  },
];

describe('Motor Jerárquico de Categorías, Subcategorías, IA y POS', () => {
  it('normaliza nombres de insumos y categorías sin duplicados por tildes o espacios', () => {
    expect(normalizeInsumoKey('  Punta   de  Anca  ')).toBe('punta de anca');
    expect(normalizeTextKey('Carnes y Proteínas')).toBe('carnes y proteinas');
  });

  it('enruta automáticamente una misma subcategoría al par de Caja POS cuando se usa en F8', () => {
    const resCaja = resolveClassificationForContext(MOCK_FLAT, {
      subcategoriaId: 'sub-carnes-fac',
      context: 'CAJA_POS',
      fallbackGrupoPos: 'INSUMOS_COSTOS',
    });
    expect(resCaja?.subcategoria_id).toBe('sub-carnes-caja');
    expect(resCaja?.categoria_principal_nombre).toBe('COSTO DIRECTO PAGADO EN CAJA');
    expect(resCaja?.visible_en_pos).toBe(true);
  });

  it('permite clasificar ítems mixtos sin requerir código PUC', () => {
    const item1 = resolveClassificationForContext(MOCK_FLAT, {
      subcategoriaNombre: 'Carnes y Proteínas',
      context: 'FACTURA_PROVEEDOR',
    });
    const item2 = resolveClassificationForContext(MOCK_FLAT, {
      subcategoriaNombre: 'Limpieza y Aseo',
      context: 'FACTURA_PROVEEDOR',
    });
    expect(item1?.categoria_principal_nombre).toBe('COSTO DIRECTO FACTURA PROVEEDOR');
    expect(item2?.categoria_principal_nombre).toBe('GASTOS OPERATIVOS DEL RESTAURANTE FACTURA PROVEEDOR');
    expect(item1?.codigo_puc).toBeNull();
  });

  it('genera Prompt Maestro IA dinámico y parsea respuestas JSON en bloque markdown', () => {
    const principales: CategoriaPrincipal[] = [
      {
        id: 'prin-costo-fac',
        codigo_slug: 'COSTO_DIRECTO_FACTURA',
        nombre: 'COSTO DIRECTO FACTURA PROVEEDOR',
        naturaleza_gerencial: 'COSTO_DIRECTO',
        codigo_puc: null,
        aplica_factura_proveedor: true,
        visible_en_pos: false,
        grupo_pos: null,
        categoria_par_caja_id: null,
        orden_visual: 10,
        activa: true,
        descripcion: null,
        subcategorias: [
          {
            id: 'sub-carnes-fac',
            categoria_principal_id: 'prin-costo-fac',
            nombre: 'Carnes y Proteínas',
            nombre_normalizado: 'carnes y proteinas',
            codigo_puc: null,
            visible_en_pos: false,
            grupo_pos_override: null,
            orden_visual: 10,
            activa: true,
            descripcion: null,
          },
        ],
      },
    ];

    const prompt = buildMasterAIPrompt(principales, []);
    expect(prompt).toContain('COSTO DIRECTO FACTURA PROVEEDOR');
    expect(prompt).toContain('Carnes y Proteínas');

    const aiResponse = [
      'Aquí tienes tus facturas:',
      '```json',
      JSON.stringify({
        facturas: [
          {
            fecha: '2026-12-05',
            numero_factura: 'FE-9901',
            proveedor: 'Carnes del Valle',
            items: [
              {
                nombre_insumo: 'Punta de Anca',
                cantidad: 10,
                unidad: 'Kg',
                costo_unitario: 30000,
                valor_compra: 300000,
                subcategoria_nombre: 'Carnes y Proteínas',
              },
            ],
          },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = parseAIInvoiceBatchText(aiResponse);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].proveedor).toBe('Carnes del Valle');
    expect(parsed[0].items[0].valor_compra).toBe(300000);
  });

  it('genera plantilla Excel .xlsx y la vuelve a parsear correctamente', () => {
    const buf = createAITemplateWorkbookBuffer([]);
    const parsed = parseAIInvoiceBatchBuffer(buf);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].items[0].nombre_insumo).toBe('Punta de Anca');
  });
});
