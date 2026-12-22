'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import ElianaLoginSurface from '@/components/auth/ElianaLoginSurface';
import { DEFAULT_EMPRESA_CONFIG, type EmpresaConfig } from '@/lib/empresaConfig';

export default function LoginForm() {
  const router = useRouter();
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [empresa, setEmpresa] = useState<EmpresaConfig>(DEFAULT_EMPRESA_CONFIG);

  useEffect(() => {
    fetch('/api/empresa', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.empresa) setEmpresa(d.empresa);
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');

    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setError('Por favor completa todos los campos.');
      return;
    }

    setLoading(true);
    const ok = await login(cleanUser, password);
    if (!ok) {
      setError('Usuario o contraseña incorrectos.');
      setLoading(false);
      return;
    }

    router.replace('/');
  };

  return (
    <ElianaLoginSurface
      username={username}
      password={password}
      onUsernameChange={setUsername}
      onPasswordChange={setPassword}
      onSubmit={handleSubmit}
      loading={loading}
      error={error}
      companyName={empresa.nombre_comercial || 'Choclos y Asados La Finca'}
      subtitle="Plataforma Operativa POS & Control en Tiempo Real"
    />
  );
}
