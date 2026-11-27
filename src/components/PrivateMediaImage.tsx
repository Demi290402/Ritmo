import { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { useApp } from '../app/AppContext';

interface PrivateMediaImageProps {
  storagePath: string | null | undefined;
  alt: string;
  height?: number;
  width?: number | string;
  rounded?: number;
  showNeutralPlaceholder?: boolean;
}

/**
 * Visualizza un'immagine privata (ricetta, pasto consumato, corpo) risolvendo
 * URL firmato breve (Supabase Storage privato) oppure Blob IndexedDB del proprietario.
 * Non mostra mai foto stock inventate.
 */
export function PrivateMediaImage({
  storagePath,
  alt,
  height = 140,
  width = '100%',
  rounded = 12,
  showNeutralPlaceholder = false,
}: PrivateMediaImageProps) {
  const { getPrivateMediaUrl } = useApp();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!storagePath) {
      setSrc(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;

    void getPrivateMediaUrl(storagePath).then((url) => {
      if (!active) {
        if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
        return;
      }
      if (url?.startsWith('blob:')) objectUrl = url;
      setSrc(url);
    });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [storagePath, getPrivateMediaUrl]);

  if (!storagePath || !src) {
    if (!showNeutralPlaceholder) return null;
    return (
      <div
        aria-hidden="true"
        style={{
          width,
          height,
          borderRadius: rounded,
          background: 'var(--surface-soft)',
          border: '1px dashed var(--border-strong)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-muted)',
          gap: 6,
          fontSize: '0.78rem',
        }}
      >
        <ImageIcon size={16} />
        <span>Nessuna foto</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      style={{
        width,
        height,
        objectFit: 'cover',
        borderRadius: rounded,
        border: '1px solid var(--border)',
        display: 'block',
      }}
    />
  );
}
