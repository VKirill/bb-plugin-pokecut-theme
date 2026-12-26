// bb-plugin-pokecut-theme — app side of the chat layer. The styling itself is in
// the theme CSS (themes/pokecut.css), switched per feature by attributes on <html>
// that mirror the stored preferences. The overlay renders nothing; the settings
// section is lazy-loaded and renders the bilingual editor for those preferences.
import "./app.css";
import { useEffect, useRef } from "react";
import {
  definePluginApp,
  experimental_lazy,
  experimental_useEnvironment,
  experimental_useSidebarThreads,
  useBbNavigate,
  type ExperimentalThreadHeaderRowProps,
} from "@get-bb/plugin-sdk/app";
import { usePrefs } from "./prefs";
import { useThemeActive } from "./theme-active";
import { DEFAULT_PREFS, rootAttributes } from "./settings";
import { registerCoinsWorklet } from "./coins-worklet";
import { mountSpatialTooltips } from "./spatial-tooltip";
import { mountContextMeter } from "./context-meter";
import { mountTimelineMarks } from "./timeline-marks";
import { mountDiffPaths } from "./diff-paths";
import { mountFilePreviewLinks } from "./file-preview-links";
import { mountTypeaheadTapGuard } from "./typeahead-tap-guard";
import { mountPhaseSync } from "./phase-sync";
import { mountModelPopoverFocus } from "./model-popover";
import {
  findBulletMarkerRanges,
  findOrderedMarkerRanges,
  mountComposerLists,
} from "./composer-lists";
import {
  COMPOSER_MARKDOWN_EFFECTS,
  mountComposerMarkdown,
} from "./src/modules/composer-markdown";
import {
  mountPasteInterceptor,
  type PastePrefs,
} from "./src/modules/paste-as-file";
import { ChangedFiles } from "./changed-files";
import { ThemeModeIcon, ThemeModeSwitch } from "./theme-mode";
import { mountDocumentLocale, t } from "./i18n";
import { AttentionCounter, AttentionIcon, AttentionTray, PinnedAttentionBell } from "./attention-tray";
import { applyDefaultCollapse } from "./recents-collapse";

const ROOT_ATTRIBUTES = ["data-pk-loader", "data-pk-chips", "data-pk-off"];

const PokecutSettings = experimental_lazy(() =>
  import("./settings-section").then((module) => ({ default: module.PokecutSettings })),
);

function PokecutChatLayer() {
  const { prefs } = usePrefs();
  // Everything below touches BB's DOM, so it runs only while the Pokecut theme is
  // selected; with any other theme the plugin leaves the interface alone.
  const active = useThemeActive();
  const { loader, chips, off } = rootAttributes(prefs ?? {});
  const offList = off.join(" ");

  useEffect(() => {
    // Until prefs arrive the CSS defaults apply, which match the preference defaults.
    if (!prefs || !active) return;
    const root = document.documentElement;
    root.setAttribute("data-pk-loader", loader);
    root.setAttribute("data-pk-chips", chips);
    root.setAttribute("data-pk-off", offList);
    return () => ROOT_ATTRIBUTES.forEach((name) => root.removeAttribute(name));
  }, [prefs, active, loader, chips, offList]);

  useEffect(() => (active ? mountDocumentLocale() : undefined), [active]);

  useEffect(() => (active ? mountPhaseSync() : undefined), [active]);

  const prompt = active && !off.includes("prompt");
  useEffect(() => (prompt ? mountContextMeter() : undefined), [prompt]);
  useEffect(() => (prompt ? mountModelPopoverFocus() : undefined), [prompt]);

  const composerMarkdown = active && !off.includes("composer-md");
  useEffect(() => (composerMarkdown ? mountComposerMarkdown() : undefined), [composerMarkdown]);

  const lists = active && !off.includes("lists");
  useEffect(() => (lists ? mountComposerLists() : undefined), [lists]);

  const pasteEnabled = active && !off.includes("paste-file");
  const currentPrefs = prefs ?? DEFAULT_PREFS;
  const pastePrefsRef = useRef<PastePrefs>({
    enabled: currentPrefs.pasteAsFile,
    minChars: currentPrefs.pasteMinChars,
    minLines: currentPrefs.pasteMinLines,
  });
  pastePrefsRef.current = {
    enabled: currentPrefs.pasteAsFile,
    minChars: currentPrefs.pasteMinChars,
    minLines: currentPrefs.pasteMinLines,
  };
  useEffect(() => (pasteEnabled ? mountPasteInterceptor(() => pastePrefsRef.current) : undefined), [pasteEnabled]);

  const rows = active && !off.includes("rows");
  useEffect(() => (rows ? mountTimelineMarks() : undefined), [rows]);

  useEffect(() => (active ? mountDiffPaths() : undefined), [active]);

  useEffect(() => (active ? mountTypeaheadTapGuard() : undefined), [active]);

  const tooltips = active && !off.includes("actions");
  useEffect(() => (tooltips ? mountSpatialTooltips() : undefined), [tooltips]);

  // The coins loader paints through a CSS Paint Worklet; until it is registered (or if
  // it can't be) the CSS keeps showing the drive loader instead of a blank icon.
  const coins = active && loader === "coins";
  useEffect(() => {
    if (!coins) return;
    let current = true;
    registerCoinsWorklet().then((ready) => {
      if (current && ready) document.documentElement.setAttribute("data-pk-coins-ready", "");
    });
    return () => {
      current = false;
      document.documentElement.removeAttribute("data-pk-coins-ready");
    };
  }, [coins]);
  return null;
}

// Mounts inside each visible thread pane (split panes included) so BB accepts
// experimental_openFilePreview intents and resolves the environment from BB's
// shared cache without an extra server RPC round-trip.
function ThreadFilePreviewLinks({ threadId, environmentId }: { threadId: string; environmentId: string }) {
  const envState = experimental_useEnvironment(environmentId);
  const navigate = useBbNavigate();
  const hostId = envState.status === "ready" ? envState.environment.hostId : null;
  const path = envState.status === "ready" ? envState.environment.path : null;

  useEffect(() => {
    if (!hostId || !path) return;
    const root = { environmentId, hostId, path };
    return mountFilePreviewLinks(
      () => Promise.resolve(root),
      (target) => navigate.experimental_openFilePreview({ target, location: null }),
      threadId,
    );
  }, [threadId, environmentId, hostId, path, navigate]);

  return null;
}

function FilePreviewLinks({ threadId, environment }: ExperimentalThreadHeaderRowProps) {
  const active = useThemeActive();
  if (!active || !environment) return null;
  return <ThreadFilePreviewLinks threadId={threadId} environmentId={environment.id} />;
}

// Phone Recents: threads with sub-threads start collapsed (see recents-collapse.ts).
function RecentsDefaultCollapse() {
  const { threads, status } = experimental_useSidebarThreads();
  const active = useThemeActive();
  useEffect(() => {
    if (active && status === "ready") applyDefaultCollapse(threads);
  }, [active, status, threads]);
  return null;
}

export default definePluginApp((app) => {
  app.slots.experimental_threadHeaderRow({ id: "file-preview-links", component: FilePreviewLinks });
  app.slots.experimental_appOverlay({ id: "pokecut-chat-layer", component: PokecutChatLayer });
  // Native composer richText decorations for automatic bullet & numbered lists.
  app.composer.customize({
    id: "pokecut-lists",
    richText: {
      effects: [
        { id: "pk-list-bullet", className: "pk-list-bullet", match: findBulletMarkerRanges },
        { id: "pk-list-number", className: "pk-list-number", match: findOrderedMarkerRanges },
      ],
    },
  });
  // Native composer richText decorations for full live Markdown formatting.
  app.composer.customize({
    id: "pokecut-markdown",
    richText: {
      effects: COMPOSER_MARKDOWN_EFFECTS,
    },
  });
  // Changed-files summary card under the latest turn's last assistant response.
  app.composer.customize({
    id: "pokecut-turn-files",
    scopes: ["thread"],
    banners: [{ id: "changed-files", chrome: "bare", component: ChangedFiles }],
  });
  // The heading is rendered inside the section so it follows the live language.
  app.slots.settingsSection({ id: "chat", component: PokecutSettings });
  app.experimental_icons.register({ name: "pokecut-theme/SunMoon", component: ThemeModeIcon });
  app.experimental_icons.register({ name: "pokecut-theme/Bell", component: AttentionIcon });
  app.slots.experimental_appOverlay({ id: "pokecut-attention-counter", component: AttentionCounter });
  app.slots.experimental_appOverlay({ id: "pokecut-recents-collapse", component: RecentsDefaultCollapse });
  const attention = app.experimental_sidebarFooter.register({
    kind: "disclosure",
    id: "attention",
    label: t("attention"),
    icon: "pokecut-theme/Bell",
    component: AttentionTray,
  });
  app.slots.experimental_appOverlay({
    id: "pokecut-attention-bell",
    component: () => <PinnedAttentionBell toggle={() => attention.toggle()} />,
  });
  app.experimental_sidebarFooter.register({
    kind: "disclosure",
    id: "theme-mode",
    label: t("themeMode"),
    icon: "pokecut-theme/SunMoon",
    component: ThemeModeSwitch,
  });
});
