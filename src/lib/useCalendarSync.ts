import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarSyncConfig, WorkspaceData } from "../types";
import {
  applyPulledCalendarEvents,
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
  const lastPullTimestampRef = useRef<number>(0);
  const initialStartupPullDoneRef = useRef(false);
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
          bidirectional: activeConfig.bidirectional ?? true,
          customDataDir: ws.settings.customDataDir,
        });

        lastPullTimestampRef.current = Date.now();

        const summary = formatSyncResultSummary(res);
        const errorText =
          res.failed > 0 ? res.errors.slice(0, 2).join("；") : undefined;

        const hasActivity =
          res.createdOrUpdated > 0 ||
          res.deleted > 0 ||
          res.pulledUpserted > 0 ||
          res.pulledDeleted > 0 ||
          res.failed > 0 ||
          !options?.silent;

        onUpdateWorkspaceSilent((prev) => {
          const prevCfg = getCalendarSyncConfig(prev);
          const prevHistory = prevCfg.syncHistory ?? [];
          const nextHistory = hasActivity
            ? [
                {
                  syncedAt: res.syncedAt,
                  ok: res.ok,
                  summary,
                  error: errorText,
                },
                ...prevHistory,
              ].slice(0, 8)
            : prevHistory;

          const mergedConfig: CalendarSyncConfig = {
            ...prevCfg,
            ...(options?.overrideConfig ?? {}),
            lastSyncAt: res.syncedAt,
            lastSyncSummary: summary,
            lastSyncError: errorText,
            syncHistory: nextHistory,
          };

          let nextWs: WorkspaceData = {
            ...prev,
            settings: {
              ...prev.settings,
              calendarSync: mergedConfig,
            },
          };

          if (res.pulledEvents && res.pulledEvents.length > 0) {
            nextWs = applyPulledCalendarEvents(
              nextWs,
              res.pulledEvents,
              mergedConfig
            );
          }

          if (res.ok) {
            lastFingerprintRef.current = computeCalendarSyncFingerprint(
              mergedConfig,
              collectCalendarSyncEvents(nextWs)
            );
          }

          return nextWs;
        });

        const pulledTotal = res.pulledUpserted + res.pulledDeleted;
        if (!options?.silent) {
          if (res.ok) {
            onNotify(`日历同步完成：${summary}`);
          } else {
            onNotify(`日历同步部分失败：${errorText || summary}`);
          }
        } else if (!res.ok && errorText) {
          onNotify(`后台日历同步失败：${errorText}`);
        } else if (pulledTotal > 0) {
          onNotify(`已从系统日历同步更新：${summary}`);
        }

        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "日历同步失败";
        onUpdateWorkspaceSilent((prev) => {
          const prevCfg = getCalendarSyncConfig(prev);
          return {
            ...prev,
            settings: {
              ...prev.settings,
              calendarSync: {
                ...prevCfg,
                ...(options?.overrideConfig ?? {}),
                lastSyncError: msg,
                syncHistory: [
                  {
                    syncedAt: new Date().toISOString(),
                    ok: false,
                    summary: "同步失败",
                    error: msg,
                  },
                  ...(prevCfg.syncHistory ?? []),
                ].slice(0, 8),
              },
            },
          };
        });
        onNotify(`日历同步失败：${msg}`);
        return null;
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [onNotify, onUpdateWorkspaceSilent]
  );

  // 1. Debounced auto-push when local synced events change
  useEffect(() => {
    if (!loaded || !isTauriRuntime() || !configured || !config.autoSync) {
      return;
    }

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

  // 2. Startup pull once shortly after launch when bidirectional sync is enabled
  useEffect(() => {
    if (
      !loaded ||
      !isTauriRuntime() ||
      !configured ||
      !config.autoSync ||
      !config.bidirectional ||
      initialStartupPullDoneRef.current
    ) {
      return;
    }
    initialStartupPullDoneRef.current = true;
    const timer = window.setTimeout(() => {
      void runSync({ silent: true });
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [loaded, configured, config.autoSync, config.bidirectional, runSync]);

  // 3. Periodic background pull & window-focus pull for bidirectional sync
  useEffect(() => {
    if (
      !loaded ||
      !isTauriRuntime() ||
      !configured ||
      !config.autoSync ||
      !config.bidirectional
    ) {
      return;
    }

    const onFocusOrVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Throttle focus pulls to at most once every 30s
      if (Date.now() - lastPullTimestampRef.current < 30_000) return;
      void runSync({ silent: true });
    };

    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);

    const intervalMins = config.pullIntervalMinutes ?? 3;
    let intervalId: number | undefined;
    if (intervalMins > 0) {
      intervalId = window.setInterval(() => {
        void runSync({ silent: true });
      }, Math.max(1, intervalMins) * 60_000);
    }

    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      if (intervalId !== undefined) window.clearInterval(intervalId);
    };
  }, [
    loaded,
    configured,
    config.autoSync,
    config.bidirectional,
    config.pullIntervalMinutes,
    runSync,
  ]);

  return {
    calendarSyncConfig: config,
    calendarSyncConfigured: configured,
    calendarSyncedCount: syncedEvents.length,
    calendarSyncing: syncing,
    syncCalendarNow: runSync,
  };
}
