'use client';

import { useParams } from 'next/navigation';
import FacturaFormView from '@/components/compras/FacturaFormView';

export default function EditarFacturaPage() {
  const params = useParams<{ id: string }>();
  return <FacturaFormView mode="edit" compraId={params.id} />;
}
