import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  BookOpen,
  Bot,
  CalendarCheck2,
  Check,
  Copy,
  DatabaseBackup,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderArchive,
  FolderOpen,
  FolderSearch,
  Info,
  Languages,
  Loader2,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import {
  AIProviderProfile,
  CalendarSyncConfig,
  ProjectArchiveDir,
  ProjectDateMode,
  ThemeMode,
  WorkspaceData,
} from "../types";
import { CalendarSyncSettingsPanel } from "./CalendarSyncSettingsPanel";
import {
  getCalendarSyncConfig,
  isCalendarSyncConfigured,
} from "../lib/calendarSync";
import {
  AI_PROVIDER_PRESETS,
  detectProviderFromApiKey,
  fetchAvailableModels,
  getProviderIdForUrl,
  resolveEffectiveAIConfig,
  testAIConnection,
} from "../lib/ai";
import { pickArchiveFolder } from "../lib/archive";
import { ACCENT_COLOR_PRESETS, normalizeHex } from "../lib/theme";
import {
  clearAppLogs,
  getLogFilePath,
  readAppLogs,
} from "../lib/logger";
import {
  isTauriRuntime,
  listWorkspaceSnapshots,
  openPathInOs,
  restoreWorkspaceSnapshot,
  uid,
  WorkspaceSnapshotInfo,
} from "../lib/storage";
import { UpdateCheckResult } from "../lib/updater";
import {
  ONLINE_DOCS_BASE_URL,
  openOfflineDocs,
  openOnlineDocs,
} from "../lib/docs";
import { useI18n } from "../lib/i18n";
import { Button } from "./ui/button";
import { CustomSelect } from "./ui/custom-select";
import { Input } from "./ui/input";
import { Separator } from "./ui/separator";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";

export type SettingsTabId =
  | "appearance"
  | "projects"
  | "calendar"
  | "ai"
  | "data"
  | "logs"
  | "about";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: SettingsTabId;
  workspace: WorkspaceData;
  onUpdate: (next: WorkspaceData) => void;
  defaultDir: string;
  appVersion: string;
  updateInfo: UpdateCheckResult | null;
  checkingUpdate: boolean;
  onCheckUpdate: () => void;
  onOpenUpdateDialog: () => void;
  onExportBackup: () => void;
  onImportBackup: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onNotify: (msg: string) => void;
  calendarSyncing?: boolean;
  onSyncCalendarNow?: (options?: {
    forceFull?: boolean;
    silent?: boolean;
    overrideConfig?: CalendarSyncConfig;
  }) => Promise<unknown>;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  open,
  onOpenChange,
  initialTab = "appearance",
  workspace,
  onUpdate,
  defaultDir,
  appVersion,
  updateInfo,
  checkingUpdate,
  onCheckUpdate,
  onOpenUpdateDialog,
  onExportBackup,
  onImportBackup,
  onNotify,
  calendarSyncing = false,
  onSyncCalendarNow,
}) => {
  const {
    t,
    locale,
    setLocale,
    availableLocales,
    exportCurrentLocale,
    importLocaleFile,
    removeCustomLocale,
  } = useI18n();

  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);

  // Appearance state
  const currentTheme: ThemeMode = workspace.settings.theme || "dark";
  const paperGrain = workspace.settings.paperGrain ?? true;
  const riverAtmosphere = workspace.settings.riverAtmosphere ?? true;
  const currentAccent = workspace.settings.accentColor || "";
  const [hexInput, setHexInput] = useState(currentAccent || "#5e6ad2");

  // AI form state (each platform keeps its own independent API Key & model)
  const initialBaseUrl =
    workspace.settings.ai?.baseUrl ?? "https://open.bigmodel.cn/api/paas/v4";
  const initialProviderId =
    workspace.settings.ai?.providerId || getProviderIdForUrl(initialBaseUrl);
  const [aiProviderId, setAiProviderId] = useState<string>(initialProviderId);
  const [aiProfiles, setAiProfiles] = useState<
    Record<string, AIProviderProfile>
  >(() => {
    const saved = { ...(workspace.settings.ai?.profiles ?? {}) };
    if (!saved[initialProviderId]) {
      saved[initialProviderId] = {
        baseUrl: initialBaseUrl,
        apiKey: workspace.settings.ai?.apiKey ?? "",
        model: workspace.settings.ai?.model ?? "glm-4-flash",
      };
    }
    return saved;
  });
  const [aiBaseUrl, setAiBaseUrl] = useState(initialBaseUrl);
  const [aiApiKey, setAiApiKey] = useState(workspace.settings.ai?.apiKey ?? "");
  const [aiModel, setAiModel] = useState(
    workspace.settings.ai?.model ?? "glm-4-flash"
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [aiSaved, setAiSaved] = useState(false);

  // Auto-fetched models & dropdown state
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelFetchError, setModelFetchError] = useState<string | null>(null);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [autoDetectedNotice, setAutoDetectedNotice] = useState<string | null>(
    null
  );

  // Data & Language state
  const [dirInput, setDirInput] = useState(workspace.settings.customDataDir);
  const [dirSaved, setDirSaved] = useState(false);
  const [langNotice, setLangNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [snapshots, setSnapshots] = useState<WorkspaceSnapshotInfo[]>([]);

  useEffect(() => {
    if (open && activeTab === "data" && isTauriRuntime()) {
      listWorkspaceSnapshots(workspace.settings.customDataDir).then(
        setSnapshots
      );
    }
  }, [open, activeTab, workspace.settings.customDataDir]);

  // Project Archive Folders state
  const archiveDirs = workspace.settings.projectArchiveDirs ?? [];
  const projectDateMode: ProjectDateMode =
    workspace.settings.projectDateMode ?? "name_first";
  const [newProjectDir, setNewProjectDir] = useState("");
  const [newProjectLabel, setNewProjectLabel] = useState("");

  const setProjectDateMode = (mode: ProjectDateMode) => {
    onUpdate({
      ...workspace,
      settings: {
        ...workspace.settings,
        projectDateMode: mode,
      },
    });
  };

  const getArchiveFolderLabel = (dir: ProjectArchiveDir) => {
    if (dir.label?.trim()) return dir.label.trim();
    const clean = dir.path.replace(/[\\/]+$/, "");
    const parts = clean.split(/[\\/]/);
    return parts[parts.length - 1] || clean;
  };

  const addProjectArchiveDir = (rawPath: string, alias?: string) => {
    const cleanPath = rawPath.trim().replace(/^"|"$/g, "");
    if (!cleanPath) return;
    if (
      archiveDirs.some(
        (d) => d.path.trim().toLowerCase() === cleanPath.toLowerCase()
      )
    ) {
      onNotify("该文件夹已在项目索引列表中");
      return;
    }
    const nextDir: ProjectArchiveDir = {
      id: uid("arch"),
      path: cleanPath,
      label: alias?.trim() || undefined,
      enabled: true,
    };
    onUpdate({
      ...workspace,
      settings: {
        ...workspace.settings,
        projectArchiveDirs: [...archiveDirs, nextDir],
      },
    });
    setNewProjectDir("");
    setNewProjectLabel("");
    onNotify("已添加项目目录，将自动建立索引并缓存");
  };

  const handlePickProjectFolder = async () => {
    try {
      const picked = await pickArchiveFolder();
      if (picked) {
        addProjectArchiveDir(picked, newProjectLabel);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "选择文件夹失败");
    }
  };

  const handleToggleProjectDir = (id: string) => {
    onUpdate({
      ...workspace,
      settings: {
        ...workspace.settings,
        projectArchiveDirs: archiveDirs.map((d) =>
          d.id === id ? { ...d, enabled: d.enabled === false } : d
        ),
      },
    });
  };

  const handleRemoveProjectDir = (id: string) => {
    onUpdate({
      ...workspace,
      settings: {
        ...workspace.settings,
        projectArchiveDirs: archiveDirs.filter((d) => d.id !== id),
      },
    });
  };

  // Logs tab state
  const [logText, setLogText] = useState("");
  const [logPath, setLogPath] = useState<string | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [errorsOnly, setErrorsOnly] = useState(false);

  const loadLogs = async () => {
    setLogLoading(true);
    try {
      const [content, path] = await Promise.all([
        readAppLogs(workspace.settings.customDataDir, 400),
        getLogFilePath(workspace.settings.customDataDir),
      ]);
      setLogText(content);
      setLogPath(path);
    } finally {
      setLogLoading(false);
    }
  };

  useEffect(() => {
    if (open && activeTab === "logs") {
      loadLogs();
    }
  }, [open, activeTab]);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    setDirInput(workspace.settings.customDataDir);
    const nextUrl =
      workspace.settings.ai?.baseUrl ?? "https://open.bigmodel.cn/api/paas/v4";
    const nextKey = workspace.settings.ai?.apiKey ?? "";
    const nextModel = workspace.settings.ai?.model ?? "glm-4-flash";
    const nextId =
      workspace.settings.ai?.providerId || getProviderIdForUrl(nextUrl);
    setAiProviderId(nextId);
    setAiBaseUrl(nextUrl);
    setAiApiKey(nextKey);
    setAiModel(nextModel);
    setAiProfiles(() => {
      const merged = { ...(workspace.settings.ai?.profiles ?? {}) };
      merged[nextId] = {
        baseUrl: nextUrl,
        apiKey: nextKey,
        model: nextModel,
      };
      return merged;
    });
    setHexInput(workspace.settings.accentColor || "#5e6ad2");
  }, [workspace.settings]);

  const setTheme = (theme: ThemeMode) => {
    onUpdate({
      ...workspace,
      settings: { ...workspace.settings, theme },
    });
  };

  const togglePaperGrain = () => {
    onUpdate({
      ...workspace,
      settings: { ...workspace.settings, paperGrain: !paperGrain },
    });
  };

  const toggleRiverAtmosphere = () => {
    onUpdate({
      ...workspace,
      settings: { ...workspace.settings, riverAtmosphere: !riverAtmosphere },
    });
  };

  const setAccentColor = (hex: string) => {
    const clean = hex ? normalizeHex(hex) ?? "" : "";
    onUpdate({
      ...workspace,
      settings: { ...workspace.settings, accentColor: clean || undefined },
    });
    if (clean) setHexInput(clean);
  };

  const handleProviderChange = (nextId: string) => {
    // Save current platform's credentials before switching
    const nextProfiles: Record<string, AIProviderProfile> = {
      ...aiProfiles,
      [aiProviderId]: {
        baseUrl: aiBaseUrl.trim(),
        apiKey: aiApiKey.trim(),
        model: aiModel.trim(),
      },
    };
    const preset = AI_PROVIDER_PRESETS.find((p) => p.id === nextId);
    const saved = nextProfiles[nextId];

    setAiProfiles(nextProfiles);
    setAiProviderId(nextId);
    setAiBaseUrl(saved?.baseUrl || preset?.baseUrl || "");
    setAiApiKey(saved?.apiKey || "");
    setAiModel(saved?.model || preset?.defaultModel || "");
    setFetchedModels([]);
    setModelFetchError(null);
    setAiTestMsg(null);
    setCustomModelMode(false);
    setAutoDetectedNotice(null);
  };

  const handleApiKeyChange = (nextKey: string) => {
    const detected = detectProviderFromApiKey(nextKey);
    if (detected && detected.id !== aiProviderId) {
      // Preserve old platform's existing key, switch cleanly to detected platform
      const existingTarget = aiProfiles[detected.id];
      const nextModel = existingTarget?.model || detected.defaultModel;
      setAiProfiles((prev) => ({
        ...prev,
        [aiProviderId]: {
          baseUrl: aiBaseUrl.trim(),
          apiKey: aiApiKey.trim(),
          model: aiModel.trim(),
        },
        [detected.id]: {
          baseUrl: detected.baseUrl,
          apiKey: nextKey.trim(),
          model: nextModel,
        },
      }));
      setAiProviderId(detected.id);
      setAiBaseUrl(detected.baseUrl);
      setAiApiKey(nextKey);
      setAiModel(nextModel);
      setFetchedModels([]);
      setModelFetchError(null);
      setAiTestMsg(null);
      setCustomModelMode(false);
      setAutoDetectedNotice(`已根据 Key 格式自动切换至 ${detected.label}`);
      return;
    }

    setAiApiKey(nextKey);
    setAiProfiles((prev) => ({
      ...prev,
      [aiProviderId]: {
        baseUrl: aiBaseUrl.trim(),
        apiKey: nextKey.trim(),
        model: aiModel.trim(),
      },
    }));
    if (!nextKey.trim()) {
      setAutoDetectedNotice(null);
    }
  };

  const buildResolvedAiPayload = () => {
    const resolved = resolveEffectiveAIConfig({
      providerId: aiProviderId,
      baseUrl: aiBaseUrl,
      apiKey: aiApiKey,
      model: aiModel,
    });
    const finalId = resolved.providerId || getProviderIdForUrl(resolved.baseUrl);
    const nextProfiles: Record<string, AIProviderProfile> = {
      ...aiProfiles,
      [finalId]: {
        baseUrl: resolved.baseUrl,
        apiKey: resolved.apiKey,
        model: resolved.model,
      },
    };
    return {
      ...resolved,
      providerId: finalId,
      profiles: nextProfiles,
    };
  };

  const handleSaveAI = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = buildResolvedAiPayload();
    setAiProviderId(payload.providerId);
    setAiBaseUrl(payload.baseUrl);
    setAiModel(payload.model);
    setAiProfiles(payload.profiles);
    onUpdate({
      ...workspace,
      settings: {
        ...workspace.settings,
        ai: payload,
      },
    });
    setAiSaved(true);
    onNotify("AI 配置已保存");
    setTimeout(() => setAiSaved(false), 1800);
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setModelFetchError(null);
    setAiTestMsg(null);
    try {
      const payload = buildResolvedAiPayload();
      if (payload.baseUrl && payload.baseUrl !== aiBaseUrl.trim()) {
        setAiBaseUrl(payload.baseUrl);
        setAiProviderId(payload.providerId);
      }
      const models = await fetchAvailableModels({
        baseUrl: payload.baseUrl,
        apiKey: payload.apiKey,
      });
      setFetchedModels(models);
      setCustomModelMode(false);
      if (models.length > 0 && (!aiModel.trim() || !models.includes(aiModel.trim()))) {
        setAiModel(models[0]);
      }
      onNotify(`已获取 ${models.length} 个可用模型`);
    } catch (err) {
      setModelFetchError(
        err instanceof Error ? err.message : "自动获取模型失败"
      );
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestAI = async () => {
    setAiTesting(true);
    setAiTestMsg(null);
    try {
      const nextAi = buildResolvedAiPayload();
      setAiProviderId(nextAi.providerId);
      setAiBaseUrl(nextAi.baseUrl);
      setAiModel(nextAi.model);
      setAiProfiles(nextAi.profiles);
      await testAIConnection(nextAi);
      onUpdate({
        ...workspace,
        settings: {
          ...workspace.settings,
          ai: nextAi,
        },
      });
      setAiTestMsg({ ok: true, text: "连接成功，已自动保存配置" });
    } catch (err) {
      setAiTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : "连接测试失败",
      });
    } finally {
      setAiTesting(false);
    }
  };

  const handleSaveDir = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdate({
      ...workspace,
      settings: {
        ...workspace.settings,
        customDataDir: dirInput.trim(),
      },
    });
    setDirSaved(true);
    onNotify("同步目录已保存");
    setTimeout(() => setDirSaved(false), 1800);
  };

  const handleImportLang = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await importLocaleFile(file);
    setLangNotice({
      ok: res.ok,
      text: res.message,
    });
    e.target.value = "";
    setTimeout(() => setLangNotice(null), 3500);
  };

  const matchedProvider = useMemo(() => {
    const normalized = aiBaseUrl.trim().replace(/\/+$/, "");
    return AI_PROVIDER_PRESETS.find((p) => p.baseUrl === normalized) ?? null;
  }, [aiBaseUrl]);

  const modelDropdownOptions = useMemo(() => {
    const source =
      fetchedModels.length > 0
        ? fetchedModels
        : matchedProvider?.models ?? [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const m of source) {
      const clean = m.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
      }
    }
    return list;
  }, [fetchedModels, matchedProvider]);

  const tabs: {
    id: SettingsTabId;
    label: string;
    icon: React.ReactNode;
    badge?: boolean;
  }[] = [
    {
      id: "appearance",
      label: "外观与主题",
      icon: <Palette className="h-3.5 w-3.5" />,
    },
    {
      id: "projects",
      label: "项目目录",
      icon: <FolderArchive className="h-3.5 w-3.5" />,
    },
    {
      id: "calendar",
      label: "日历同步",
      icon: <CalendarCheck2 className="h-3.5 w-3.5" />,
      badge: isCalendarSyncConfigured(getCalendarSyncConfig(workspace)),
    },
    {
      id: "ai",
      label: "AI 模型",
      icon: <Bot className="h-3.5 w-3.5" />,
    },
    {
      id: "data",
      label: "语言与数据",
      icon: <DatabaseBackup className="h-3.5 w-3.5" />,
    },
    {
      id: "logs",
      label: "错误日志",
      icon: <ScrollText className="h-3.5 w-3.5" />,
    },
    {
      id: "about",
      label: "关于与更新",
      icon: <Info className="h-3.5 w-3.5" />,
      badge: Boolean(updateInfo?.hasUpdate),
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl p-0 overflow-hidden">
        <div className="flex flex-col sm:flex-row h-[540px] max-h-[84vh]">
          {/* Left Tab Navigation (Desktop) / Top Tab Strip (Mobile) */}
          <aside className="shrink-0 sm:w-44 border-b sm:border-b-0 sm:border-r border-border bg-surface/60 p-3 sm:p-3.5 flex flex-col gap-3">
            <DialogHeader className="px-1.5 pt-0.5 text-left">
              <DialogTitle className="text-[14px] font-semibold tracking-[-0.01em]">
                {t("settings.title")}
              </DialogTitle>
            </DialogHeader>

            <nav className="flex sm:flex-col gap-0.5 overflow-x-auto no-scrollbar">
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-[12.5px] transition-colors ${
                      active
                        ? "bg-accent text-foreground font-medium"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    }`}
                  >
                    {tab.icon}
                    <span className="truncate">{tab.label}</span>
                    {tab.badge && (
                      <span className="ml-auto h-1.5 w-1.5 rounded-full bg-primary" />
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="mt-auto hidden sm:block px-2 pt-2 text-[11px] font-mono text-muted-foreground/75">
              ShibaPlan v{appVersion}
            </div>
          </aside>

          {/* Right Scrollable Content Pane */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-6">
            {/* TAB 1: APPEARANCE & CUSTOM ACCENT COLOR */}
            {activeTab === "appearance" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-[15px] font-semibold text-foreground">
                    外观与主题
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    切换背景风格、自定义全局强调色与纸张纹理
                  </p>
                </div>

                {/* Theme Mode */}
                <div className="space-y-2.5">
                  <div className="text-xs font-medium text-foreground">
                    {t("settings.themeLabel")}
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        {
                          id: "dark",
                          icon: <Moon className="h-4 w-4" />,
                          desc: "深邃暗色",
                        },
                        {
                          id: "light",
                          icon: <Sun className="h-4 w-4" />,
                          desc: "极简浅白",
                        },
                        {
                          id: "paper",
                          icon: <BookOpen className="h-4 w-4" />,
                          desc: "温暖纸感",
                        },
                      ] as const
                    ).map((item) => {
                      const active = currentTheme === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setTheme(item.id)}
                          className={`flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors ${
                            active
                              ? "border-primary/60 bg-primary/10 text-foreground"
                              : "border-border bg-card text-secondary-foreground hover:border-foreground/15 hover:bg-accent/60"
                          }`}
                        >
                          <div className="flex w-full items-center justify-between">
                            <span className={active ? "text-primary" : "text-muted-foreground"}>
                              {item.icon}
                            </span>
                            {active && <Check className="h-3.5 w-3.5 text-primary" />}
                          </div>
                          <div className="text-xs font-medium text-foreground">
                            {t(`theme.${item.id}`)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {item.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Separator />

                {/* Custom Accent Color */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        主题强调色
                      </div>
                      <div className="text-xs text-muted-foreground">
                        选择预设色板或自由拾取任意 HEX 颜色，实时生效
                      </div>
                    </div>
                    {currentAccent && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setAccentColor("")}
                        className="h-7 px-2 text-xs"
                      >
                        <RotateCcw className="h-3 w-3" />
                        恢复默认
                      </Button>
                    )}
                  </div>

                  {/* Curated Swatches */}
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {ACCENT_COLOR_PRESETS.map((preset) => {
                      const isSelected =
                        (preset.hex === "" && !currentAccent) ||
                        (preset.hex !== "" &&
                          currentAccent.toLowerCase() ===
                            preset.hex.toLowerCase());
                      const swatchColor = preset.hex || "#5e6ad2";
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setAccentColor(preset.hex)}
                          className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                            isSelected
                              ? "bg-accent text-foreground font-medium shadow-sm"
                              : "bg-muted/50 text-muted-foreground hover:bg-accent hover:text-foreground"
                          }`}
                        >
                          <span
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full shadow-inner"
                            style={{ backgroundColor: swatchColor }}
                          >
                            {isSelected && (
                              <Check className="h-2.5 w-2.5 text-white drop-shadow" />
                            )}
                          </span>
                          <span className="truncate">{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom Color Picker + Hex Input */}
                  <div className="flex items-center gap-2.5 rounded-xl bg-muted/50 p-2.5">
                    <label
                      className="relative flex h-8 w-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg shadow-sm"
                      style={{
                        backgroundColor:
                          normalizeHex(hexInput) || currentAccent || "#5e6ad2",
                      }}
                      title="点击拾取自定义颜色"
                    >
                      <input
                        type="color"
                        value={
                          normalizeHex(hexInput) || currentAccent || "#f59e0b"
                        }
                        onChange={(e) => {
                          setHexInput(e.target.value);
                          setAccentColor(e.target.value);
                        }}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                    </label>
                    <div className="flex-1">
                      <Input
                        type="text"
                        value={hexInput}
                        onChange={(e) => {
                          const v = e.target.value;
                          setHexInput(v);
                          const valid = normalizeHex(v);
                          if (valid) setAccentColor(valid);
                        }}
                        placeholder="#f59e0b"
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <span className="hidden sm:inline text-xs text-muted-foreground pr-1">
                      自定义取色器
                    </span>
                  </div>
                </div>

                <Separator />

                {/* Tactile Fine Paper Grain Switch */}
                <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3.5 py-3">
                  <div>
                    <div className="text-xs font-medium text-foreground">
                      细微纸张颗粒质感
                    </div>
                    <div className="text-xs text-muted-foreground">
                      在深色、浅色与纸张主题下叠加柔和哑光纤维颗粒
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={paperGrain}
                    onClick={togglePaperGrain}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      paperGrain ? "bg-primary" : "bg-input"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-background shadow transition-transform ${
                        paperGrain ? "translate-x-4" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                {/* Idea River 24h & Weather Atmosphere Switch */}
                <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3.5 py-3">
                  <div>
                    <div className="text-xs font-medium text-foreground">
                      灵感流 24 小时与天气氛围主题
                    </div>
                    <div className="text-xs text-muted-foreground">
                      按发布时间呈现 24 种天色，并自动获取天气叠加雨/雪/雾/星空动态质感
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={riverAtmosphere}
                    onClick={toggleRiverAtmosphere}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      riverAtmosphere ? "bg-primary" : "bg-input"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-background shadow transition-transform ${
                        riverAtmosphere ? "translate-x-4" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            {/* TAB 2: PROJECT ARCHIVE FOLDERS */}
            {activeTab === "projects" && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-[15px] font-semibold text-foreground">
                    项目归档目录
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    支持添加多个过往项目文件夹，自动识别多种日期格式、提取缩略图并本地持久化缓存
                  </p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addProjectArchiveDir(newProjectDir, newProjectLabel);
                  }}
                  className="space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      type="text"
                      value={newProjectDir}
                      onChange={(e) => setNewProjectDir(e.target.value)}
                      placeholder="文件夹绝对路径，如 W:\#完成项目"
                      className="flex-1 font-mono"
                    />
                    {isTauriRuntime() && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handlePickProjectFolder}
                        className="h-9 shrink-0 px-3"
                      >
                        <FolderSearch className="h-3.5 w-3.5" />
                        选择文件夹
                      </Button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <Input
                      type="text"
                      value={newProjectLabel}
                      onChange={(e) => setNewProjectLabel(e.target.value)}
                      placeholder="显示别名（可选，如：完成项目库）"
                      className="flex-1"
                    />
                    <Button type="submit" size="sm" className="h-9 shrink-0 px-3.5">
                      <Plus className="h-3.5 w-3.5" />
                      添加目录
                    </Button>
                  </div>
                </form>

                <Separator />

                {/* Real Date Detection Mode */}
                <div className="space-y-2.5">
                  <div>
                    <div className="text-[13px] font-medium text-foreground">
                      项目真实日期识别策略
                    </div>
                    <div className="text-xs text-muted-foreground">
                      对项目内设计稿与交付文件按月份加权聚类，避开旧模板与偶发误改干扰，精准还原完成日期
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        {
                          id: "name_first",
                          title: "智能识别（推荐）",
                          desc: "优先目录日期，无日期时按内部文件聚类推断",
                        },
                        {
                          id: "files_first",
                          title: "优先真实文件日期",
                          desc: "始终以项目内多文件修改聚类日期为准",
                        },
                        {
                          id: "name_only",
                          title: "仅按目录命名",
                          desc: "只读取文件夹名与上级年月",
                        },
                      ] as const
                    ).map((opt) => {
                      const active = projectDateMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setProjectDateMode(opt.id)}
                          className={`flex flex-col items-start gap-1 rounded-xl p-2.5 text-left transition-colors ${
                            active
                              ? "bg-primary text-primary-foreground shadow-sm"
                              : "bg-muted/50 text-foreground hover:bg-accent"
                          }`}
                        >
                          <div className="flex w-full items-center justify-between text-xs font-medium">
                            <span>{opt.title}</span>
                            {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                          </div>
                          <div
                            className={`text-xs leading-snug ${
                              active
                                ? "text-primary-foreground/80"
                                : "text-muted-foreground"
                            }`}
                          >
                            {opt.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Separator />

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">
                      已添加的文件夹 ({archiveDirs.length})
                    </span>
                    <span className="text-muted-foreground">
                      支持单独启用或停用
                    </span>
                  </div>

                  {archiveDirs.length === 0 ? (
                    <div className="rounded-xl bg-muted/50 px-4 py-8 text-center text-xs text-muted-foreground space-y-2">
                      <div>暂未添加任何项目归档文件夹</div>
                      <div>
                        点击上方“选择文件夹”或粘贴本地路径，即可自动建立 Everything 级索引
                      </div>
                    </div>
                  ) : (
                    <div className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
                      {archiveDirs.map((dir) => {
                        const enabled = dir.enabled !== false;
                        return (
                          <div
                            key={dir.id}
                            className="flex items-center justify-between gap-2.5 rounded-xl bg-muted/50 px-3 py-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13px] font-medium text-foreground">
                                {getArchiveFolderLabel(dir)}
                              </div>
                              <div className="truncate font-mono text-xs text-muted-foreground">
                                {dir.path}
                              </div>
                            </div>

                            <button
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              onClick={() => handleToggleProjectDir(dir.id)}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                                enabled ? "bg-primary" : "bg-input"
                              }`}
                              title={enabled ? "点击停用此目录" : "点击启用此目录"}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-background shadow transition-transform ${
                                  enabled ? "translate-x-4" : "translate-x-1"
                                }`}
                              />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleRemoveProjectDir(dir.id)}
                              className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-destructive/12 hover:text-destructive"
                              title="移除目录"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: CALENDAR SYNC (iCloud / CalDAV) */}
            {activeTab === "calendar" && (
              <CalendarSyncSettingsPanel
                workspace={workspace}
                onUpdate={onUpdate}
                calendarSyncing={calendarSyncing}
                onSyncNow={
                  onSyncCalendarNow ?? (async () => {})
                }
                onNotify={onNotify}
              />
            )}

            {/* TAB 3: AI & AUTO-FETCH MODELS */}
            {activeTab === "ai" && (
              <form onSubmit={handleSaveAI} className="space-y-5">
                <div>
                  <h3 className="text-[15px] font-semibold text-foreground">
                    AI 平台与模型配置
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    支持 OpenAI 兼容协议，支持一键获取服务端可用模型列表
                  </p>
                </div>

                {/* Provider Dropdown */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-muted-foreground">
                      AI 平台（各平台 API Key 独立保存）
                    </label>
                  </div>
                  <CustomSelect
                    value={aiProviderId}
                    onChange={handleProviderChange}
                    options={[
                      ...AI_PROVIDER_PRESETS.map((preset) => {
                        const hasKey = Boolean(
                          aiProfiles[preset.id]?.apiKey?.trim()
                        );
                        return {
                          value: preset.id,
                          label: `${preset.label}${hasKey ? "（已配置 Key）" : ""}`,
                        };
                      }),
                      {
                        value: "custom",
                        label: `自定义平台（OpenAI 兼容）${
                          aiProfiles["custom"]?.apiKey?.trim()
                            ? "（已配置 Key）"
                            : ""
                        }`,
                      },
                    ]}
                    className="h-9 w-full rounded-lg px-3 text-xs shadow-sm"
                    ariaLabel="AI 平台"
                  />
                </div>

                {/* Base URL & API Key */}
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">
                      API Base URL
                    </label>
                    <Input
                      type="text"
                      value={aiBaseUrl}
                      onChange={(e) => {
                        setAiBaseUrl(e.target.value);
                        setAutoDetectedNotice(null);
                      }}
                      placeholder="https://open.bigmodel.cn/api/paas/v4"
                      className="font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-muted-foreground">
                        API Key（本地 Ollama 可留空）
                      </label>
                      {autoDetectedNotice && (
                        <span className="text-xs text-emerald-500">
                          {autoDetectedNotice}
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Input
                        type={showApiKey ? "text" : "password"}
                        value={aiApiKey}
                        onChange={(e) => handleApiKeyChange(e.target.value)}
                        placeholder="粘贴对应平台的 API Key..."
                        className="pr-9 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        title={showApiKey ? "隐藏 Key" : "显示 Key"}
                      >
                        {showApiKey ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Model Dropdown + Auto Fetch Models */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-muted-foreground">
                        模型名称
                      </label>
                      {fetchedModels.length > 0 && (
                        <span className="text-xs text-muted-foreground">
                          已加载 {fetchedModels.length} 个模型
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <CustomSelect
                          value={
                            customModelMode ||
                            (aiModel.trim() !== "" &&
                              !modelDropdownOptions.includes(aiModel.trim()))
                              ? "__custom__"
                              : aiModel.trim() ||
                                modelDropdownOptions[0] ||
                                "__custom__"
                          }
                          onChange={(val) => {
                            if (val === "__custom__") {
                              setCustomModelMode(true);
                            } else {
                              setCustomModelMode(false);
                              setAiModel(val);
                            }
                          }}
                          options={[
                            ...modelDropdownOptions.map((modelId) => ({
                              value: modelId,
                              label: modelId,
                            })),
                            { value: "__custom__", label: "自定义模型名称..." },
                          ]}
                          className="h-9 w-full rounded-lg px-3 font-mono text-xs shadow-sm"
                          ariaLabel="选择模型"
                        />
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={fetchingModels}
                        onClick={handleFetchModels}
                        className="h-9 shrink-0 px-3"
                      >
                        {fetchingModels ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        {fetchingModels ? "获取中..." : "自动获取"}
                      </Button>
                    </div>

                    {(customModelMode ||
                      (aiModel.trim() !== "" &&
                        !modelDropdownOptions.includes(aiModel.trim()))) && (
                      <Input
                        type="text"
                        value={aiModel}
                        onChange={(e) => setAiModel(e.target.value)}
                        placeholder="输入自定义模型 ID，如 glm-4-flash"
                        className="font-mono text-xs"
                      />
                    )}

                    {modelFetchError && (
                      <div className="rounded-lg bg-destructive/12 px-3 py-2 text-xs text-destructive">
                        {modelFetchError}
                      </div>
                    )}
                  </div>
                </div>

                {/* Test & Save Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={aiTesting}
                      onClick={handleTestAI}
                    >
                      {aiTesting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {aiTesting ? "测试中..." : "测试连接"}
                    </Button>
                    {aiTestMsg && (
                      <span
                        className={`truncate text-xs ${
                          aiTestMsg.ok ? "text-emerald-500" : "text-destructive"
                        }`}
                      >
                        {aiTestMsg.text}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {aiSaved && (
                      <span className="flex items-center gap-1 text-xs text-emerald-500">
                        <Check className="h-3.5 w-3.5" />
                        {t("common.saved")}
                      </span>
                    )}
                    <Button type="submit" size="sm">
                      {t("common.save")}
                    </Button>
                  </div>
                </div>
              </form>
            )}

            {/* TAB 3: LANGUAGE & DATA */}
            {activeTab === "data" && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-[15px] font-semibold text-foreground">
                    语言与本地数据
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    管理多语言包、自定义本地同步目录以及整库备份恢复
                  </p>
                </div>

                {/* Language Section */}
                <div className="space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Languages className="h-3.5 w-3.5 text-primary" />
                    <span>{t("settings.languageLabel")}</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {availableLocales.map((item) => (
                      <div
                        key={item.code}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs transition ${
                          locale === item.code
                            ? "bg-primary text-primary-foreground font-medium shadow-sm"
                            : "bg-secondary text-secondary-foreground hover:bg-accent"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setLocale(item.code)}
                        >
                          {item.name}
                        </button>
                        {!item.builtin && (
                          <button
                            type="button"
                            onClick={() => removeCustomLocale(item.code)}
                            className="ml-1 opacity-70 hover:opacity-100"
                            title={t("common.delete")}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={exportCurrentLocale}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t("settings.exportLang")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {t("settings.importLang")}
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImportLang}
                      className="hidden"
                    />
                  </div>

                  {langNotice && (
                    <div
                      className={`rounded-lg px-3 py-2 text-xs ${
                        langNotice.ok
                          ? "bg-emerald-500/12 text-emerald-500"
                          : "bg-destructive/12 text-destructive"
                      }`}
                    >
                      {langNotice.text}
                    </div>
                  )}
                </div>

                <Separator />

                {/* Sync Directory */}
                <form onSubmit={handleSaveDir} className="space-y-2.5">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <FolderOpen className="h-3.5 w-3.5 text-primary" />
                    {t("settings.syncDirLabel")}
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="text"
                      value={dirInput}
                      onChange={(e) => setDirInput(e.target.value)}
                      placeholder={defaultDir}
                      className="flex-1 font-mono text-xs"
                    />
                    <Button type="submit" size="sm" className="h-9 shrink-0">
                      {dirSaved ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        t("common.save")
                      )}
                    </Button>
                  </div>
                </form>

                <Separator />

                {/* Full Workspace Backup */}
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <DatabaseBackup className="h-3.5 w-3.5 text-primary" />
                    <span>数据整库备份与恢复</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={onExportBackup}
                    >
                      <Download className="h-3.5 w-3.5" />
                      导出完整备份 (.json)
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => backupInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      从备份恢复
                    </Button>
                    <input
                      ref={backupInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={onImportBackup}
                      className="hidden"
                    />
                  </div>

                  {/* Automatic Daily Snapshots (Last 7 Days) */}
                  {isTauriRuntime() && snapshots.length > 0 && (
                    <div className="pt-2 space-y-1.5">
                      <div className="text-xs font-medium text-muted-foreground">
                        每日自动快照（自动保留近 7 天）
                      </div>
                      <div className="max-h-36 space-y-1 overflow-y-auto">
                        {snapshots.map((snap) => (
                          <div
                            key={snap.path}
                            className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-1.5 text-xs"
                          >
                            <span className="font-mono text-foreground">
                              {snap.date}
                            </span>
                            <span className="font-mono text-muted-foreground">
                              {(snap.size / 1024).toFixed(1)} KB
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={async () => {
                                try {
                                  const restored =
                                    await restoreWorkspaceSnapshot(snap.path);
                                  onUpdate(restored);
                                  onNotify(`已恢复 ${snap.date} 快照`);
                                  onOpenChange(false);
                                } catch (err) {
                                  onNotify(
                                    err instanceof Error
                                      ? err.message
                                      : "恢复快照失败"
                                  );
                                }
                              }}
                              className="h-6 px-2 text-xs text-primary"
                            >
                              恢复
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: ERROR & DIAGNOSTIC LOGS */}
            {activeTab === "logs" && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[15px] font-semibold text-foreground">
                      运行与错误日志
                    </h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      自动记录前端异常、未捕获 Promise 错误与 Rust 崩溃信息
                    </p>
                  </div>
                  <div className="flex items-center rounded-lg bg-muted/70 p-0.5">
                    <button
                      type="button"
                      onClick={() => setErrorsOnly(false)}
                      className={`rounded-md px-2 py-0.5 text-xs transition-colors ${
                        !errorsOnly
                          ? "bg-card text-foreground font-medium shadow-card-rest"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      全部
                    </button>
                    <button
                      type="button"
                      onClick={() => setErrorsOnly(true)}
                      className={`rounded-md px-2 py-0.5 text-xs transition-colors ${
                        errorsOnly
                          ? "bg-card text-foreground font-medium shadow-card-rest"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      仅错误
                    </button>
                  </div>
                </div>

                {logPath && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-xs">
                    <span className="truncate font-mono text-muted-foreground select-text">
                      {logPath}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const dir = logPath.replace(/[\\/][^\\/]+$/, "");
                        openPathInOs(dir).catch(() => {});
                      }}
                      className="shrink-0 inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground hover:bg-accent"
                    >
                      <FolderOpen className="h-3 w-3" />
                      打开目录
                    </button>
                  </div>
                )}

                <div className="h-64 overflow-y-auto rounded-xl bg-muted/50 p-3 font-mono text-xs leading-relaxed text-foreground/85 select-text">
                  {logLoading ? (
                    <div className="flex h-full items-center justify-center gap-2 text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      加载日志中...
                    </div>
                  ) : (
                    (() => {
                      const lines = logText
                        .split("\n")
                        .filter((l) => l.trim().length > 0);
                      const filtered = errorsOnly
                        ? lines.filter(
                            (l) => l.includes("[ERROR]") || l.startsWith("  ")
                          )
                        : lines;
                      if (filtered.length === 0) {
                        return (
                          <div className="flex h-full items-center justify-center text-muted-foreground">
                            {errorsOnly ? "暂无错误日志" : "暂无日志记录"}
                          </div>
                        );
                      }
                      return (
                        <pre className="whitespace-pre-wrap break-all">
                          {filtered.join("\n")}
                        </pre>
                      );
                    })()
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={logLoading}
                      onClick={loadLogs}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          logLoading ? "animate-spin" : ""
                        }`}
                      />
                      刷新
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!logText}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(logText);
                          onNotify("已复制日志内容");
                        } catch {
                          onNotify("复制失败");
                        }
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制日志
                    </Button>
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!logText}
                    onClick={async () => {
                      await clearAppLogs(workspace.settings.customDataDir);
                      setLogText("");
                      onNotify("日志已清空");
                    }}
                    className="text-destructive hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空日志
                  </Button>
                </div>
              </div>
            )}

            {/* TAB 5: ABOUT & UPDATES */}
            {activeTab === "about" && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-[15px] font-semibold text-foreground">
                    关于与在线更新
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    ShibaPlan 桌面端与局域网跨端工作台
                  </p>
                </div>

                <div className="rounded-xl bg-muted/50 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-foreground">
                        ShibaPlan
                      </div>
                      <div className="text-xs font-mono text-muted-foreground">
                        当前版本 v{appVersion}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={checkingUpdate}
                      onClick={onCheckUpdate}
                    >
                      {checkingUpdate ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {checkingUpdate ? "检查中..." : "检查更新"}
                    </Button>
                  </div>

                  {updateInfo?.hasUpdate ? (
                    <div className="flex items-center justify-between rounded-lg bg-primary/12 px-3 py-2 text-xs">
                      <span className="font-medium text-primary">
                        发现新版本 v{updateInfo.latestVersion}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          onOpenChange(false);
                          onOpenUpdateDialog();
                        }}
                      >
                        <ArrowDownToLine className="h-3 w-3" />
                        查看更新详情
                      </Button>
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">
                      已连接 GitHub Releases，支持一键检测最新版本与下载安装包。
                    </div>
                  )}
                </div>

                {/* Documentation & API Reference (Offline + Online) */}
                <div className="rounded-xl bg-muted/50 p-4 space-y-3">
                  <div>
                    <div className="text-sm font-semibold text-foreground">
                      使用说明与接口文档（中 / 英双语）
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      内置完整离线手册、全文搜索与本地 Webhook 调试器，也可在系统浏览器访问在线站点。
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        openOfflineDocs("home", locale).catch(() => {});
                      }}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      打开内置离线文档
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        openOfflineDocs("api-webhook", locale).catch(() => {});
                      }}
                    >
                      <ScrollText className="h-3.5 w-3.5" />
                      查阅接口与协议规范
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        openOnlineDocs("home", locale).catch(() => {});
                      }}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      访问在线文档站
                    </Button>
                  </div>

                  <div className="text-[11px] font-mono text-muted-foreground select-text">
                    {ONLINE_DOCS_BASE_URL}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
