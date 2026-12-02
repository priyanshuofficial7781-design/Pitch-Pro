/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import {
  countPendingSyncItems,
  listPendingOperations,
  SYNC_EVENT_NAME,
  type PendingSyncOperation,
} from '../services/offlineRecovery';
import { subscribeConnectionState } from '../services/rtdb';
import { useOnlineStatus } from './useOnlineStatus';

export function useConnectionStatus() {
  const isOnline = useOnlineStatus();
  const [rtdbConnected, setRtdbConnected] = useState(false);
  const [pendingCount, setPendingCount] = useState<number>(() => countPendingSyncItems());
  const [pendingOps, setPendingOps] = useState<PendingSyncOperation[]>(() =>
    listPendingOperations()
  );

  useEffect(() => {
    const unsub = subscribeConnectionState((connected) => {
      setRtdbConnected(connected);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const refresh = () => {
      setPendingCount(countPendingSyncItems());
      setPendingOps(listPendingOperations());
    };
    window.addEventListener(SYNC_EVENT_NAME, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(SYNC_EVENT_NAME, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  return {
    isOnline,
    rtdbConnected: isOnline && rtdbConnected,
    pendingCount,
    pendingOps,
  };
}
