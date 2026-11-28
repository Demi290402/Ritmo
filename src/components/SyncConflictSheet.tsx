import { useState } from 'react';
import { AlertTriangle, Check, GitMerge, Server, Smartphone } from 'lucide-react';
import { BottomSheet } from './BottomSheet';
import type { SyncConflict } from '../domain/types';
import type { ConflictResolutionStrategy } from '../offline/syncEngine';

interface SyncConflictSheetProps {
  open: boolean;
  conflicts: SyncConflict[];
  onResolve: (conflict: SyncConflict, strategy: ConflictResolutionStrategy) => Promise<void>;
  onClose: () => void;
}

export function SyncConflictSheet({
  open,
  conflicts,
  onResolve,
  onClose,
}: SyncConflictSheetProps) {
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleChoose(conflict: SyncConflict, strategy: ConflictResolutionStrategy) {
    setBusyId(conflict.id);
    try {
      await onResolve(conflict, strategy);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title="Risolvi conflitti di sincronizzazione">
      <div className="stack-md">
        <div className="callout callout-amber row" style={{ alignItems: 'flex-start' }}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            Lo stesso elemento è stato modificato su un altro dispositivo prima della riconnessione.
            Ritmo non sovrascrive silenziosamente acquisti o denaro: scegli come procedere.
          </span>
        </div>

        {conflicts.length === 0 ? (
          <div className="callout callout-forest row" style={{ gap: 8 }}>
            <Check size={17} />
            <span>Tutti i conflitti sono stati risolti.</span>
          </div>
        ) : (
          <div className="stack-md">
            {conflicts.map((c) => {
              const isBusy = busyId === c.id;
              return (
                <div key={c.id} className="card stack-sm">
                  <div className="row-between" style={{ flexWrap: 'wrap' }}>
                    <strong>{c.entity_label}</strong>
                    <span className="badge badge-amber tnum">
                      Rev. locale {c.local_expected_revision ?? '?'} vs Server {c.server_revision ?? '?'}
                    </span>
                  </div>

                  <div className="grid-2">
                    <div className="callout stack-xs">
                      <div className="row" style={{ gap: 6 }}>
                        <Smartphone size={15} color="var(--forest)" />
                        <strong>Modifica di questo dispositivo</strong>
                      </div>
                      <span className="tnum">{c.local_summary}</span>
                    </div>

                    <div className="callout stack-xs">
                      <div className="row" style={{ gap: 6 }}>
                        <Server size={15} color="var(--terracotta)" />
                        <strong>Versione sul server</strong>
                      </div>
                      <span className="tnum">{c.server_summary}</span>
                    </div>
                  </div>

                  <div className="stack-xs">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm btn-block"
                      disabled={isBusy}
                      onClick={() => void handleChoose(c, 'keep_local')}
                    >
                      Mantieni modifica locale (aggiorna il server)
                    </button>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm btn-block"
                      disabled={isBusy}
                      onClick={() => void handleChoose(c, 'keep_server')}
                    >
                      Accetta versione server (scarta modifica locale)
                    </button>
                    {c.entity_type === 'purchase' && c.server_snapshot && (
                      <button
                        type="button"
                        className="btn btn-sm btn-block"
                        disabled={isBusy}
                        onClick={() => void handleChoose(c, 'save_both_adjustment')}
                      >
                        <GitMerge size={15} />
                        <span>Conserva versione server e registra la differenza come rettifica</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
