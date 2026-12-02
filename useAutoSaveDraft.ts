/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SyncSaveState } from '../components/ui/BroadcastPrimitives';
import {
  clearLocalFormDraft,
  createOperationId,
  hasVersionConflict,
  loadLocalFormDraft,
  removePendingOperation,
  saveLocalFormDraft,
  upsertPendingOperation,
} from '../services/offlineRecovery';

interface UseAutoSaveDraftOptions<T> {
  draftKey: string;
  value: T;
  serverUpdatedAt: number | null;
  isOnline: boolean;
  remoteEnabled: boolean;
  label: string;
  debounceMs?: number;
  onRemoteSave: (val: T, expectedUpdatedAt: number | null) => Promise<void>;
  onRestoreDraft?: (restored: T) => void;
}

export function useAutoSaveDraft<T>({
  draftKey,
  value,
  serverUpdatedAt,
  isOnline,
  remoteEnabled,
  label,
  debounceMs = 950,
  onRemoteSave,
  onRestoreDraft,
}: UseAutoSaveDraftOptions<T>) {
  const [syncState, setSyncState] = useState<SyncSaveState>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [statusDetail, setStatusDetail] = useState<string | null>(null);
  const [hasRestorableDraft, setHasRestorableDraft] = useState(false);

  const hydratedRef = useRef(false);
  const lastCommittedJsonRef = useRef<string>('');
  const baseUpdatedAtRef = useRef<number | null>(serverUpdatedAt);
  const inFlightRef = useRef(false);

  // Detect any preserved local draft for this key on mount or key change
  useEffect(() => {
    hydratedRef.current = false;
    baseUpdatedAtRef.current = serverUpdatedAt;
    const existing = loadLocalFormDraft<T>(draftKey);
    if (existing && existing.dirty) {
      setHasRestorableDraft(true);
      if (hasVersionConflict(serverUpdatedAt, existing.baseUpdatedAt)) {
        setSyncState('conflict');
        setStatusDetail('Newer server changes detected. Review or discard local draft.');
      } else {
        setSyncState('offline_draft');
        setStatusDetail('Unsynced local draft found from an earlier session.');
      }
    } else {
      setHasRestorableDraft(false);
      setSyncState('idle');
      setStatusDetail(null);
      lastCommittedJsonRef.current = JSON.stringify(value);
    }
    hydratedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  const markCleanBaseline = useCallback(
    (cleanValue: T, newUpdatedAt: number | null) => {
      lastCommittedJsonRef.current = JSON.stringify(cleanValue);
      baseUpdatedAtRef.current = newUpdatedAt;
      clearLocalFormDraft(draftKey);
      removePendingOperation(draftKey);
      setHasRestorableDraft(false);
      setSyncState('idle');
      setStatusDetail(null);
    },
    [draftKey]
  );

  const commitNow = useCallback(
    async (overrideConflict = false) => {
      const currentJson = JSON.stringify(value);
      if (!remoteEnabled || inFlightRef.current) return;

      if (!isOnline) {
        saveLocalFormDraft(draftKey, value, baseUpdatedAtRef.current, true);
        upsertPendingOperation({
          operationId: createOperationId('draft'),
          entityType: 'form_draft',
          entityKey: draftKey,
          label,
          baseUpdatedAt: baseUpdatedAtRef.current,
          status: 'local_draft',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        setSyncState('offline_draft');
        setStatusDetail('Offline · Saved locally (will sync when reconnected)');
        return;
      }

      if (!overrideConflict && hasVersionConflict(serverUpdatedAt, baseUpdatedAtRef.current)) {
        setSyncState('conflict');
        setStatusDetail('Server has newer edits — choose Keep Server or Force Apply.');
        upsertPendingOperation({
          operationId: createOperationId('conflict'),
          entityType: 'form_draft',
          entityKey: draftKey,
          label,
          baseUpdatedAt: baseUpdatedAtRef.current,
          status: 'conflict',
          errorMessage: 'Version conflict with server record',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return;
      }

      inFlightRef.current = true;
      setSyncState('saving');
      setStatusDetail(null);
      try {
        await onRemoteSave(value, overrideConflict ? null : baseUpdatedAtRef.current);
        lastCommittedJsonRef.current = currentJson;
        baseUpdatedAtRef.current = Date.now();
        clearLocalFormDraft(draftKey);
        removePendingOperation(draftKey);
        setHasRestorableDraft(false);
        setLastSavedAt(Date.now());
        setSyncState('saved');
        setStatusDetail(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Auto-save failed.';
        const isConflict = msg.toLowerCase().includes('newer');
        setSyncState(isConflict ? 'conflict' : 'failed');
        setStatusDetail(msg);
        upsertPendingOperation({
          operationId: createOperationId('err'),
          entityType: 'form_draft',
          entityKey: draftKey,
          label,
          baseUpdatedAt: baseUpdatedAtRef.current,
          status: isConflict ? 'conflict' : 'failed',
          errorMessage: msg,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      } finally {
        inFlightRef.current = false;
      }
    },
    [draftKey, isOnline, label, onRemoteSave, remoteEnabled, serverUpdatedAt, value]
  );

  // Persist local draft immediately & debounce remote auto-save on change
  useEffect(() => {
    if (!hydratedRef.current) return;
    const serialized = JSON.stringify(value);
    if (serialized === lastCommittedJsonRef.current) return;

    saveLocalFormDraft(draftKey, value, baseUpdatedAtRef.current, true);
    setHasRestorableDraft(true);

    if (!remoteEnabled) {
      setSyncState('offline_draft');
      setStatusDetail('Draft preserved locally in browser');
      return;
    }

    if (!isOnline) {
      setSyncState('offline_draft');
      setStatusDetail('Offline · Saved locally until reconnected');
      return;
    }

    setSyncState('saving');
    const timer = window.setTimeout(() => {
      void commitNow(false);
    }, debounceMs);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, draftKey, isOnline, remoteEnabled, debounceMs]);

  const restoreSavedDraft = useCallback(() => {
    const existing = loadLocalFormDraft<T>(draftKey);
    if (existing && onRestoreDraft) {
      onRestoreDraft(existing.data);
      baseUpdatedAtRef.current = existing.baseUpdatedAt;
      setSyncState('offline_draft');
      setStatusDetail('Local draft restored into editor');
    }
  }, [draftKey, onRestoreDraft]);

  const discardDraft = useCallback(() => {
    clearLocalFormDraft(draftKey);
    removePendingOperation(draftKey);
    setHasRestorableDraft(false);
    setSyncState('idle');
    setStatusDetail(null);
  }, [draftKey]);

  return {
    syncState,
    lastSavedAt,
    statusDetail,
    hasRestorableDraft,
    markCleanBaseline,
    commitNow,
    restoreSavedDraft,
    discardDraft,
  };
}
