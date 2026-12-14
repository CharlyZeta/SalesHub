import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CobrosPendientesModal } from '../components/CobrosPendientesModal';
import type { Sale, SaleProductItem } from '../types';

function product(id: string, nombre: string, cantidad: number): SaleProductItem {
  return { id, nombre, cantidad, precioUnitario: 100, subtotal: cantidad * 100 };
}

function sale(id: string, numeroFactura: string, productos: SaleProductItem[]): Sale {
  return {
    id,
    fecha: '2026-11-18',
    clienteId: 'cliente-prueba',
    clienteNombre: 'Cliente de prueba',
    productos,
    montoTotal: 1000,
    numeroFactura,
    metodoPago: 'Efectivo',
    canal: 'Local',
    metodoEnvio: 'Retiro en Local',
    estadoEnvio: 'No Requiere',
    creadoEn: '2026-11-18T13:00:00.000Z',
    pagos: [],
  };
}

function renderCobros(sales: Sale[]) {
  return renderToStaticMarkup(<CobrosPendientesModal sales={sales} onClose={() => {}} onOpenPayments={() => {}} />);
}

function invoiceCell(markup: string, invoice: string) {
  const cells = markup.match(/<td\b.*?<\/td>/g) ?? [];
  const cell = cells.find((content) => content.includes(`>${invoice}</button>`));
  expect(cell).toBeDefined();
  return cell ?? '';
}

describe('Detalle de productos en Cobros pendientes', () => {
  it('AC-001: asocia la descripción de productos históricos y cantidades con su propia factura', () => {
    const markup = renderCobros([
      sale('v1', 'FC-A-00001', [product('p1', 'Filtro', 2), product('p2', 'Junta', 3)]),
      sale('v2', 'FC-A-00002', [product('p3', 'Tornillo', 5)]),
    ]);
    const first = invoiceCell(markup, 'FC-A-00001');
    const second = invoiceCell(markup, 'FC-A-00002');
    const description = first.match(/aria-describedby="([^"]+)"/)?.[1];

    expect(description).toBeTruthy();
    expect(first).toContain(`id="${description}" role="tooltip" hidden`);
    expect(first).toMatch(/2 ×<\/span>.*Filtro/);
    expect(first).toMatch(/3 ×<\/span>.*Junta/);
    expect(first).not.toContain('Tornillo');
    expect(second).toMatch(/5 ×<\/span>.*Tornillo/);
    expect(second).not.toContain('Filtro');
  });

  it('AC-004: mantiene el identificador alternativo y la acción de cobro sin productos registrados', () => {
    const markup = renderCobros([sale('v3', '', [])]);

    expect(invoiceCell(markup, 'v3')).toContain('Sin productos registrados');
    expect(markup).toContain('title="Registrar pago"');
  });
});
