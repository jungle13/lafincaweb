import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const CASH_CUT_PATH = path.resolve(process.cwd(), 'components/pos/PosCashCutView.tsx');
const source = fs.readFileSync(CASH_CUT_PATH, 'utf8');

describe('WP-F4-08 — Rediseño limpio y blindajes de PosCashCutView', () => {
  it('elimina por completo la tarjeta visual "Ventas por Departamento" y "+ Recaudo Cartera"', () => {
    expect(source).not.toMatch(/Ventas por Departamento/i);
    expect(source).not.toMatch(/\+\s*Recaudo Cartera/i);
  });

  it('conserva una única tarjeta fiscal DIAN (sin duplicación en Columna 1 y Columna 2)', () => {
    expect(source).not.toContain('Discriminación DIAN · Impoconsumo (8% — Form. 310)');
    const matches = source.match(/Desglose Fiscal DIAN \(Impoconsumo 8% · Form\. 310\)/g) || [];
    expect(matches).toHaveLength(1);
    expect(source).toContain('Base Gravable (8%):');
    expect(source).toContain('Impoconsumo (8%):');
    expect(source).toContain('Total Ventas Gravadas + Excluidas:');
  });

  it('muestra siempre ARQUEO MEDIOS ELECTRÓNICOS discriminando Ventas, Abonos y Total Esperado y alinea prellenado', () => {
    expect(source).toContain('ARQUEO MEDIOS ELECTRÓNICOS');
    expect(source).not.toMatch(
      /\{\(abonosDatafonoHoy > 0 \|\| abonosTransferenciaHoy > 0 \|\| totalAbonosCarteraTurno > 0\) && \(/
    );
    expect(source).toMatch(/<span>Datáfono<\/span>|>\s*Datáfono\s*<\/div>/);
    expect(source).toMatch(/<span>Transferencia<\/span>|>\s*Transferencia\s*<\/div>/);
    expect((source.match(/<span>Ventas<\/span>/g) || []).length).toBeGreaterThanOrEqual(2);
    expect((source.match(/<span>Abonos<\/span>/g) || []).length).toBeGreaterThanOrEqual(2);
    expect((source.match(/<span>Total Esperado<\/span>/g) || []).length).toBeGreaterThanOrEqual(2);

    // Contrato de arqueo ciego sin pre-llenado ni fallback a datafonoEsperado/transferenciaEsperada
    expect(source).toContain("const [efectivoRaw, setEfectivoRaw] = useState<string>('');");
    expect(source).toContain("const [datafonoRaw, setDatafonoRaw] = useState<string>('');");
    expect(source).toContain("const [transferenciaRaw, setTransferenciaRaw] = useState<string>('');");
    expect(source).not.toContain('value={datafonosContados !== null ? datafonosContados : datafonoEsperado}');
    expect(source).not.toContain('value={transfContadas !== null ? transfContadas : transferenciaEsperada}');
    expect(source).not.toContain('const datVal = datafonosContados !== null ? datafonosContados : datafonoEsperado;');
    expect(source).not.toContain('const trfVal = transfContadas !== null ? transfContadas : transferenciaEsperada;');
  });

  it('compacta a 4 KPIs superiores y preserva WP-F3-06, WP-08 y WP-F4-01', () => {
    expect(source).toContain('lg:grid-cols-4');
    expect(source).not.toContain('lg:grid-cols-7');
    expect(source).toContain('Total Vendido Turno');
    expect(source).toContain('Efectivo Esperado en Cajón');
    expect(source).toContain('Medios Electrónicos Esperados');
    expect(source).toContain('Crédito / Recaudo Cartera');

    // Scroll limpio
    expect(source).toContain('flex-1 min-h-0 p-2.5 sm:p-4 overflow-y-auto');

    // Colapso discreto en $0 para Propinas y Consumos Internos
    expect(source).toContain('{propinasResumen.total > 0 && (');
    expect(source).toContain('Propinas: {formatMoney(0)}');
    expect(source).toContain('Consumos Internos: {formatMoney(0)}');

    // Invariantes previos preservados
    expect(source).toContain('PENDIENTE_REVISION_ADMIN');
    expect(source).toContain('EN_DOMICILIO_POR_COBRAR');
    expect(source).toContain('sanitizeFlujoEfectivoTurno');
    expect(source).toContain('consolidadoDia');
  });
});
