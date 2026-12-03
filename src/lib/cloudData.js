import { restoredSetup, restoredLogs } from "./compatData.js";
import { sameJSON } from "./jsonValue.js";

// Per-user reads, paginated history, ordered writes and optimistic revisions.
// A read failure must never look like a new account or an empty history.
export function createCloudData(client, userId = null) {
  const boundUserId = userId;
  let activeUser = null;
  const revisions = new Map();
  const queues = new Map();
  const localWrites = new Map();
  const documents = new Map();
  const owner = async () => {
    if (userId) return userId;
    if (activeUser) return activeUser;
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    if (!data?.user) throw new Error("Sign in to load or save your data.");
    return data.user.id;
  };
  const version = id => localWrites.get(id)?.version ?? 0;
  const read = async (userId, key, acceptRevision = () => true) => {
    const id = `${userId}:${key}`;
    const before = version(id);
    const { data, error } = await client
      .from("user_data")
      .select("key,value,updated_at")
      .eq("user_id", userId)
      .eq("key", key)
      .maybeSingle();
    if (error) throw error;
    if (before === version(id) && acceptRevision(key)) revisions.set(id, data?.updated_at ?? null);
    return data;
  };
  const document = (userId) => {
    if (!documents.has(userId))
      documents.set(
        userId,
        read(userId, "cutiq:v2").catch((error) => {
          documents.delete(userId);
          throw error;
        }),
      );
    return documents.get(userId);
  };
  const core = {
    useUser(nextUser) {
      if (userId && nextUser !== userId) throw new Error("An account-bound store cannot change users.");
      activeUser = nextUser || null;
      documents.clear();
    },
    refreshLegacy() {
      documents.clear();
    },
    async get(key, { acceptRevision } = {}) {
      const userId = await owner();
      const row = await read(userId, key, acceptRevision);
      if (key === "setup") {
        const newer = await document(userId);
        return restoredSetup(
          row?.value,
          newer?.value,
          !!(
            newer?.updated_at &&
            (!row?.updated_at || newer.updated_at > row.updated_at)
          ),
        );
      }
      if (key.startsWith("log:"))
        return (
          restoredLogs(row ? [row] : [], await document(userId)).find(
            (l) => `log:${l.date}` === key,
          ) ?? null
        );
      return row?.value ?? null;
    },
    async getByPrefix(prefix, { acceptRevision = () => true } = {}) {
      const userId = await owner();
      const rows = [];
      const before = new Map(localWrites);
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await client
          .from("user_data")
          .select("key,value,updated_at")
          .eq("user_id", userId)
          .like("key", `${prefix}%`)
          .order("key")
          .range(offset, offset + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      const values = prefix === "log:"
        ? restoredLogs(rows, await document(userId))
        : rows.map((r) => r.value).filter(Boolean);
      const fetched = new Map(rows.map(row => [row.key, row.updated_at ?? null]));
      const scope = `${userId}:`;
      const keys = new Set(fetched.keys());
      for (const id of revisions.keys()) {
        if (id.startsWith(scope + prefix)) keys.add(id.slice(scope.length));
      }
      for (const key of keys) {
        const id = scope + key;
        if ((before.get(id)?.version ?? 0) === version(id) && acceptRevision(key)) {
          revisions.set(id, fetched.get(key) ?? null);
        }
      }
      return values;
    },
    async list(prefix) {
      if (prefix === "log:")
        return (await core.getByPrefix(prefix)).map((l) => `log:${l.date}`);
      const userId = await owner();
      const { data, error } = await client
        .from("user_data")
        .select("key")
        .eq("user_id", userId)
        .like("key", `${prefix}%`);
      if (error) throw error;
      return (data || []).map((r) => r.key);
    },
    async write(key, value, expectedUser) {
      // Resolve identity before queuing: signing out cannot redirect a pending write.
      const userId = await owner();
      const changedAccount = { ok: false, kind: "account" };
      if (expectedUser && expectedUser !== userId) return changedAccount;
      const id = `${userId}:${key}`;
      const captured = JSON.parse(JSON.stringify(value));
      const expectedRevision = revisions.get(id) ?? null;
      const localVersion = localWrites.get(id)?.version ?? 0;
      const previous = queues.get(id) || Promise.resolve();
      const next = previous
        .then(async () => {
          if (!userId || (expectedUser && userId !== expectedUser)) return changedAccount;
          if (!boundUserId && activeUser && activeUser !== userId) return changedAccount;
          if (client.auth.getSession) {
            const { data, error } = await client.auth.getSession();
            if (error || data?.session?.user?.id !== userId) return changedAccount;
          }
          // A later read cannot bless an earlier draft with a newer revision.
          // Only successful writes in this local queue can advance its base.
          const written = localWrites.get(id);
          const revision = written?.version > localVersion ? written.revision : expectedRevision;
          let savedRevision = new Date(
            Math.max(Date.now(), revision ? Date.parse(revision) + 1 : 0),
          ).toISOString();
          let conflict = false;
          if (revision) {
            const { data, error } = await client
              .from("user_data")
              .update({ value: captured, updated_at: savedRevision })
              .eq("user_id", userId)
              .eq("key", key)
              .eq("updated_at", revision)
              .select("key")
              .maybeSingle();
            if (error) throw error;
            conflict = !data;
          } else {
            const { error, status } = await client
              .from("user_data")
              .insert({ user_id: userId, key, value: captured, updated_at: savedRevision });
            conflict = status === 409 || error?.code === "23505" || /duplicate/i.test(error?.message ?? "");
            if (error && !conflict) throw error;
          }
          if (conflict) {
            const current = await read(userId, key, () => false);
            if (!current || !sameJSON(current.value, captured)) return { ok: false, kind: "conflict" };
            savedRevision = current.updated_at;
          }
          revisions.set(id, savedRevision);
          localWrites.set(id, {version:(written?.version ?? 0)+1,revision:savedRevision});
          return { ok: true };
        })
        .catch((error) => {
          console.error("Data save failed", error);
          return { ok: false, kind: "temporary" };
        });
      queues.set(id, next);
      const saved = await next;
      if (queues.get(id) === next) queues.delete(id);
      return saved;
    },
    async set(key, value, expectedUser) {
      return (await core.write(key, value, expectedUser)).ok;
    },
    async drain() {
      await Promise.all([...queues.values()]);
    },
  };
  return core;
}
