// Shared hook: the chat-layer preferences from the plugin server, backed by
// BB's live RPC query/mutation cache with optimistic updates and server tag invalidation.
import { experimental_useRpcMutation, experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import { rpcContract } from "./contract";
import { DEFAULT_PREFS, normalizePrefs, type Prefs } from "./settings";

const EMPTY_INPUT = {} as const;

/** Current preferences, shared across overlay and settings with optimistic saves. */
export function usePrefs() {
  const query = experimental_useRpcQuery({
    contract: rpcContract,
    method: "getPrefs",
    input: EMPTY_INPUT,
  });

  const setMutation = experimental_useRpcMutation({
    contract: rpcContract,
    method: "setPrefs",
    optimistic: (patch, cache) => {
      cache.update("getPrefs", EMPTY_INPUT, (current) => normalizePrefs({ ...current, ...patch }));
    },
  });

  const resetMutation = experimental_useRpcMutation({
    contract: rpcContract,
    method: "resetPrefs",
    optimistic: (_input, cache) => {
      cache.update("getPrefs", EMPTY_INPUT, () => ({ ...DEFAULT_PREFS }));
    },
  });

  return {
    prefs: query.data ?? null,
    error: query.error !== null,
    save: (patch: Partial<Prefs>) => setMutation.mutate(patch),
    reset: () => resetMutation.mutate(EMPTY_INPUT),
  };
}
