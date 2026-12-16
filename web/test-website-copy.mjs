import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { parse } from 'yaml'
import { renderWikiSite } from './generate-wiki.mjs'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'

function extractVisibleWikiText(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
}

function walkHtmlFiles(dir) {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) results.push(...walkHtmlFiles(fullPath))
    else if (entry.isFile() && entry.name.endsWith('.html')) results.push(fullPath)
  }
  return results
}

test('authored website copy contains no semicolons', () => {
  const directory = new URL('./src/', import.meta.url)
  for (const name of readdirSync(directory).filter(name => /\.tsx?$/.test(name))) {
    const source = ts.createSourceFile(name, readFileSync(new URL(name, directory), 'utf8'), ts.ScriptTarget.Latest, true)
    function visit(node) {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        assert.ok(!node.text.includes(';'), `${name}:${line} contains a semicolon in website copy`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  const indexHtml = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
  assert.ok(!indexHtml.includes(';'), 'index.html contains a semicolon in website copy')
  const minionsRaw = parse(readFileSync(new URL('../data/minions.yml', import.meta.url), 'utf8'))
  assert.ok(!JSON.stringify(minionsRaw).includes(';'), 'minions.yml contains a semicolon in website copy')
  const minions = loadResolvedMinionCatalog()
  assert.ok(!JSON.stringify(minions).includes(';'), 'resolved minions catalog contains a semicolon in website copy')
  for (const skill of minions.planning_catalog.skills) {
    if (skill.context_tip === undefined) continue
    assert.ok(typeof skill.context_tip === 'string' && skill.context_tip.trim().length > 0, `${skill.id} context_tip must be a non-empty string`)
    assert.ok(!skill.context_tip.includes(';'), `${skill.id} context_tip contains a semicolon`)
  }
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.ok(!readme.includes(';'), 'README.md contains a semicolon in public prose')

  const { files: generatedWikiFiles } = renderWikiSite()
  assert.ok(generatedWikiFiles.has('wiki/guide/index.html'), 'renderWikiSite must emit wiki/guide/index.html')
  assert.ok(generatedWikiFiles.has('wiki/developers/index.html'), 'renderWikiSite must emit wiki/developers/index.html')
  for (const [relPath, content] of generatedWikiFiles) {
    if (!relPath.endsWith('.html')) continue
    const visible = extractVisibleWikiText(content)
    assert.ok(!visible.includes(';'), `${relPath} contains a semicolon in generated wiki prose`)
  }

  const distWikiDir = fileURLToPath(new URL('./dist/wiki/', import.meta.url))
  if (existsSync(distWikiDir)) {
    for (const filePath of walkHtmlFiles(distWikiDir)) {
      const visible = extractVisibleWikiText(readFileSync(filePath, 'utf8'))
      assert.ok(!visible.includes(';'), `${filePath} contains a semicolon in built wiki prose`)
    }
  }
})
