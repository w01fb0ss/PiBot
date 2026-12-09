import type {
  ChannelAccount,
  ChannelAlias,
  ChannelConversation,
  ChannelCredentials,
  ChannelFailure,
  ChannelNotifySettings,
  ChannelPairing,
  ChannelPerson,
  ChannelTarget,
} from "@pibot/channels-contract";
import { ChannelFailureSchema, DEFAULT_NOTIFY_EVENTS } from "@pibot/channels-contract";
import type { Bot, Group } from "@pibot/protocol";
import { isKeychainError, useRpc, useRpcEvent } from "@pibot/renderer-kit";
import { useCallback, useEffect, useState } from "react";

const DEFAULT_NOTIFY: ChannelNotifySettings = {
  targets: [],
  events: { ...DEFAULT_NOTIFY_EVENTS },
  summaries: false,
  quiet: null,
  approvals: true,
};

export function parseChannelFailure(error: unknown): ChannelFailure {
  if (isKeychainError(error)) return "secrets_unavailable";
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const code = raw.startsWith("channel_") ? raw.slice("channel_".length) : raw;
  const parsed = ChannelFailureSchema.safeParse(code);
  return parsed.success ? parsed.data : "internal";
}

export interface ChannelsState {
  loading: boolean;
  busy: boolean;
  error?: string;
  keychainError: boolean;
  accounts: ChannelAccount[];
  pairings: ChannelPairing[];
  people: ChannelPerson[];
  conversations: ChannelConversation[];
  notify: ChannelNotifySettings;
  aliases: ChannelAlias[];
  bots: Bot[];
  groups: Group[];
  reload(): Promise<void>;
  connect(credentials: ChannelCredentials): Promise<ChannelAccount>;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  removeAccount(id: string): Promise<void>;
  resolvePairing(id: string, approve: boolean): Promise<void>;
  updatePerson(id: string, allowed: ChannelTarget[] | null): Promise<void>;
  removePerson(id: string): Promise<void>;
  updateConversation(
    id: string,
    patch: { target?: ChannelTarget | null; status?: "active" | "blocked"; directors?: string[] },
  ): Promise<void>;
  saveNotify(next: ChannelNotifySettings): Promise<void>;
  setAlias(target: ChannelTarget, alias: string): Promise<void>;
  removeAlias(target: ChannelTarget): Promise<void>;
}

export function useChannels(): ChannelsState {
  const { peer } = useRpc();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [keychainError, setKeychainError] = useState(false);
  const [accounts, setAccounts] = useState<ChannelAccount[]>([]);
  const [pairings, setPairings] = useState<ChannelPairing[]>([]);
  const [people, setPeople] = useState<ChannelPerson[]>([]);
  const [conversations, setConversations] = useState<ChannelConversation[]>([]);
  const [notify, setNotify] = useState<ChannelNotifySettings>(DEFAULT_NOTIFY);
  const [aliases, setAliases] = useState<ChannelAlias[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);

  const load = useCallback(async () => {
    if (!peer) return;
    try {
      const [acctRes, pairRes, convRes, notifyRes, aliasRes, botList, groupList] =
        await Promise.all([
          peer.call("channels.list", {}),
          peer.call("channels.pairing.list", {}),
          peer.call("channels.conversations.list", { limit: 100 }),
          peer.call("channels.notify.get", {}),
          peer.call("channels.aliases.list", {}),
          peer.call("bots.list", { limit: 200 }),
          peer.call("groups.list", { limit: 200 }),
        ]);
      const allPeople = (
        await Promise.all(
          acctRes.accounts.map((a) =>
            peer.call("channels.people.list", { accountId: a.id, limit: 100 }),
          ),
        )
      ).flatMap((res) => res.items);
      setAccounts(acctRes.accounts);
      setPairings(pairRes.requests);
      setPeople(allPeople);
      setConversations(convRes.items);
      setNotify(notifyRes);
      setAliases(aliasRes.aliases);
      setBots(botList.filter((b) => !b.archivedAt));
      setGroups(groupList);
      setError(undefined);
      setKeychainError(false);
    } catch (err) {
      setKeychainError(isKeychainError(err));
      setError(err instanceof Error ? err.message : "load_failed");
    } finally {
      setLoading(false);
    }
  }, [peer]);

  useEffect(() => {
    void load();
  }, [load]);

  useRpcEvent("channels.changed", () => {
    void load();
  });

  const runAction = useCallback(async <T>(action: () => Promise<T>): Promise<T> => {
    setBusy(true);
    try {
      const result = await action();
      setError(undefined);
      setKeychainError(false);
      return result;
    } catch (err) {
      if (isKeychainError(err)) setKeychainError(true);
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  const connect = useCallback(
    async (credentials: ChannelCredentials) => {
      if (!peer) throw new Error("channel_internal");
      return runAction(async () => {
        const account = await peer.call("channels.connect", {
          credentials,
          disclosureAccepted: true,
        });
        await load();
        return account;
      });
    },
    [peer, runAction, load],
  );

  const setEnabled = useCallback(
    async (id: string, enabled: boolean) => {
      if (!peer) return;
      await runAction(async () => {
        await peer.call("channels.setEnabled", { id, enabled });
        await load();
      });
    },
    [peer, runAction, load],
  );

  const removeAccount = useCallback(
    async (id: string) => {
      if (!peer) return;
      await runAction(async () => {
        await peer.call("channels.remove", { id });
        await load();
      });
    },
    [peer, runAction, load],
  );

  const resolvePairing = useCallback(
    async (id: string, approve: boolean) => {
      if (!peer) return;
      await runAction(async () => {
        await peer.call("channels.pairing.resolve", { id, approve });
        await load();
      });
    },
    [peer, runAction, load],
  );

  const updatePerson = useCallback(
    async (id: string, allowed: ChannelTarget[] | null) => {
      if (!peer) return;
      await runAction(async () => {
        await peer.call("channels.people.update", { id, allowed });
        await load();
      });
    },
    [peer, runAction, load],
  );

  const removePerson = useCallback(
    async (id: string) => {
      if (!peer) return;
      await runAction(async () => {
        await peer.call("channels.people.remove", { id });
        await load();
      });
    },
    [peer, runAction, load],
  );

  const updateConversation = useCallback(
    async (
      id: string,
      patch: { target?: ChannelTarget | null; status?: "active" | "blocked"; directors?: string[] },
    ) => {
      if (!peer) return;
      await runAction(async () => {
        await peer.call("channels.conversations.update", { id, ...patch });
        await load();
      });
    },
    [peer, runAction, load],
  );

  const saveNotify = useCallback(
    async (next: ChannelNotifySettings) => {
      if (!peer) return;
      setNotify(next);
      await runAction(async () => {
        const saved = await peer.call("channels.notify.set", next);
        setNotify(saved);
      });
    },
    [peer, runAction],
  );

  const setAlias = useCallback(
    async (target: ChannelTarget, alias: string) => {
      if (!peer) return;
      await runAction(async () => {
        await peer.call("channels.aliases.set", { target, alias });
        await load();
      });
    },
    [peer, runAction, load],
  );

  const removeAlias = useCallback(
    async (target: ChannelTarget) => {
      if (!peer) return;
      await runAction(async () => {
        await peer.call("channels.aliases.remove", { target });
        await load();
      });
    },
    [peer, runAction, load],
  );

  return {
    loading,
    busy,
    error,
    keychainError,
    accounts,
    pairings,
    people,
    conversations,
    notify,
    aliases,
    bots,
    groups,
    reload: load,
    connect,
    setEnabled,
    removeAccount,
    resolvePairing,
    updatePerson,
    removePerson,
    updateConversation,
    saveNotify,
    setAlias,
    removeAlias,
  };
}
