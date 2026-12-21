'use client';

import React from 'react';
import { useAuth } from '@/context/AuthContext';
import AdminUsuariosPersonalPanel from '@/components/admin-pos/AdminUsuariosPersonalPanel';

export default function OperariosPage() {
  const { user } = useAuth();

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-[#FAFAFA] px-4 sm:px-6 lg:px-8 py-6">
      <div className="max-w-6xl mx-auto">
        <AdminUsuariosPersonalPanel
          currentUsername={user?.username}
          title="Gestión de Usuarios y Roles"
        />
      </div>
    </div>
  );
}
