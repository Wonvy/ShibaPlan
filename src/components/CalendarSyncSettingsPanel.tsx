import React, { useMemo, useState } from "react";
import {
  CalendarCheck2,
  CalendarPlus,
  Check,
  Cloud,
  CloudOff,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  CalendarSyncCompletedBehavior,
  CalendarSyncConfig,
  CalendarSyncProvider,
  WorkspaceData,
} from "../types";
import {
  CalDavCalendarInfo,
  collectCalendarSyncEvents,
  createCalDavCalendar,
  DEFAULT_ICLOUD_CALDAV_URL,
  exportEventsToIcs,
  getCalendarSyncConfig,
  isCalendarSyncConfigured,
  listCalDavCalendars,
} from "../lib/calendarSync";
import { isTauriRuntime } from "../lib/storage";
import { openExternalUrl } from "../lib/updater";
import { Button } from "./ui/button";
import { CustomSelect } from "./ui/custom-select";
import { Input } from "./ui/input";
import { Separator } from "./ui/separator";

interface CalendarSyncSettingsPanelProps {
  workspace: WorkspaceData;
  onUpdate: (next: WorkspaceData) => void;
  calendarSyncing: boolean;
  onSyncNow: (options?: {
    forceFull?: boolean;
    silent?: boolean;
    overrideConfig?: CalendarSyncConfig;
  }) => Promise<unknown>;
  onNotify: (msg: string) => void;
}

export const CalendarSyncSettingsPanel: React.FC<
  CalendarSyncSettingsPanelProps
> = ({ workspace, onUpdate, calendarSyncing, onSyncNow, onNotify }) => {
  const savedConfig = getCalendarSyncConfig(workspace);
  const inTauri = isTauriRuntime();

  const [provider, setProvider] = useState<CalendarSyncProvider>(
    savedConfig.provider
  );
  const [serverUrl, setServerUrl] = useState(
    savedConfig.serverUrl || DEFAULT_ICLOUD_CALDAV_URL
  );
  const [username, setUsername] = useState(savedConfig.username);
  const [password, setPassword] = useState(savedConfig.password);
  const [showPassword, setShowPassword] = useState(false);
  const [calendarUrl, setCalendarUrl] = useState(savedConfig.calendarUrl);
  const [calendarName, setCalendarName] = useState(savedConfig.calendarName);
  const [calendarHomeUrl, setCalendarHomeUrl] = useState<string>("");

  const [discoveredCalendars, setDiscoveredCalendars] = useState<
    CalDavCalendarInfo[]
  >([]);
  const [discovering, setDiscovering] = useState(false);
  const [creatingCal, setCreatingCal] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [savedFeedback, setSavedFeedback] = useState(false);

  const syncedEvents = useMemo(
    () => collectCalendarSyncEvents(workspace),
    [workspace]
  );

  const buildDraftConfig = (
    patch?: Partial<CalendarSyncConfig>
  ): CalendarSyncConfig => ({
    ...savedConfig,
    provider,
    serverUrl: serverUrl.trim() || DEFAULT_ICLOUD_CALDAV_URL,
    username: username.trim(),
    password,
    calendarUrl: calendarUrl.trim(),
    calendarName: calendarName.trim(),
    ...patch,
  });

  const commitConfig = (
    nextConfig: CalendarSyncConfig,
    noticeText?: string
  ) => {
    onUpdate({
      ...workspace,
      settings: {
        ...workspace.settings,
        calendarSync: nextConfig,
      },
    });
    if (noticeText) {
      onNotify(noticeText);
    }
  };

  const handleProviderSwitch = (nextProvider: CalendarSyncProvider) => {
    setProvider(nextProvider);
    setStatusMsg(null);
    if (nextProvider === "icloud") {
      setServerUrl(DEFAULT_ICLOUD_CALDAV_URL);
    }
  };

  const handleSaveCredentials = (e?: React.FormEvent) => {
    e?.preventDefault();
    const next = buildDraftConfig();
    commitConfig(next, "日历同步配置已保存");
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 1800);
  };

  const handleDiscoverCalendars = async () => {
    if (!inTauri) {
      setStatusMsg({ ok: false, text: "请在 ShibaPlan 桌面端连接 CalDAV" });
      return;
    }
    const cleanUrl = serverUrl.trim() || DEFAULT_ICLOUD_CALDAV_URL;
    if (!username.trim() || !password) {
      setStatusMsg({
        ok: false,
        text: "请先填写账号邮箱和 App 专用密码",
      });
      return;
    }

    setDiscovering(true);
    setStatusMsg(null);
    try {
      const res = await listCalDavCalendars(cleanUrl, username.trim(), password);
      setCalendarHomeUrl(res.calendarHomeUrl);
      setDiscoveredCalendars(res.calendars);

      // Auto-select existing "ShibaPlan" calendar if none selected yet
      let nextCalUrl = calendarUrl;
      let nextCalName = calendarName;
      if (!nextCalUrl && res.calendars.length > 0) {
        const shibaCal = res.calendars.find(
          (c) => c.displayName.toLowerCase() === "shibaplan"
        );
        if (shibaCal) {
          nextCalUrl = shibaCal.url;
          nextCalName = shibaCal.displayName;
          setCalendarUrl(nextCalUrl);
          setCalendarName(nextCalName);
        }
      }

      const nextCfg = buildDraftConfig({
        serverUrl: cleanUrl,
        calendarUrl: nextCalUrl,
        calendarName: nextCalName,
        enabled: nextCalUrl ? true : savedConfig.enabled,
      });
      commitConfig(nextCfg);

      setStatusMsg({
        ok: true,
        text:
          res.calendars.length > 0
            ? `连接成功，发现 ${res.calendars.length} 个日程日历。建议选择或新建专属「ShibaPlan」日历。`
            : "连接成功，但未发现现有日程日历，请点击「新建 ShibaPlan 日历」。",
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "连接 CalDAV 失败",
      });
    } finally {
      setDiscovering(false);
    }
  };

  const handleCreateDedicatedCalendar = async () => {
    if (!inTauri) return;
    const cleanUrl = serverUrl.trim() || DEFAULT_ICLOUD_CALDAV_URL;
    if (!username.trim() || !password) {
      setStatusMsg({ ok: false, text: "请先填写账号和 App 专用密码" });
      return;
    }
    setCreatingCal(true);
    setStatusMsg(null);
    try {
      const created = await createCalDavCalendar({
        serverUrl: cleanUrl,
        username: username.trim(),
        password,
        calendarHomeUrl: calendarHomeUrl || undefined,
        name: "ShibaPlan",
        color: workspace.settings.accentColor || "#5E6AD2",
      });

      setCalendarUrl(created.url);
      setCalendarName(created.displayName);
      setDiscoveredCalendars((prev) => {
        if (prev.some((c) => c.url === created.url)) return prev;
        return [created, ...prev];
      });

      const nextCfg = buildDraftConfig({
        serverUrl: cleanUrl,
        calendarUrl: created.url,
        calendarName: created.displayName,
        enabled: true,
      });
      commitConfig(nextCfg, `已关联专属日历「${created.displayName}」`);
      setStatusMsg({
        ok: true,
        text: `已创建并选中「${created.displayName}」专属日历，已自动开启同步。`,
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "创建专属日历失败",
      });
    } finally {
      setCreatingCal(false);
    }
  };

  const handleSelectCalendarUrl = (nextUrl: string) => {
    const matched = discoveredCalendars.find((c) => c.url === nextUrl);
    const nextName = matched?.displayName || calendarName || "ShibaPlan";
    setCalendarUrl(nextUrl);
    setCalendarName(nextName);
    commitConfig(
      buildDraftConfig({
        calendarUrl: nextUrl,
        calendarName: nextName,
        enabled: true,
      })
    );
  };

  const toggleColumnRule = (colId: string) => {
    const current = savedConfig.autoSyncColumnIds;
    const next = current.includes(colId)
      ? current.filter((id) => id !== colId)
      : [...current, colId];
    commitConfig(buildDraftConfig({ autoSyncColumnIds: next }));
  };

  const toggleProjectRule = (projectId: string) => {
    const current = savedConfig.autoSyncProjectIds;
    const next = current.includes(projectId)
      ? current.filter((id) => id !== projectId)
      : [...current, projectId];
    commitConfig(buildDraftConfig({ autoSyncProjectIds: next }));
  };

  const handleExportAllSelectedIcs = async () => {
    if (syncedEvents.length === 0) {
      onNotify("当前没有已勾选同步的日程，请先在「时间」视图中勾选需要同步的日程");
      return;
    }
    try {
      await exportEventsToIcs({
        events: syncedEvents,
        filename: "shibaplan-selected-events.ics",
        calendarName: calendarName || "ShibaPlan",
        openAfter: true,
        customDataDir: workspace.settings.customDataDir,
      });
      onNotify(`已导出 ${syncedEvents.length} 条日程到 .ics 文件`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "导出 .ics 失败");
    }
  };

  const draftConfig = buildDraftConfig();
  const canSyncNow = isCalendarSyncConfigured(draftConfig);

  const calendarSelectOptions = useMemo(() => {
    const opts = discoveredCalendars.map((c) => ({
      value: c.url,
      label: c.displayName,
    }));
    if (calendarUrl && !opts.some((o) => o.value === calendarUrl)) {
      opts.unshift({
        value: calendarUrl,
        label: calendarName || "已配置的日历",
      });
    }
    return opts;
  }, [discoveredCalendars, calendarUrl, calendarName]);

  const formattedLastSync = useMemo(() => {
    if (!savedConfig.lastSyncAt) return "";
    try {
      const dt = new Date(savedConfig.lastSyncAt);
      if (Number.isNaN(dt.getTime())) return savedConfig.lastSyncAt;
      return dt.toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return savedConfig.lastSyncAt;
    }
  }, [savedConfig.lastSyncAt]);

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-[15px] font-semibold text-foreground">
          系统日历同步（iCloud / CalDAV）
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          通过标准 CalDAV 将选中的日程实时推送至 iPhone / Mac / Windows
          系统日历，Windows 端无需安装 iCloud 软件
        </p>
      </div>

      {/* Live Status & Master Switch Card */}
      <div className="rounded-xl border border-border/70 bg-muted/40 p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                canSyncNow
                  ? "bg-emerald-500/15 text-emerald-500"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {canSyncNow ? (
                <Cloud className="h-4 w-4" />
              ) : (
                <CloudOff className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <span>
                  {canSyncNow
                    ? `已连接：${calendarName || "ShibaPlan"}`
                    : "尚未启用日历同步"}
                </span>
                <span className="rounded bg-primary/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary">
                  已选 {syncedEvents.length} 条
                </span>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {savedConfig.lastSyncError
                  ? `上次异常：${savedConfig.lastSyncError}`
                  : savedConfig.lastSyncSummary
                  ? `上次同步 ${formattedLastSync} · ${savedConfig.lastSyncSummary}`
                  : "配置账号并选择目标日历后，即可一键同步或自动后台同步"}
              </div>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={savedConfig.enabled}
            onClick={() =>
              commitConfig(buildDraftConfig({ enabled: !savedConfig.enabled }))
            }
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
              savedConfig.enabled ? "bg-primary" : "bg-muted-foreground/30"
            }`}
            title={savedConfig.enabled ? "关闭日历同步" : "开启日历同步"}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                savedConfig.enabled ? "translate-x-[18px]" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!canSyncNow || calendarSyncing || !inTauri}
            onClick={() => {
              commitConfig(draftConfig);
              void onSyncNow({ overrideConfig: draftConfig });
            }}
          >
            {calendarSyncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {calendarSyncing ? "同步中..." : "立即同步"}
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!canSyncNow || calendarSyncing || !inTauri}
            onClick={() => {
              commitConfig(draftConfig);
              void onSyncNow({
                forceFull: true,
                overrideConfig: draftConfig,
              });
            }}
            title="忽略本地缓存，重新推送所有已勾选日程"
          >
            强制全量同步
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void handleExportAllSelectedIcs()}
            title="将已勾选的日程导出为标准 .ics 文件并用系统日历打开"
          >
            <Download className="h-3.5 w-3.5" />
            导出 .ics ({syncedEvents.length})
          </Button>
        </div>
      </div>

      {/* Provider & Credentials Form */}
      <form onSubmit={handleSaveCredentials} className="space-y-3.5">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">
            日历服务商
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleProviderSwitch("icloud")}
              className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors ${
                provider === "icloud"
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border bg-surface hover:bg-accent/50 text-muted-foreground"
              }`}
            >
              <span className="text-xs font-semibold">iCloud 日历（推荐）</span>
              <span className="mt-0.5 text-[11px] opacity-80">
                iPhone / Mac / Windows 原生同步
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleProviderSwitch("custom")}
              className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors ${
                provider === "custom"
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border bg-surface hover:bg-accent/50 text-muted-foreground"
              }`}
            >
              <span className="text-xs font-semibold">自定义 CalDAV</span>
              <span className="mt-0.5 text-[11px] opacity-80">
                Nextcloud / 群晖 NAS / Radicale
              </span>
            </button>
          </div>
        </div>

        {provider === "icloud" && (
          <div className="rounded-lg border border-primary/20 bg-primary/[0.05] px-3 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                如何获取 iCloud「App 专用密码」？
              </span>
              <button
                type="button"
                onClick={() => {
                  openExternalUrl("https://account.apple.com").catch(() => {});
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
              >
                前往 Apple 账户
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
            <p>
              登录 Apple 账户 →「登录与安全」→「App 专用密码」→ 生成密码（如命名
              ShibaPlan）后填入下方。请勿填写 Apple ID 登录密码。
            </p>
          </div>
        )}

        {provider === "custom" && (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              CalDAV 服务器地址
            </label>
            <Input
              type="text"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://your-server/remote.php/dav"
              className="font-mono text-xs"
            />
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              {provider === "icloud" ? "Apple ID 邮箱" : "CalDAV 用户名"}
            </label>
            <Input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={
                provider === "icloud" ? "name@icloud.com" : "username"
              }
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              {provider === "icloud" ? "App 专用密码" : "密码 / Token"}
            </label>
            <div className="relative">
              <Input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  provider === "icloud" ? "xxxx-xxxx-xxxx-xxxx" : "输入密码"
                }
                className="pr-9 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                title={showPassword ? "隐藏密码" : "显示密码"}
              >
                {showPassword ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={discovering || !inTauri}
            onClick={() => void handleDiscoverCalendars()}
          >
            {discovering ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {discovering ? "连接中..." : "连接并读取日历列表"}
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={creatingCal || !inTauri}
            onClick={() => void handleCreateDedicatedCalendar()}
            title="在你的 iCloud / CalDAV 账号中创建独立的 ShibaPlan 日历，避免污染主日历"
          >
            {creatingCal ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CalendarPlus className="h-3.5 w-3.5" />
            )}
            一键新建 ShibaPlan 专属日历
          </Button>

          <Button type="submit" size="sm" variant="ghost" className="ml-auto">
            {savedFeedback ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                已保存
              </>
            ) : (
              "保存凭据"
            )}
          </Button>
        </div>

        {statusMsg && (
          <div
            className={`rounded-lg px-3 py-2 text-xs ${
              statusMsg.ok
                ? "bg-emerald-500/12 text-emerald-500"
                : "bg-destructive/12 text-destructive"
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {/* Target Calendar Picker */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">
            目标同步日历（强烈建议选择独立的 ShibaPlan 子日历）
          </label>
          {calendarSelectOptions.length > 0 ? (
            <CustomSelect
              value={calendarUrl}
              onChange={handleSelectCalendarUrl}
              options={calendarSelectOptions}
              placeholder="点击上方「连接并读取日历列表」获取..."
              className="h-9 w-full rounded-lg px-3 text-xs"
              ariaLabel="目标同步日历"
            />
          ) : (
            <div className="rounded-lg border border-dashed border-border/80 bg-surface/50 px-3 py-2 text-xs text-muted-foreground">
              尚未选择目标日历。填写账号和密码后，点击「连接并读取日历列表」或「一键新建
              ShibaPlan 专属日历」。
            </div>
          )}
        </div>
      </form>

      <Separator />

      {/* Selective Sync Rules */}
      <div className="space-y-3.5">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <CalendarCheck2 className="h-3.5 w-3.5 text-primary" />
            按需选择同步范围（默认不同步全部项目）
          </div>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            默认仅同步你在「时间」视图或任务弹窗中手动点亮「同步到日历」的日程。如需对某些列或项目自动开启，可在下方按需勾选（单条日程依然可随时排除）。
          </p>
        </div>

        {workspace.columns.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-medium text-muted-foreground">
              可选：自动同步以下看板列中的排期任务
            </div>
            <div className="flex flex-wrap gap-1.5">
              {workspace.columns.map((col) => {
                const active = savedConfig.autoSyncColumnIds.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => toggleColumnRule(col.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                      active
                        ? "border-primary bg-primary/12 text-foreground font-medium"
                        : "border-border bg-surface text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: col.color }}
                    />
                    <span>{col.title}</span>
                    {active && <Check className="h-3 w-3 text-primary" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {workspace.projects.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-medium text-muted-foreground">
              可选：自动同步以下项目中的排期任务
            </div>
            <div className="flex flex-wrap gap-1.5">
              {workspace.projects.map((proj) => {
                const active = savedConfig.autoSyncProjectIds.includes(proj.id);
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => toggleProjectRule(proj.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                      active
                        ? "border-primary bg-primary/12 text-foreground font-medium"
                        : "border-border bg-surface text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: proj.color }}
                    />
                    <span>{proj.name}</span>
                    {active && <Check className="h-3 w-3 text-primary" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <label className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-surface/60 px-3 py-2 cursor-pointer">
          <div>
            <div className="text-xs font-medium text-foreground">
              自动同步所有「到期备忘」
            </div>
            <div className="text-[11px] text-muted-foreground">
              关闭时仅同步你在时间视图中手动勾选的到期备忘
            </div>
          </div>
          <input
            type="checkbox"
            checked={savedConfig.autoSyncExpiringMemos}
            onChange={(e) =>
              commitConfig(
                buildDraftConfig({ autoSyncExpiringMemos: e.target.checked })
              )
            }
            className="h-4 w-4 accent-primary"
          />
        </label>
      </div>

      <Separator />

      {/* Sync Behavior & Reminders */}
      <div className="space-y-3">
        <div className="text-xs font-semibold text-foreground">
          同步行为与提醒设置
        </div>

        <label className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-surface/60 px-3 py-2 cursor-pointer">
          <div>
            <div className="text-xs font-medium text-foreground">
              开启双向同步（iPhone / Mac / iCloud ⇄ ShibaPlan）
            </div>
            <div className="text-[11px] text-muted-foreground">
              在 iPhone、Mac 或网页版「{calendarName || "ShibaPlan"}
              」日历中新建、改期或删除的日程会自动同步回 ShibaPlan
            </div>
          </div>
          <input
            type="checkbox"
            checked={savedConfig.bidirectional}
            onChange={(e) =>
              commitConfig(
                buildDraftConfig({ bidirectional: e.target.checked })
              )
            }
            className="h-4 w-4 accent-primary"
          />
        </label>

        {savedConfig.bidirectional && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11.5px] font-medium text-muted-foreground">
                外部新建日程放入看板列
              </label>
              <CustomSelect
                value={savedConfig.importColumnId || "__auto__"}
                onChange={(v) =>
                  commitConfig(
                    buildDraftConfig({
                      importColumnId: v === "__auto__" ? "" : v,
                    })
                  )
                }
                options={[
                  { value: "__auto__", label: "自动（优先「日程」列或首列）" },
                  ...workspace.columns.map((col) => ({
                    value: col.id,
                    label: col.title,
                  })),
                ]}
                className="h-8 w-full rounded-lg px-2.5 text-xs"
                ariaLabel="外部新建日程放入看板列"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11.5px] font-medium text-muted-foreground">
                后台自动拉取频率（切回窗口也会自动拉取）
              </label>
              <CustomSelect
                value={String(savedConfig.pullIntervalMinutes)}
                onChange={(v) =>
                  commitConfig(
                    buildDraftConfig({ pullIntervalMinutes: Number(v) })
                  )
                }
                options={[
                  { value: "0", label: "仅手动与切回窗口时" },
                  { value: "1", label: "每 1 分钟" },
                  { value: "3", label: "每 3 分钟（推荐）" },
                  { value: "5", label: "每 5 分钟" },
                  { value: "15", label: "每 15 分钟" },
                ]}
                className="h-8 w-full rounded-lg px-2.5 text-xs"
                ariaLabel="后台自动拉取频率"
              />
            </div>
          </div>
        )}

        <label className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-surface/60 px-3 py-2 cursor-pointer">
          <div>
            <div className="text-xs font-medium text-foreground">
              日程变动时自动后台同步
            </div>
            <div className="text-[11px] text-muted-foreground">
              修改已勾选日程的时间、标题或勾选状态后约 2.5 秒自动增量推送
            </div>
          </div>
          <input
            type="checkbox"
            checked={savedConfig.autoSync}
            onChange={(e) =>
              commitConfig(buildDraftConfig({ autoSync: e.target.checked }))
            }
            className="h-4 w-4 accent-primary"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11.5px] font-medium text-muted-foreground">
              时段日程提醒
            </label>
            <CustomSelect
              value={String(savedConfig.reminderMinutes)}
              onChange={(v) =>
                commitConfig(
                  buildDraftConfig({ reminderMinutes: Number(v) })
                )
              }
              options={[
                { value: "-1", label: "不提醒" },
                { value: "0", label: "开始时准时提醒" },
                { value: "5", label: "提前 5 分钟" },
                { value: "15", label: "提前 15 分钟" },
                { value: "30", label: "提前 30 分钟" },
                { value: "60", label: "提前 1 小时" },
              ]}
              className="h-8 w-full rounded-lg px-2.5 text-xs"
              ariaLabel="时段日程提醒"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11.5px] font-medium text-muted-foreground">
              全天日程提醒
            </label>
            <CustomSelect
              value={String(savedConfig.allDayReminderHour)}
              onChange={(v) =>
                commitConfig(
                  buildDraftConfig({ allDayReminderHour: Number(v) })
                )
              }
              options={[
                { value: "-1", label: "不提醒" },
                { value: "8", label: "当天 08:00" },
                { value: "9", label: "当天 09:00" },
                { value: "10", label: "当天 10:00" },
              ]}
              className="h-8 w-full rounded-lg px-2.5 text-xs"
              ariaLabel="全天日程提醒"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11.5px] font-medium text-muted-foreground">
              任务完成后
            </label>
            <CustomSelect
              value={savedConfig.completedBehavior}
              onChange={(v) =>
                commitConfig(
                  buildDraftConfig({
                    completedBehavior: v as CalendarSyncCompletedBehavior,
                  })
                )
              }
              options={[
                { value: "mark_done", label: "保留并标 ✓" },
                { value: "remove", label: "从日历移除" },
                { value: "keep", label: "保持原样" },
              ]}
              className="h-8 w-full rounded-lg px-2.5 text-xs"
              ariaLabel="任务完成后处理方式"
            />
          </div>
        </div>
      </div>

      {/* Recent Sync History */}
      {(savedConfig.syncHistory?.length ?? 0) > 0 && (
        <>
          <Separator />
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                最近同步记录
              </span>
              <button
                type="button"
                onClick={() =>
                  commitConfig(buildDraftConfig({ syncHistory: [] }))
                }
                className="text-[11px] text-muted-foreground hover:text-foreground"
              >
                清空记录
              </button>
            </div>
            <div className="space-y-1 rounded-lg border border-border/70 bg-surface/50 p-2">
              {savedConfig.syncHistory!.slice(0, 8).map((entry, idx) => {
                let timeLabel = entry.syncedAt;
                try {
                  const dt = new Date(entry.syncedAt);
                  if (!Number.isNaN(dt.getTime())) {
                    timeLabel = dt.toLocaleString("zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    });
                  }
                } catch {
                  // keep raw
                }
                return (
                  <div
                    key={`${entry.syncedAt}-${idx}`}
                    className="flex items-start justify-between gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-accent/40"
                  >
                    <div className="flex items-start gap-1.5 min-w-0">
                      <span
                        className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                          entry.ok ? "bg-emerald-500" : "bg-destructive"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-foreground">
                          {entry.summary}
                        </div>
                        {entry.error && (
                          <div className="truncate text-destructive">
                            {entry.error}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                      {timeLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
