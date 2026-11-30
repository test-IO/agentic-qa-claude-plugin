import type { Store } from "./store";
import { defaultName, normalizeMcpUrl, uniqueName } from "./url";

export interface SeedResult {
  added?: string;
  replaced?: string;
  error?: string;
}

export function configuredUrl(env: NodeJS.ProcessEnv): string | undefined {
  for (const value of [env.AGENTIC_QA_URL, env.CLAUDE_PLUGIN_OPTION_MCP_URL]) {
    const trimmed = value?.trim();
    if (trimmed && !trimmed.includes("${")) return trimmed;
  }
  return undefined;
}

export async function seedConfiguredInstance(store: Store, env: NodeJS.ProcessEnv): Promise<SeedResult> {
  const raw = configuredUrl(env);
  if (!raw) return {};

  let url: string;
  try {
    url = normalizeMcpUrl(raw);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  if (store.configured() === url) return {};

  return store.update((state) => {
    const file = state.instances;
    if (file.configured === url) return {};

    const previous = file.configured;
    file.configured = url;
    if (file.instances.some((instance) => instance.url === url)) return {};

    const old = previous ? file.instances.find((instance) => instance.url === previous) : undefined;
    const name = uniqueName(
      defaultName(url),
      file.instances.filter((instance) => instance !== old).map((instance) => instance.name),
    );

    if (old) {
      file.instances = file.instances.map((instance) => (instance === old ? { name, url } : instance));
      if (file.default === old.name) file.default = name;
      delete state.credentials[old.url];
      return { added: name, replaced: old.name };
    }

    file.instances.push({ name, url });
    if (!file.default) file.default = name;
    return { added: name };
  });
}
