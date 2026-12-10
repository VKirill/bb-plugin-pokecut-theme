// Changed-files card under the latest turn's last assistant response: lists the
// files edited in that turn with +/- line counts, top 3 at first and the rest
// on expand; clicking any row opens the file in BB's preview.
// Adapted from Beautiful Chat (https://github.com/diip3sh/bb-plugin-beautiful-chat, MIT)
// and upgraded to BB SDK 0.6.216 (useComposer, portal plugin scoping, EN/RU i18n,
// split-pane row scoping, and Pokecut card styling).
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  experimental_FileLink as FileLink,
  experimental_Icon as Icon,
  experimental_usePluginId,
  useComposer,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./contract";
import { detectLocale, subscribeLocale, t } from "./i18n";
import { usePrefs } from "./prefs";
import { rootAttributes } from "./settings";
import { useThemeActive } from "./theme-active";
import { topFiles, type FileChange } from "./turn-changes";

const SHOWN = 3;
const HOST_ATTR = "data-pk-turn-files";

type Changes = { environmentId: string | null; turnId: string | null; files: FileChange[] };

function splitPath(path: string) {
  const cut = path.lastIndexOf("/") + 1;
  return { dir: path.slice(0, cut), name: path.slice(cut) };
}

function placeHost(threadId: string, turnId: string, pluginId: string): HTMLElement | null {
  const selector = `[data-timeline-row-id^="${CSS.escape(`${threadId}:assistant:`)}"][data-timeline-row-id*="|turn:${CSS.escape(turnId)}|"]`;
  const rows = document.querySelectorAll(selector);
  const column = rows[rows.length - 1]?.querySelector(":scope > [data-message-column]");
  const text = column?.querySelector(":scope > [data-sidebar-swipe-selectable]");
  if (!column || !text) return null;
  let host = column.querySelector<HTMLElement>(`:scope > [${HOST_ATTR}="${CSS.escape(threadId)}"]`);
  if (!host) {
    host = document.createElement("div");
    host.setAttribute(HOST_ATTR, threadId);
    host.setAttribute("data-bb-plugin-root", "");
    host.setAttribute("data-bb-plugin", pluginId);
    text.after(host);
  }
  return host;
}

function useTurnHost(threadId: string | null, turnId: string | null, pluginId: string): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!threadId || !turnId) return;
    const place = () => {
      const next = placeHost(threadId, turnId, pluginId);
      setHost((prev) => (prev === next ? prev : next));
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      document.querySelectorAll(`[${HOST_ATTR}="${CSS.escape(threadId)}"]`).forEach((el) => el.remove());
      setHost(null);
    };
  }, [threadId, turnId, pluginId]);
  return host;
}

function FileList({ environmentId, files }: { environmentId: string; files: FileChange[] }) {
  useSyncExternalStore(subscribeLocale, detectLocale, () => "en");
  const [open, setOpen] = useState(false);
  const { shown, more } = topFiles(files, open ? files.length : SHOWN);
  const added = files.reduce((sum, file) => sum + file.added, 0);
  const removed = files.reduce((sum, file) => sum + file.removed, 0);
  const heading =
    files.length === 1
      ? t("turnFilesOne")
      : t("turnFilesMany").replace("{n}", String(files.length));

  return (
    <section className="pk-turn" aria-label={heading} data-bb-ru-skip="">
      <header className="pk-turn-head">
        <Icon name="FileDiff" className="size-3.5 shrink-0" aria-hidden />
        <span>{heading}</span>
        {added > 0 && <span className="pk-turn-stat pk-turn-added">+{added}</span>}
        {removed > 0 && <span className="pk-turn-stat pk-turn-removed">-{removed}</span>}
      </header>
      <ul className="pk-turn-files" data-open={open || undefined}>
        {shown.map((file) => {
          const { dir, name } = splitPath(file.path);
          return (
            <li key={file.path}>
              <FileLink
                target={{ kind: "workspace", environmentId, path: file.path }}
                className="pk-turn-file"
                title={file.path}
              >
                <span className="pk-turn-path">
                  <span className="pk-turn-name">{name}</span>
                  {dir && <span className="pk-turn-dir">{dir.slice(0, -1)}</span>}
                </span>
                {file.added > 0 && <span className="pk-turn-stat pk-turn-added">+{file.added}</span>}
                {file.removed > 0 && <span className="pk-turn-stat pk-turn-removed">-{file.removed}</span>}
              </FileLink>
            </li>
          );
        })}
      </ul>
      {files.length > SHOWN && (
        <button type="button" className="pk-turn-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t("turnFilesLess") : t("turnFilesMore").replace("{n}", String(more))}
          <Icon name="ChevronDown" className="size-3 shrink-0" aria-hidden />
        </button>
      )}
    </section>
  );
}

export function ChangedFiles() {
  const composer = useComposer();
  const rpc = useRpc<typeof rpcContract>();
  const pluginId = experimental_usePluginId();
  const active = useThemeActive();
  const { prefs } = usePrefs();
  const on = active && !rootAttributes(prefs ?? {}).off.includes("turn");
  const threadId = composer.scope.kind === "thread" ? composer.scope.threadId : null;
  const running = composer.isRunning;
  const [changes, setChanges] = useState<Changes | null>(null);

  useEffect(() => {
    if (!on || threadId === null || running) return;
    let live = true;
    rpc.call("turnChanges", { threadId }).then(
      (next) => live && setChanges((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [on, rpc, threadId, running]);

  const ready = on && !running && changes !== null && changes.environmentId !== null && changes.files.length > 0;
  const host = useTurnHost(ready ? threadId : null, ready ? changes.turnId : null, pluginId);
  if (!ready || host === null || changes.environmentId === null) return null;
  return createPortal(<FileList key={changes.turnId} environmentId={changes.environmentId} files={changes.files} />, host);
}
