export const name = "dsh-coop-catalog-probe";
export const inject = ["llm"];

function withTimeout(promise, ms, fallback) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

export function apply(ctx) {
  const exit = ctx.get("appExit") || ((code) => process.exit(code));
  void (async () => {
    try {
      const loader = ctx.get("loader");
      if (loader && typeof loader.settled === "function") {
        await withTimeout(loader.settled(), 4000, undefined);
      }
      // Give async credential-backed adapters (e.g. dsh-opencode-go) time to finish registering
      await new Promise((resolve) => setTimeout(resolve, 600));

      const providers = [];
      const seen = new Set();

      const activeList = typeof ctx.llm.listProviders === "function" ? ctx.llm.listProviders() : [];
      const activeEntries = [];
      for (const p of activeList) {
        if (!p || !p.id || seen.has(p.id)) continue;
        seen.add(p.id);
        activeEntries.push(p);
      }

      const activeProviders = await Promise.all(
        activeEntries.map(async (p) => {
          let models = [];
          try {
            const raw = await withTimeout(ctx.llm.listModels(p.id), 5000, []);
            models = (Array.isArray(raw) ? raw : [])
              .filter((m) => m && typeof m.id === "string" && m.id.trim())
              .map((m) => ({
                id: m.id.trim(),
                name: typeof m.name === "string" && m.name.trim() ? m.name.trim() : m.id.trim(),
              }));
          } catch {
            models = [];
          }
          return {
            id: p.id,
            name: typeof p.name === "string" && p.name.trim() ? p.name.trim() : p.id,
            active: true,
            models,
          };
        })
      );
      providers.push(...activeProviders);

      if (typeof ctx.llm.listConfigurableProviders === "function") {
        for (const c of ctx.llm.listConfigurableProviders()) {
          const id = c?.provider;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          providers.push({
            id,
            name: typeof c.displayName === "string" && c.displayName.trim() ? c.displayName.trim() : id,
            active: false,
            models: [],
          });
        }
      }

      process.stdout.write("__DSH_CATALOG_JSON__" + JSON.stringify({ providers }) + "\n");
      exit(0);
    } catch (err) {
      process.stderr.write(`dsh-coop-catalog-probe error: ${err?.message || err}\n`);
      exit(1);
    }
  })();
}
