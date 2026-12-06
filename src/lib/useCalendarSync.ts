import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarSyncConfig, WorkspaceData } from "../types";
import {
  CalDavSyncResult,
  collectCalendarSyncEvents,
  computeCalendarSyncFingerprint,
  formatSyncResultSummary,
  getCalendarSyncConfig,
  isCalendarSyncConfigured,
  syncCalDavEvents,
} from "./calendarSync";
import { isTauriRuntime } from "./storage";

interface UseCalendarSyncOptions {
  workspace: WorkspaceData;
  loaded: boolean;
  onUpdateWorkspaceSilent: (
    updater: (prev: WorkspaceData) => WorkspaceData
  ) => void;
  onNotify: (msg: string) => void;
}

export function useCalendarSync({
  workspace,
  loaded,
  onUpdateWorkspaceSilent,
  onNotify,
}: UseCalendarSyncOptions) {
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const lastFingerprintRef = useRef<string | null>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const config = getCalendarSyncConfig(workspace);
  const configured = isCalendarSyncConfigured(config);

  const syncedEvents = useMemo(
    () => collectCalendarSyncEvents(workspace),
    [
      workspace.tasks,
      workspace.memos,
      workspace.columns,
      workspace.projects,
      workspace.settings.calendarSync,
    ]
  );

  const fingerprint = useMemo(
    () => computeCalendarSyncFingerprint(config, syncedEvents),
    [config.calendarUrl, syncedEvents]
  );

  const runSync = useCallback(
    async (options?: {
      forceFull?: boolean;
      silent?: boolean;
      overrideConfig?: CalendarSyncConfig;
    }): Promise<CalDavSyncResult | null> => {
      const ws = workspaceRef.current;
      const activeConfig =
        options?.overrideConfig ?? getCalendarSyncConfig(ws);
      if (!isTauriRuntime()) {
        if (!options?.silent) {
          onNotify("CalDAV 同步请在桌面端执行，手机端可使用单条 .ics 导入");
        }
        return null;
      }
      if (!isCalendarSyncConfigured(activeConfig)) {
        if (!options?.silent) {
          onNotify("请先在「设置 → 日历同步」完成 iCloud / CalDAV 配置并启用");
        }
        return null;
      }
      if (syncingRef.current) return null;

      syncingRef.current = true;
      setSyncing(true);
      try {
        const events = collectCalendarSyncEvents({
          ...ws,
          settings: {
            ...ws.settings,
            calendarSync: activeConfig,
          },
        });
        const res = await syncCalDavEvents({
          username: activeConfig.username,
          password: activeConfig.password,
          calendarUrl: activeConfig.calendarUrl,
          events,
          forceFull: Boolean(options?.forceFull),
          customDataDir: ws.settings.customDataDir,
        });

        const summary = formatSyncResultSummary(res);
        const errorText =
          res.failed > 0 ? res.errors.slice(0, 2).join("；") : undefined;

        if (res.ok) {
          lastFingerprintRef.current = computeCalendarSyncFingerprint(
            activeConfig,
            events
          );
        }

        onUpdateWorkspaceSilent((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            calendarSync: {
              ...getCalendarSyncConfig(prev),
              ...(options?.overrideConfig ?? {}),
              lastSyncAt: res.syncedAt,
              lastSyncSummary: summary,
              lastSyncError: errorText,
            },
          },
        }));

        if (!options?.silent) {
          if (res.ok) {
            onNotify(`日历同步完成：${summary}`);
          } else {
            onNotify(`日历同步部分失败：${errorText || summary}`);
          }
        } else if (!res.ok && errorText) {
          onNotify(`后台日历同步失败：${errorText}`);
        }

        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "日历同步失败";
        onUpdateWorkspaceSilent((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            calendarSync: {
              ...getCalendarSyncConfig(prev),
              ...(options?.overrideConfig ?? {}),
              lastSyncError: msg,
            },
          },
        }));
        onNotify(`日历同步失败：${msg}`);
        return null;
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [onNotify, onUpdateWorkspaceSilent]
  );

  // Debounced auto-sync when eligible events change
  useEffect(() => {
    if (!loaded || !isTauriRuntime() || !configured || !config.autoSync) {
      return;
    }

    // On initial app load, record initial fingerprint without spamming network unless user triggers sync
    if (lastFingerprintRef.current === null) {
      lastFingerprintRef.current = fingerprint;
      return;
    }

    if (fingerprint === lastFingerprintRef.current) {
      return;
    }

    const timer = window.setTimeout(() => {
      void runSync({ silent: true });
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [loaded, configured, config.autoSync, fingerprint, runSync]);

  return {
    calendarSyncConfig: config,
    calendarSyncConfigured: configured,
    calendarSyncedCount: syncedEvents.length,
    calendarSyncing: syncing,
    syncCalendarNow: runSync,
  };
}
