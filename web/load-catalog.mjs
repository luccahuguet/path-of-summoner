// Node-side loader for data/minions.yml that resolves generated game-data $ref/$ref_levels
// directives, strips provenance, validates override anchors against REFERENCES.md, and
// fails loudly on stale overrides. Shared by Vite, check-data.mjs, CLI scripts, and tests.

import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { hasCatalogOverlayDirectives, resolveMinionCatalog } from './src/catalog-overlay.ts'

export const DEFAULT_MINIONS_PATH = fileURLToPath(new URL('../data/minions.yml', import.meta.url))
export const DEFAULT_REFERENCES_PATH = fileURLToPath(new URL('../REFERENCES.md', import.meta.url))

function resolveSafeGeneratedDataPath(minionsPath, relativePath) {
  if (
    typeof relativePath !== 'string' ||
    !relativePath.trim() ||
    isAbsolute(relativePath) ||
    relativePath.includes('\\') ||
    relativePath.includes('\0') ||
    relativePath.split('/').some(part => part === '' || part === '.' || part === '..')
  ) {
    throw new Error(`Invalid generated_data relative path: ${JSON.stringify(relativePath)}`)
  }
  const baseDir = resolve(dirname(minionsPath))
  const resolved = resolve(baseDir, relativePath)
  if (resolved !== baseDir && !resolved.startsWith(baseDir + sep)) {
    throw new Error(`generated_data path escapes catalog directory: ${JSON.stringify(relativePath)}`)
  }
  return resolved
}

export function resolveMinionCatalogWithMetadata(rawCatalog, {
  minionsPath = DEFAULT_MINIONS_PATH,
  referencesPath = DEFAULT_REFERENCES_PATH,
} = {}) {
  let generatedData = null
  let generatedDataPath = null

  if (rawCatalog && typeof rawCatalog === 'object' && !Array.isArray(rawCatalog) && Object.hasOwn(rawCatalog, 'generated_data')) {
    generatedDataPath = resolveSafeGeneratedDataPath(minionsPath, rawCatalog.generated_data)
    generatedData = JSON.parse(readFileSync(generatedDataPath, 'utf8'))
  }

  const referencesText = referencesPath === null ? undefined : readFileSync(referencesPath, 'utf8')
  const resolved = resolveMinionCatalog(rawCatalog, generatedData, { referencesText })
  return {
    resolved,
    generatedDataPath,
    referencesPath: referencesPath === null ? null : resolve(referencesPath),
  }
}

export function loadResolvedMinionCatalog({
  minionsPath = DEFAULT_MINIONS_PATH,
  referencesPath = DEFAULT_REFERENCES_PATH,
} = {}) {
  const resolvedMinionsPath = minionsPath instanceof URL ? fileURLToPath(minionsPath) : minionsPath
  const resolvedReferencesPath = referencesPath instanceof URL ? fileURLToPath(referencesPath) : referencesPath
  const rawCatalog = parseYaml(readFileSync(resolvedMinionsPath, 'utf8'))
  return resolveMinionCatalogWithMetadata(rawCatalog, {
    minionsPath: resolvedMinionsPath,
    referencesPath: resolvedReferencesPath,
  }).resolved
}

export { hasCatalogOverlayDirectives }
