import ReportsStudioView from '@/components/informes/ReportsStudioView';

export const dynamic = 'force-dynamic';

export default function InformesPage() {
  return (
    <main className="p-4 sm:p-6 max-w-[1600px] mx-auto">
      <ReportsStudioView />
    </main>
  );
}
