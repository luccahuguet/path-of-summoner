import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { parse } from 'yaml'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'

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
})
