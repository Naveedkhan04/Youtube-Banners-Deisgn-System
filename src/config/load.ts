/**
 * Config loading. Accepts YAML or JSON; paths inside the config are resolved
 * relative to the config file, not the shell's cwd — otherwise `ybds build`
 * from a different directory silently loses every asset.
 */

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { ZodError } from 'zod';
import { ConfigSchema, formatIssues, resolveBanners, type Banner } from './schema.js';

export interface LoadedConfig {
  outDir: string;
  banners: Banner[];
  configPath: string;
}

export async function loadConfig(configPath: string): Promise<LoadedConfig> {
  const abs = path.resolve(configPath);
  if (!existsSync(abs)) {
    throw new Error(`Config not found: ${configPath}`);
  }

  const raw = await readFile(abs, 'utf8');
  let parsed: unknown;
  try {
    parsed = /\.ya?ml$/i.test(abs) ? YAML.parse(raw) : JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Could not parse ${path.basename(abs)}:\n  ${err instanceof Error ? err.message : String(err)}`
    );
  }

  /* Batch banners are validated inside resolveBanners (after the defaults
     merge), so its ZodError needs the same designer-readable formatting as
     the top-level parse. */
  let outDir: string;
  let banners: Banner[];
  try {
    const config = ConfigSchema.parse(parsed);
    ({ outDir, banners } = resolveBanners(config));
  } catch (err) {
    if (err instanceof ZodError) {
      throw new Error(
        `Invalid config in ${path.basename(abs)}:\n${formatIssues(err)}`
      );
    }
    throw err;
  }
  const configDir = path.dirname(abs);

  for (const banner of banners) {
    banner.assets = banner.assets.map((a) => ({
      ...a,
      path: path.resolve(configDir, a.path),
    }));
  }

  return {
    outDir: path.resolve(configDir, outDir),
    banners,
    configPath: abs,
  };
}
