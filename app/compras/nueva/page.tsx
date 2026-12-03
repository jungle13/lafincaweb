import FacturaFormView from '@/components/compras/FacturaFormView';

export const dynamic = 'force-dynamic';

export default function NuevaFacturaPage() {
  return <FacturaFormView mode="create" />;
}
