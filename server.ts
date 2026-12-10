// bb-plugin-pokecut-theme — the theme itself lives in themes/pokecut.css
// (contributed through `bb.themes`, built from src/theme/). The server keeps the
// chat-layer preferences in plugin storage and serves them to the app overlay
// and settings section over RPC, plus turn changed-files summaries.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { PREFS_CHANGED, rpcContract, type MessageTime } from "./contract";
import { collectMessageTimes, type TimelineNode } from "./message-times-collect";
import { normalizePrefs, type Prefs } from "./settings";
import { addChanges, type FileChange } from "./turn-changes";

const PREFS_KEY = "prefs";
const MAX_HISTORY_PAGES = 12;
const TURN_EVENTS_PAGE = 100;

type EventRow = { seq: number; scope: { kind: string; turnId?: string }; data: unknown };
type TurnState = { turnId: string | null; seq: number; files: Map<string, FileChange> };

export default async function plugin(bb: BbPluginApi) {
  const read = async (): Promise<Prefs> => normalizePrefs(await bb.storage.kv.get<Record<string, unknown>>(PREFS_KEY));
  const write = async (prefs: Prefs) => {
    await bb.storage.kv.set(PREFS_KEY, prefs);
    bb.rpc.experimental_invalidate(["prefs"]);
    bb.realtime.publish(PREFS_CHANGED, { global: true });
    return prefs;
  };

  // Per-thread incremental cache for latest turn's changed files.
  const places = new Map<string, { environmentId: string; root: string } | null>();
  const turns = new Map<string, TurnState>();
  const reading = new Map<string, Promise<TurnState | undefined>>();

  async function placeOf(threadId: string) {
    if (!places.has(threadId)) {
      const thread = await bb.sdk.threads.get({ threadId });
      const env = thread.environmentId ? await bb.sdk.environments.get({ environmentId: thread.environmentId }) : null;
      places.set(threadId, env?.path ? { environmentId: env.id, root: env.path } : null);
    }
    return places.get(threadId) ?? null;
  }

  const listEvents = (threadId: string, page: { afterSeq?: number; beforeSeq?: number; order: "asc" | "desc" }) =>
    bb.sdk.threads.events.list({
      threadId,
      types: ["item/completed"],
      limit: String(TURN_EVENTS_PAGE),
      order: page.order,
      ...(page.afterSeq !== undefined ? { afterSeq: String(page.afterSeq) } : {}),
      ...(page.beforeSeq !== undefined ? { beforeSeq: String(page.beforeSeq) } : {}),
    }) as Promise<EventRow[]>;

  const recordEvent = (turn: TurnState, event: EventRow, root: string) => {
    const item = (
      event.data as { item?: { type?: string; status?: string; changes?: Array<{ path?: unknown; diff?: unknown }> } }
    )?.item;
    if (item?.type === "fileChange" && item.status !== "failed") {
      addChanges(turn.files, item.changes ?? [], root);
    }
  };

  async function readLatestTurn(threadId: string, root: string): Promise<TurnState> {
    const turn: TurnState = { turnId: null, seq: 0, files: new Map() };
    let beforeSeq: number | undefined;
    for (;;) {
      const page = await listEvents(threadId, { order: "desc", beforeSeq });
      for (const event of page) {
        turn.seq = Math.max(turn.seq, event.seq);
        const turnId = event.scope.turnId;
        if (!turnId) continue;
        if (turn.turnId === null) turn.turnId = turnId;
        if (turnId !== turn.turnId) return turn;
        recordEvent(turn, event, root);
      }
      if (page.length < TURN_EVENTS_PAGE) return turn;
      beforeSeq = page[page.length - 1].seq;
    }
  }

  async function advanceTurn(threadId: string, turn: TurnState, root: string): Promise<TurnState> {
    for (;;) {
      const page = await listEvents(threadId, { order: "asc", afterSeq: turn.seq });
      for (const event of page) {
        turn.seq = Math.max(turn.seq, event.seq);
        const turnId = event.scope.turnId;
        if (turnId && turnId !== turn.turnId) {
          turn.turnId = turnId;
          turn.files = new Map();
        }
        recordEvent(turn, event, root);
      }
      if (page.length < TURN_EVENTS_PAGE) return turn;
    }
  }

  bb.rpc.register(rpcContract, {
    getPrefs: () => read(),
    setPrefs: async (patch) => write(normalizePrefs({ ...(await read()), ...patch })),
    resetPrefs: () => write(normalizePrefs({})),
    // Message timestamps for older clients; BB 0.51+ renders them natively.
    messageTimes: async ({ threadIds, includeHistory }) => {
      const messages = new Map<string, MessageTime>();
      for (const threadId of new Set(threadIds)) {
        let beforeAnchorSeq: string | undefined;
        let beforeAnchorId: string | undefined;
        for (let page = 0; page < (includeHistory ? MAX_HISTORY_PAGES : 1); page += 1) {
          const timeline = await bb.sdk.threads.timeline({
            threadId,
            includeNestedRows: "true",
            ...(beforeAnchorSeq && beforeAnchorId ? { beforeAnchorSeq, beforeAnchorId } : {}),
          });
          collectMessageTimes(timeline.rows as TimelineNode[], messages);
          const older = timeline.timelinePage.olderCursor;
          if (!older) break;
          beforeAnchorSeq = String(older.anchorSeq);
          beforeAnchorId = older.anchorId;
        }
      }
      return { messages: Array.from(messages.values()) };
    },
    // Where the thread's files live, so a file link can open in BB's preview.
    threadRoot: async ({ threadId }) => {
      const thread = await bb.sdk.threads.get({ threadId });
      if (!thread.environmentId) return null;
      const env = await bb.sdk.environments.get({ environmentId: thread.environmentId });
      return env.hostId && env.path ? { environmentId: env.id, hostId: env.hostId, path: env.path } : null;
    },
    // Files edited in the latest turn of a thread, with +/- line counts.
    turnChanges: async ({ threadId }) => {
      const place = await placeOf(threadId);
      if (!place) return { environmentId: null, turnId: null, files: [] };
      const previous = reading.get(threadId) ?? Promise.resolve(undefined);
      const next = previous.then(() => {
        const known = turns.get(threadId);
        return known ? advanceTurn(threadId, known, place.root) : readLatestTurn(threadId, place.root);
      });
      reading.set(threadId, next.catch(() => undefined));
      const turn = await next;
      turns.set(threadId, turn);
      return { environmentId: place.environmentId, turnId: turn.turnId, files: [...turn.files.values()] };
    },
  });
}
