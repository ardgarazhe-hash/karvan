'use client';

import { useEffect } from 'react';
import { useParams } from 'next/navigation';
import { useLang } from '@/lib/language';

export default function VehicleQrRedirect() {
  const params = useParams<{ id: string }>();
  const [lang] = useLang();

  useEffect(() => {
    const id = params?.id;
    if (id) {
      window.location.replace('/?vehicle=' + encodeURIComponent(id));
    }
  }, [params]);

  return (
    <main style={{
      minHeight: '100vh',
      display: 'grid',
      placeItems: 'center',
      background: '#0d1112',
      color: '#c49a5b',
      fontFamily: 'sans-serif'
    }}>
      KARVAN — {lang === 'sq' ? 'Po hapet kartela e automjetit...' : 'Opening vehicle record...'}
    </main>
  );
}