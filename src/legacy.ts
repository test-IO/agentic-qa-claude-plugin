import { resolve } from "node:path";
import { Store, type State } from "./store";
import { uniqueName } from "./url";

// Versions before 0.2.9 saved into the plugin's data folder, which Cowork gives a new path in every session
// (https://github.com/anthropics/claude-code/issues/51398). What is still there moves once into the store.
export function legacyDir(env: NodeJS.ProcessEnv): string | undefined {
  const dir = env.AGENTIC_QA_LEGACY_HOME?.trim();
  return dir && !dir.includes("${") ? dir : undefined;
}

export async function importLegacyData(store: Store, env: NodeJS.ProcessEnv): Promise<string[]> {
  const from = legacyDir(env);
  if (!from || resolve(from) === resolve(store.dir)) return [];

  const legacy = new Store(from);
  const old = legacy.snapshot();
  const hasData = old.instances.instances.length > 0 || Boolean(old.instances.configured);
  const imported = hasData ? await store.update((state) => merge(state, old)) : [];
  legacy.erase();
  return imported;
}

function merge(state: State, old: State): string[] {
  const file = state.instances;
  const wasEmpty = file.instances.length === 0;
  const imported: string[] = [];
  let oldDefault: string | undefined;

  for (const instance of old.instances.instances) {
    const saved = file.instances.find((existing) => existing.url === instance.url);
    const name = saved?.name ?? uniqueName(instance.name, file.instances.map((existing) => existing.name));
    if (!saved) {
      file.instances.push({ name, url: instance.url });
      imported.push(name);
    }
    if (!state.credentials[instance.url] && old.credentials[instance.url]) state.credentials[instance.url] = old.credentials[instance.url];
    if (instance.name === old.instances.default) oldDefault = name;
  }

  if (wasEmpty || !file.default) file.default = oldDefault ?? file.instances[0]?.name;
  file.configured ??= old.instances.configured;
  return imported;
}
