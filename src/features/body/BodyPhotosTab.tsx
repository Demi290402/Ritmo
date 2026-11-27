import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Lock, Trash2 } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BODY_POSE_LABELS_IT } from '../../domain/body';
import { formatItalianShortDate } from '../../domain/dates';
import type { BodyPhoto, BodyPhotoPose } from '../../domain/types';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB

export function BodyPhotosTab({ photos }: { photos: BodyPhoto[] }) {
  const { todayIso, uploadBodyPhoto, getBodyPhotoUrl, deleteBodyPhoto, showToast } = useApp();

  const [photoDate, setPhotoDate] = useState(todayIso);
  const [poseLabel, setPoseLabel] = useState<BodyPhotoPose>('front');
  const [notes, setNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [urlsByPhotoId, setUrlsByPhotoId] = useState<Record<string, string>>({});

  // Risolve URL firmati brevi (Supabase Storage privato) o object URL da IndexedDB privato
  useEffect(() => {
    let active = true;
    const createdObjectUrls: string[] = [];

    async function loadUrls() {
      const next: Record<string, string> = {};
      for (const p of photos) {
        const url = await getBodyPhotoUrl(p.storage_path);
        if (url) {
          next[p.id] = url;
          if (url.startsWith('blob:')) createdObjectUrls.push(url);
        }
      }
      if (active) setUrlsByPhotoId(next);
    }

    void loadUrls();
    return () => {
      active = false;
      for (const u of createdObjectUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [photos, getBodyPhotoUrl]);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      showToast(
        'Formato immagine non supportato direttamente: usa JPG, PNG o WebP (max 10 MB).',
        'error',
      );
      e.target.value = '';
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      showToast('La foto supera il limite massimo di 10 MB.', 'error');
      e.target.value = '';
      return;
    }
    setSelectedFile(file);
  }

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) {
      showToast('Seleziona prima una foto dal dispositivo.', 'error');
      return;
    }
    setUploading(true);
    try {
      await uploadBodyPhoto({
        photo_date: photoDate,
        pose_label: poseLabel,
        file: selectedFile,
        file_name: selectedFile.name,
        mime_type: selectedFile.type,
        notes: notes.trim() || null,
      });
      setSelectedFile(null);
      setNotes('');
      showToast('Foto salvata nel tuo archivio privato (nessuna stima automatica di massa grassa).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore caricamento foto.', 'error');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="stack-md">
      <div className="callout callout-forest row" style={{ alignItems: 'flex-start' }}>
        <Lock size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          <strong>Archivio foto strettamente privato:</strong> le foto corpo non vengono condivise con gli amici,
          usano percorso isolato per proprietario con accesso firmato breve e{' '}
          <strong>non producono mai una stima di percentuale di massa grassa</strong> (B02).
        </span>
      </div>

      <form onSubmit={handleUpload} className="card stack-sm">
        <div className="row" style={{ gap: 8 }}>
          <Camera size={18} color="var(--forest)" />
          <h2 className="card-title">Aggiungi foto privata</h2>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="bp-date">Data</label>
            <input
              id="bp-date"
              className="input tnum"
              type="date"
              value={photoDate}
              onChange={(e) => setPhotoDate(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="bp-pose">Inquadratura</label>
            <select
              id="bp-pose"
              className="select"
              value={poseLabel}
              onChange={(e) => setPoseLabel(e.target.value as BodyPhotoPose)}
            >
              {(Object.entries(BODY_POSE_LABELS_IT) as Array<[BodyPhotoPose, string]>).map(
                ([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ),
              )}
            </select>
          </div>
        </div>

        <div className="field">
          <label htmlFor="bp-file">Immagine (JPG, PNG o WebP, max 10 MB)</label>
          <input
            id="bp-file"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="input"
            onChange={handleFileChange}
          />
        </div>

        <div className="field">
          <label htmlFor="bp-notes">Note facoltative</label>
          <input
            id="bp-notes"
            className="input"
            placeholder="Es. Luce naturale mattina"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary btn-sm" disabled={uploading || !selectedFile}>
            {uploading ? 'Salvataggio...' : 'Salva foto privata'}
          </button>
        </div>
      </form>

      {/* Galleria privata */}
      {photos.length === 0 ? (
        <div className="card empty-state">
          <p className="subtitle">Nessuna foto privata salvata.</p>
        </div>
      ) : (
        <div className="grid-2">
          {photos.map((photo) => (
            <article key={photo.id} className="card stack-xs">
              <div className="row-between">
                <div className="row-wrap" style={{ gap: 6 }}>
                  <span className="badge badge-forest">{BODY_POSE_LABELS_IT[photo.pose_label]}</span>
                  <span className="badge tnum">{formatItalianShortDate(photo.photo_date)}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label="Elimina foto privata"
                  style={{ color: 'var(--danger)', minWidth: 34, padding: '0 6px' }}
                  onClick={() => {
                    if (window.confirm('Eliminare definitivamente questa foto dal tuo archivio privato?')) {
                      void deleteBodyPhoto(photo.id).then(() => showToast('Foto rimossa.'));
                    }
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>

              {urlsByPhotoId[photo.id] ? (
                <img
                  src={urlsByPhotoId[photo.id]}
                  alt={`Foto privata ${BODY_POSE_LABELS_IT[photo.pose_label]} del ${formatItalianShortDate(photo.photo_date)}`}
                  style={{
                    width: '100%',
                    maxHeight: 300,
                    objectFit: 'cover',
                    borderRadius: 12,
                    border: '1px solid var(--border)',
                  }}
                />
              ) : (
                <div
                  className="callout"
                  style={{ textAlign: 'center', padding: '24px 12px' }}
                >
                  Caricamento anteprima protetta...
                </div>
              )}

              {photo.notes && <p className="muted">{photo.notes}</p>}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
