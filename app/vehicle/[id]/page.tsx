'use client';

import { useEffect } from 'react';
import { useParams } from 'next/navigation';

export default function VehicleQrRedirect() {
  const params = useParams<{ id: string }>();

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
      KARVAN — Po hapet kartela e automjetit...
    </main>
  );
}