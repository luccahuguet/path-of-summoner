import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { parse } from 'yaml'
import { chrome, distDir, openCdpChrome, serveDist } from './cdp-helper.mjs'
import { loadResolvedMinionCatalog } from './load-catalog.mjs'
import { formatSpectreBindLocation } from './src/minion-planning.ts'

const research = loadResolvedMinionCatalog()
const hasSmokeUrlFlag = process.argv.slice(2).some(arg => arg === '--url' || arg.startsWith('--url='))

export function parseSmokeUrlArg(argv = process.argv.slice(2)) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--url') {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) throw new Error('Missing URL after --url')
      return value
    }
    if (arg.startsWith('--url=')) {
      const value = arg.slice('--url='.length)
      if (!value) throw new Error('Missing URL after --url=')
      return value
    }
  }
  return null
}

export function resolveSmokeBypassHeaders(env = process.env) {
  const token = (typeof env?.VERCEL_PROTECTION_BYPASS === 'string' && env.VERCEL_PROTECTION_BYPASS.trim())
    || (typeof env?.VERCEL_AUTOMATION_BYPASS_SECRET === 'string' && env.VERCEL_AUTOMATION_BYPASS_SECRET.trim())
    || ''
  if (!token) return null
  return {
    'x-vercel-protection-bypass': token,
    'x-vercel-set-bypass-cookie': 'true',
  }
}

async function checkPage() {
  const report = { html: document.body.outerHTML }
  try {
    const form = document.querySelector('#minion-planning')
    const patchBadge = document.querySelector('.patch-badge')
    const heroScope = document.querySelector('.intro .scope-note')
    const step3El = document.querySelector('.planner-results')
    const step3Scope = step3El?.querySelector('.scope-note-inline')
    const step3Rect = step3El?.getBoundingClientRect()
    const step3ScopeRect = step3Scope?.getBoundingClientRect()
    const expectedScopeText = "Scores count only the minions' own automatic attacks. Command skills you trigger are not included."
    const assumptions = document.querySelector('.assumptions-panel')
    const assumptionsSummaryItems = [...assumptions?.querySelectorAll('.assumptions-summary li') ?? []].map(li => ({
      visible: Boolean(li.checkVisibility()),
      text: li.innerText,
      overflow: li.scrollWidth - li.clientWidth,
    }))
    const assumptionsFull = assumptions?.querySelector('details.assumptions-full')
    const assumptionsFullSummary = assumptionsFull?.querySelector(':scope > summary')
    const assumptionsList = assumptionsFull?.querySelector('.assumptions-list')
    const assumptionsInitiallyClosed = Boolean(assumptionsFull && !assumptionsFull.open)
    const assumptionsListHiddenInitially = Boolean(assumptionsList && !assumptionsList.checkVisibility())
    const assumptionsSummaryToggleText = assumptionsFullSummary?.innerText ?? ''
    const assumptionsSummaryToggleVisible = Boolean(assumptionsFullSummary?.checkVisibility())
    assumptionsFullSummary?.click()
    const assumptionsOpenAfterClick = Boolean(assumptionsFull?.open)
    const assumptionsListVisibleAfterClick = Boolean(assumptionsList?.checkVisibility())
    const assumptionsExpandedText = assumptions?.innerText ?? ''
    const assumptionsExpandedOverflow = assumptions ? assumptions.scrollWidth - assumptions.clientWidth : -1
    const assumptionsExpandedPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
    assumptionsFullSummary?.click()
    const assumptionsClosedAfterSecondClick = Boolean(assumptionsFull && !assumptionsFull.open)
    const assumptionsListHiddenAfterSecondClick = Boolean(assumptionsList && !assumptionsList.checkVisibility())
    report.shell = {
      title: document.title,
      brand: document.querySelector('.masthead')?.innerText ?? '',
      hasNav: Boolean(document.querySelector('.page-nav')),
      hasJournalError: Boolean(document.querySelector('.journal-error')),
      patchBadge: { visible: Boolean(patchBadge?.checkVisibility()), text: patchBadge?.innerText ?? '' },
      heroScopeExists: Boolean(heroScope),
      scopeNoteCount: document.body.innerText.split(expectedScopeText).length - 1,
      scopeNoteElementCount: document.querySelectorAll('.scope-note, .scope-note-inline').length,
      step3Scope: {
        visible: Boolean(step3Scope?.checkVisibility()),
        text: step3Scope?.innerText ?? '',
        withinFirstScreenOfResults: Boolean(step3Rect && step3ScopeRect && step3ScopeRect.top >= step3Rect.top && (step3ScopeRect.bottom - step3Rect.top) <= window.innerHeight),
        overflow: step3Scope ? step3Scope.scrollWidth - step3Scope.clientWidth : -1,
      },
      assumptions: {
        visible: Boolean(assumptions?.checkVisibility()),
        insideDetails: Boolean(assumptions?.closest('details')),
        text: assumptions?.innerText ?? '',
        summaryItems: assumptionsSummaryItems,
        fullDetails: {
          exists: Boolean(assumptionsFull),
          initiallyClosed: assumptionsInitiallyClosed,
          listHiddenInitially: assumptionsListHiddenInitially,
          summaryVisible: assumptionsSummaryToggleVisible,
          summaryText: assumptionsSummaryToggleText,
          openAfterClick: assumptionsOpenAfterClick,
          listVisibleAfterClick: assumptionsListVisibleAfterClick,
          expandedText: assumptionsExpandedText,
          expandedOverflow: assumptionsExpandedOverflow,
          expandedPageOverflow: assumptionsExpandedPageOverflow,
          closedAfterSecondClick: assumptionsClosedAfterSecondClick,
          listHiddenAfterSecondClick: assumptionsListHiddenAfterSecondClick,
        },
        limitCount: assumptions?.querySelectorAll('.assumptions-list li').length ?? 0,
      },
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      floatingBarInitiallyHidden: !document.querySelector('.floating-action-bar'),
      oldStaleNoticePresent: document.body.innerText.includes('Compare or Save inputs to apply the current overrides.'),
    }
    report.warriorDefault = {
      autoButton: Boolean(form.elements.namedItem('warrior-level-custom')),
      text: document.querySelector('[data-level-control="warrior"] .minion-level-readout')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
      resetVisible: Boolean(form.elements.namedItem('warrior-level-reset')),
      resetAllVisible: Boolean(form.elements.namedItem('reset-all-levels')),
      oldControlsAbsent: !form.elements.namedItem('warrior-follow-common') && !form.elements.namedItem('warrior-level') && !form.elements.namedItem('warrior-level-slider') && !document.querySelector('.per-skill-levels'),
    }
    const reveal = element => { for (let details = element.closest('details'); details; details = details.parentElement?.closest('details')) details.open = true }
    const advanced = document.querySelector('.generated-advanced')
    const steps = [...document.querySelectorAll('.planner-step')]
    report.steps = steps.map(step => ({
      heading: step.querySelector('h2')?.innerText ?? '',
      visible: Boolean(step.checkVisibility()),
      overflow: step.scrollWidth - step.clientWidth,
    }))
    report.inputSections = {
      stepHeadings: [...form.querySelectorAll('.planner-step > .step-heading h2')].map(h2 => h2.textContent),
      coreVisible: ['spirit', 'effective-level', 'gem-level-bonus', 'quality', 'support-sockets', 'max-support-gems', 'require-full-supports'].every(name => {
        const el = form.elements.namedItem(name)
        return Boolean(el?.checkVisibility()) && !el.closest('.generated-advanced')
      }) && ['rattling', 'stoic', 'other'].every(value => {
        const radio = form.querySelector(`input[name="sceptre-type"][value="${value}"]`)
        return Boolean(radio?.checkVisibility()) && !radio.closest('.generated-advanced')
      }) && ['spirit-helper-sceptre-base', 'spirit-helper-sceptre-increased'].every(name => !document.querySelector(`[name="${name}"]`)),
      ullrCollapsedInStep1: (() => {
        const el = form.elements.namedItem('bones-of-ullr-efficiency')
        const drawer = el?.closest('details.gear-reservation')
        return Boolean(drawer && !drawer.open && !el.checkVisibility() && drawer.closest('[data-step="step1"]'))
      })(),
      movedInsideAdvanced: ['enemy-level', 'frost-mage-base-spirit', 'wolf-pack-base-spirit', 'frost-wraith-base-spirit', 'lightning-wraith-base-spirit'].every(name => {
        const el = form.elements.namedItem(name)
        return Boolean(el?.closest('.generated-advanced')) && !el.checkVisibility()
      }),
      nested: [...advanced.querySelectorAll('details')].map(details => ({ title: details.querySelector('summary').textContent, closed: !details.open })),
      filePicker: Boolean(form.querySelector('input[type="file"]')),
      svgIcons: [
        ...['spirit', 'bones-of-ullr-efficiency', 'effective-level', 'gem-level-bonus', 'quality', 'support-sockets', 'max-support-gems'].map(name => {
          const el = form.elements.namedItem(name)
          const svg = el?.closest('label')?.querySelector('svg.input-icon')
          return {
            name,
            present: Boolean(svg),
            width: svg?.getAttribute('width'),
            height: svg?.getAttribute('height'),
            stroke: svg?.getAttribute('stroke'),
            fill: svg?.getAttribute('fill'),
            strokeWidth: svg?.getAttribute('stroke-width'),
            ariaHidden: svg?.getAttribute('aria-hidden'),
          }
        }),
        (() => {
          const svg = form.querySelector('.sceptre-group > legend svg.input-icon')
          return {
            name: 'sceptre-group',
            present: Boolean(svg),
            width: svg?.getAttribute('width'),
            height: svg?.getAttribute('height'),
            stroke: svg?.getAttribute('stroke'),
            fill: svg?.getAttribute('fill'),
            strokeWidth: svg?.getAttribute('stroke-width'),
            ariaHidden: svg?.getAttribute('aria-hidden'),
          }
        })(),
      ],
    }
    const step1 = form.querySelector('[data-step="step1"]')
    const step2 = form.querySelector('[data-step="step2"]')
    const step2Grid = step2.querySelector('.planning-options-grid')
    const step2GridRect = step2Grid.getBoundingClientRect()
    const step2Cells = [...step2Grid.children].map(el => el.getBoundingClientRect())
    const toggleBarRect = step2.querySelector('.planning-toggle-bar').getBoundingClientRect()
    report.step2Grid = {
      cellCount: step2Cells.length,
      gridWidth: step2GridRect.width,
      toggleBarWidth: toggleBarRect.width,
      cells: step2Cells.map(r => ({ left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), bottom: Math.round(r.bottom) })),
    }
    const step1SummaryEl = step1.querySelector('.step-collapsed-summary')
    const step2SummaryEl = step2.querySelector('.step-collapsed-summary')
    const step1LedeEl = step1.querySelector('.step-lede')
    const step2LedeEl = step2.querySelector('.step-lede')
    const step1Initial = { open: step1.open, bodyVisible: step1.querySelector('.step-body').checkVisibility(), ledeVisible: step1LedeEl.checkVisibility(), summaryVisible: step1SummaryEl.checkVisibility(), stored: localStorage.getItem('path-of-summoner:steps-open:v1') }
    const step2Initial = { open: step2.open, bodyVisible: step2.querySelector('.step-body').checkVisibility(), ledeVisible: step2LedeEl.checkVisibility(), summaryVisible: step2SummaryEl.checkVisibility() }
    step1.querySelector(':scope > summary').click()
    await new Promise(resolve => setTimeout(resolve, 20))
    const step1Collapsed = { open: step1.open, bodyVisible: step1.querySelector('.step-body').checkVisibility(), ledeVisible: step1LedeEl.checkVisibility(), summaryVisible: step1SummaryEl.checkVisibility(), summaryText: step1SummaryEl.innerText, overflow: step1.scrollWidth - step1.clientWidth, stored: localStorage.getItem('path-of-summoner:steps-open:v1') }
    step2.querySelector(':scope > summary').click()
    await new Promise(resolve => setTimeout(resolve, 20))
    const step2Collapsed = { open: step2.open, bodyVisible: step2.querySelector('.step-body').checkVisibility(), ledeVisible: step2LedeEl.checkVisibility(), summaryVisible: step2SummaryEl.checkVisibility(), summaryText: step2SummaryEl.innerText, overflow: step2.scrollWidth - step2.clientWidth, stored: localStorage.getItem('path-of-summoner:steps-open:v1') }
    step1.querySelector(':scope > summary').click()
    step2.querySelector(':scope > summary').click()
    await new Promise(resolve => setTimeout(resolve, 20))
    const stepsReopened = { step1Open: step1.open, step2Open: step2.open, stored: localStorage.getItem('path-of-summoner:steps-open:v1') }
    localStorage.removeItem('path-of-summoner:steps-open:v1')
    report.stepCollapse = { step1Initial, step2Initial, step1Collapsed, step2Collapsed, stepsReopened }
    report.hintsText = `${step1.innerText}\n${step2.innerText}`
    report.disclosures = [['.spirit-helper', '.generated-detail', false], ['.minion-pool', '.minion-pool-columns', true], ['.generated-advanced', '.generated-detail', false], ['.planning-values', 'dl', false]].map(([selector, contentSelector, expectedOpen]) => {
      const details = document.querySelector(selector), summary = details.querySelector('summary')
      const content = details.querySelector(contentSelector)
      const initial = details.open === expectedOpen && content.checkVisibility() === expectedOpen
      summary.focus()
      const focused = document.activeElement === summary
      let opened, collapsed
      if (expectedOpen) {
        summary.click()
        collapsed = !details.open && !content.checkVisibility()
        summary.click()
        opened = details.open && content.checkVisibility()
      } else {
        summary.click()
        opened = details.open && content.checkVisibility()
        summary.click()
        collapsed = !details.open && !content.checkVisibility()
        summary.click()
      }
      return { selector, expectedOpen, initial, focused, opened, collapsed }
    })
    const sceptreGroup = document.querySelector('.sceptre-group')
    const spiritHelper = document.querySelector('.spirit-helper')
    const sceptreGroupInputs = [...sceptreGroup.querySelectorAll('input')]
    const sceptreSpiritInputs = [...sceptreGroup.querySelectorAll('input[type="number"]')]
    const helperInputs = [...spiritHelper.querySelectorAll('input[type="number"]')]
    const setHelper = (name, value) => {
      const input = spiritHelper.querySelector(`[name="${name}"]`)
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setHelper('spirit-helper-sceptre', '115')
    const sceptreHelperSummary = spiritHelper.querySelector('summary')?.innerText ?? ''
    setHelper('spirit-helper-campaign', '100')
    setHelper('spirit-helper-amulet', '40')
    setHelper('spirit-helper-beidats-will', '818')
    setHelper('spirit-helper-other', '10')
    const helperSummaryText = spiritHelper.querySelector('.spirit-helper-summary')?.innerText ?? ''
    spiritHelper.querySelector('[name="use-spirit-total"]').click()
    const sceptreRadio = value => form.querySelector(`input[name="sceptre-type"][value="${value}"]`)
    const sidebarSpiritSmall = () => document.querySelector('.setup-sidebar-summary > div small')?.innerText ?? ''
    const sceptreInitialChecked = sceptreRadio('rattling').checked
    const sceptreNoteBefore = sidebarSpiritSmall()
    sceptreRadio('rattling').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const sceptreNoteRattling = sidebarSpiritSmall()
    const sceptreRattlingChecked = sceptreRadio('rattling').checked
    sceptreRadio('other').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const sceptreNoteOther = sidebarSpiritSmall()
    const sceptreOtherChecked = sceptreRadio('other').checked
    sceptreRadio('stoic').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const stoicDisciplineInitial = Boolean(form.elements.namedItem('discipline-aura')?.checked)
    const sceptreNoteStoicOff = sidebarSpiritSmall()
    form.elements.namedItem('discipline-aura').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const discLevelInput = form.elements.namedItem('discipline-level')
    discLevelInput.value = '5'
    discLevelInput.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 0))
    const sceptreNoteStoicLv5 = sidebarSpiritSmall()
    const sceptreGroupOverflowStoic = sceptreGroup.scrollWidth - sceptreGroup.clientWidth
    sceptreRadio('rattling').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const sceptreNoteRechecked = sidebarSpiritSmall()
    const sceptreRecheckedState = sceptreRadio('rattling').checked
    report.spiritHelper = {
      inputCount: helperInputs.length,
      inputNames: helperInputs.map(input => input.getAttribute('name')),
      sceptreGroupInputs: sceptreGroupInputs.map(input => ({ name: input.getAttribute('name'), type: input.type, value: input.value })),
      sceptreInputCount: sceptreSpiritInputs.length,
      hasLegacySceptreInputs: Boolean(document.querySelector('[name="spirit-helper-sceptre-base"], [name="spirit-helper-sceptre-increased"]')),
      hasUnsourcedMax: helperInputs.some(input => input.hasAttribute('max')),
      sceptreGroupOverflow: sceptreGroup.scrollWidth - sceptreGroup.clientWidth,
      sceptreGroupOverflowStoic,
      sceptreHelperSummary,
      sceptreToggle: {
        initialChecked: sceptreInitialChecked,
        before: sceptreNoteBefore,
        rattling: sceptreNoteRattling,
        rattlingChecked: sceptreRattlingChecked,
        other: sceptreNoteOther,
        otherChecked: sceptreOtherChecked,
        stoicDisciplineInitial,
        stoicOff: sceptreNoteStoicOff,
        stoicLv5: sceptreNoteStoicLv5,
        rechecked: sceptreNoteRechecked,
        recheckedState: sceptreRecheckedState,
      },
      text: spiritHelper.innerText,
      summaryText: helperSummaryText,
      appliedSpirit: form.elements.namedItem('spirit').value,
      overridesText: document.querySelector('[aria-label="Current overrides"]').innerText,
      overflow: spiritHelper.scrollWidth - spiritHelper.clientWidth,
    }
    for (const input of helperInputs) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })) }
    const spiritField = form.elements.namedItem('spirit')
    // A high draft shows the calm hint. Clearing it again before the quiet pause keeps the default search.
    spiritField.value = '1500'
    spiritField.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 0))
    const highHint = form.querySelector('.spirit-high-hint'), spiritLabel = spiritField.closest('label')
    const hintRect = highHint?.getBoundingClientRect(), labelRect = spiritLabel.getBoundingClientRect()
    report.spiritHighHint = {
      visible: Boolean(highHint?.checkVisibility()), text: highHint?.innerText ?? '', role: highHint?.getAttribute('role') ?? null,
      overflow: highHint ? highHint.scrollWidth - highHint.clientWidth : -1, labelOverflow: spiritLabel.scrollWidth - spiritLabel.clientWidth,
      stepOverflow: step1.scrollWidth - step1.clientWidth, pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      insideLabel: Boolean(hintRect && hintRect.left >= labelRect.left - 1 && hintRect.right <= labelRect.right + 1),
      alerts: [...document.querySelectorAll('[role="alert"]')].filter(node => node.checkVisibility()).length,
    }
    spiritField.value = ''
    spiritField.dispatchEvent(new Event('input', { bubbles: true }))
    spiritHelper.open = false
    for (let attempt = 0; attempt < 200 && !document.querySelector('#generated-minion-options .army-card'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    const cards = [...document.querySelectorAll('#generated-minion-options .army-card')]
    const copiedTexts = []
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { copiedTexts.push(value) } } })
    const spectreCards = []
    try {
      for (const card of cards) {
        const hasSpectre = Boolean(card.querySelector('.army-mix [data-minion="Frost Wraith"], .army-mix [data-minion="Lightning Wraith"]'))
        const details = card.querySelector(':scope > details')
        const chip = card.querySelector('[name="spectre-estimate"]')
        const note = chip ? document.getElementById(chip.getAttribute('aria-controls')) : null
        const cardRect = card.getBoundingClientRect()
        const chipRect = chip?.getBoundingClientRect()
        const collapsedVisible = Boolean(chip?.checkVisibility())
        let chipOneLine = false
        if (chip) {
          const range = document.createRange()
          range.selectNodeContents(chip)
          chipOneLine = new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size === 1
        }
        const chipInsideCard = Boolean(chip && chipRect.left >= cardRect.left - 1 && chipRect.right <= cardRect.right + 1)
        const chipOverflow = chip ? chip.scrollWidth - chip.clientWidth : 0
        const chipInSummary = Boolean(chip?.closest('summary'))
        const noteHiddenInitially = Boolean(note && !note.checkVisibility())
        let expandedVisible = false, noteShownOnTap = false, noteHiddenOnSecondTap = false, cardStayedClosed = false, noteText = '', noteOverflow = 0, expandedAttr = ''
        if (chip && details) {
          details.open = true
          expandedVisible = Boolean(chip.checkVisibility())
          details.open = false
          chip.click()
          await new Promise(resolve => setTimeout(resolve, 10))
          noteShownOnTap = Boolean(note?.checkVisibility())
          expandedAttr = chip.getAttribute('aria-expanded') ?? ''
          cardStayedClosed = !details.open
          noteText = note?.innerText ?? ''
          noteOverflow = note ? note.scrollWidth - note.clientWidth : 0
          chip.click()
          await new Promise(resolve => setTimeout(resolve, 10))
          noteHiddenOnSecondTap = Boolean(note && !note.checkVisibility())
        }
        const beforeCopies = copiedTexts.length
        card.querySelector('[name="copy-combination"]')?.click()
        await new Promise(resolve => setTimeout(resolve, 10))
        spectreCards.push({
          hasSpectre,
          hasChip: Boolean(chip),
          hasOldBox: Boolean(card.querySelector('.spectre-warning-tag, .spectre-warning-label')),
          chipText: chip?.innerText ?? '',
          chipTitle: chip?.title ?? '',
          chipTag: chip?.tagName ?? '',
          chipInSummary,
          chipOneLine,
          chipInsideCard,
          chipOverflow,
          collapsedVisible,
          expandedVisible,
          noteHiddenInitially,
          noteShownOnTap,
          noteHiddenOnSecondTap,
          expandedAttr,
          cardStayedClosed,
          noteText,
          noteOverflow,
          copied: copiedTexts[beforeCopies] ?? '',
        })
      }
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
      else delete navigator.clipboard
    }
    report.spectreTags = spectreCards
    report.budgetBars = {
      cardCount: cards.length,
      pageOverflowWithCards: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      armyBudgetCount: document.querySelectorAll('.army-card .army-budget').length,
      headers: cards.map(card => {
        const heading = card.querySelector('.army-heading')
        const overview = heading?.querySelector('.army-overview')
        const cs = heading ? getComputedStyle(heading) : null
        const tracks = cs ? cs.gridTemplateColumns.trim().split(/\s+/).filter(Boolean) : []
        const headingRect = heading?.getBoundingClientRect()
        const overviewRect = overview?.getBoundingClientRect()
        const paddingRight = cs ? parseFloat(cs.paddingRight) || 0 : 0
        const columnGap = cs ? parseFloat(cs.columnGap) || 0 : 0
        const chevronTrack = tracks.length ? parseFloat(tracks[tracks.length - 1]) || 0 : 0
        const trailingSpace = headingRect && overviewRect ? headingRect.right - paddingRight - overviewRect.right : -1
        return {
          childCount: heading?.children.length ?? 0,
          trackCount: tracks.length,
          overflow: heading ? heading.scrollWidth - heading.clientWidth : -1,
          trailingGapDelta: Math.abs(trailingSpace - (columnGap + chevronTrack)),
          hasArmyBudget: Boolean(heading?.querySelector('.army-budget')),
        }
      }),
      bars: cards.map(card => {
        const bar = card.querySelector('.spirit-budget-bar')
        const fill = bar?.querySelector('.spirit-budget-fill')
        const meter = bar?.querySelector('[role="meter"]')
        return {
          visible: Boolean(bar?.checkVisibility()),
          used: Number(bar?.getAttribute('data-spirit-used')),
          total: Number(bar?.getAttribute('data-spirit-total')),
          remaining: Number(bar?.getAttribute('data-spirit-remaining')),
          width: fill?.style.width ?? '',
          meterMax: meter?.getAttribute('aria-valuemax') ?? '',
          text: bar?.innerText ?? '',
        }
      }),
    }
    report.attribution = cards.map(card => {
      const details = card.querySelector(':scope > details')
      const hiddenWhileCollapsed = [...card.querySelectorAll('.minion-attribution, .spirit-breakpoints, .fit-breakdown')].every(block => !block.checkVisibility())
      details.open = true
      const cardRect = card.getBoundingClientRect()
      const blocks = [...card.querySelectorAll('.minion-attribution')].map(block => {
        const rect = block.getBoundingClientRect(), fill = block.querySelector('.attribution-fill')
        return {
          visible: block.checkVisibility(), inSummary: Boolean(block.closest('summary')), inLineup: Boolean(block.closest('.generated-lineup')),
          overflow: block.scrollWidth - block.clientWidth, insideCard: rect.left >= cardRect.left - 1 && rect.right <= cardRect.right + 1,
          text: block.innerText, fillWidth: fill?.style.width ?? '', tagsOverflow: [...block.querySelectorAll('.attribution-tag')].map(tag => tag.getBoundingClientRect().right - cardRect.right),
        }
      })
      const breakpoints = [...card.querySelectorAll('.spirit-breakpoints')].map(block => {
        const rect = block.getBoundingClientRect()
        return { visible: block.checkVisibility(), inSummary: Boolean(block.closest('summary')), inDetail: Boolean(block.closest('.generated-detail')), overflow: block.scrollWidth - block.clientWidth, insideCard: rect.left >= cardRect.left - 1 && rect.right <= cardRect.right + 1, text: block.innerText }
      })
      const formulas = [...card.querySelectorAll('.fit-breakdown')].map(block => {
        const rect = block.getBoundingClientRect()
        return { visible: block.checkVisibility(), inSummary: Boolean(block.closest('summary')), inDetail: Boolean(block.closest('.generated-detail')), overflow: block.scrollWidth - block.clientWidth, insideCard: rect.left >= cardRect.left - 1 && rect.right <= cardRect.right + 1, text: block.innerText }
      })
      const fitLabelEl = card.querySelector('.army-score .army-score-label')
      const statChips = [...card.querySelectorAll('.generated-stats > div')].map(chip => {
        const r = chip.getBoundingClientRect()
        const unit = chip.querySelector('.army-stat-unit')
        return {
          visible: Boolean(chip.checkVisibility()) && Boolean(unit?.checkVisibility()),
          text: (chip.querySelector('dd')?.innerText ?? '').replace(/\s+/g, ' ').trim(),
          overflow: chip.scrollWidth - chip.clientWidth,
          insideCard: r.left >= cardRect.left - 1 && r.right <= cardRect.right + 1,
        }
      })
      const tc = card.querySelector('.theorycrafter-details')
      const tcSummary = tc?.querySelector(':scope > summary')
      const tcSummaryText = tcSummary?.innerText.trim() ?? ''
      const tcBody = tc?.querySelector('.theorycrafter-body')
      const tcInitiallyClosed = Boolean(tc && !tc.open)
      const tcBodyHiddenInitially = Boolean(tcBody && !tcBody.checkVisibility())
      const lineupText = card.querySelector('.generated-lineup')?.innerText ?? ''
      tcSummary?.click()
      const tcOpenAfterClick = Boolean(tc?.open)
      const tcBodyVisibleAfterClick = Boolean(tcBody?.checkVisibility())
      const tcBodyText = tcBody?.innerText ?? ''
      const tcOverflow = tc ? tc.scrollWidth - tc.clientWidth : -1
      const tcPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
      const fullCardText = card.innerText
      tcSummary?.click()
      const tcClosedAfterSecondClick = Boolean(tc && !tc.open)
      const pageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
      details.open = false
      return {
        hiddenWhileCollapsed, summaryText: card.querySelector('summary').innerText, blocks, breakpoints, formulas, pageOverflow,
        hasArmyCode: Boolean(card.querySelector('.army-code')),
        fitLabel: { visible: Boolean(fitLabelEl?.checkVisibility()), text: fitLabelEl?.innerText.trim() ?? '', ariaLabel: card.querySelector('.army-score')?.getAttribute('aria-label') ?? '' },
        statChips,
        lineupText,
        fullCardText,
        theorycrafter: {
          exists: Boolean(tc),
          summaryText: tcSummaryText,
          initiallyClosed: tcInitiallyClosed,
          bodyHiddenInitially: tcBodyHiddenInitially,
          openAfterClick: tcOpenAfterClick,
          bodyVisibleAfterClick: tcBodyVisibleAfterClick,
          bodyText: tcBodyText,
          overflow: tcOverflow,
          pageOverflow: tcPageOverflow,
          closedAfterSecondClick: tcClosedAfterSecondClick,
        },
      }
    })
    // Calculation trace: collapsed by default, rendered only when opened, and no wider than the viewport.
    {
      const card = cards[0], details = card.querySelector(':scope > details'), tc = card.querySelector('.theorycrafter-details')
      details.open = true
      tc.open = true
      const trace = tc.querySelector('.calculation-trace')
      const initiallyClosed = Boolean(trace && !trace.open), emptyWhileClosed = !trace?.querySelector('.trace-body')
      if (trace) trace.open = true
      await new Promise(resolve => setTimeout(resolve, 50))
      for (const section of trace?.querySelectorAll('.trace-section') ?? []) section.open = true
      await new Promise(resolve => setTimeout(resolve, 20))
      report.calculationTrace = {
        exists: Boolean(trace), initiallyClosed, emptyWhileClosed,
        sections: trace?.querySelectorAll('.trace-section').length ?? 0, tags: trace?.querySelectorAll('.trace-tag').length ?? 0,
        text: trace?.innerText ?? '', overflow: trace ? trace.scrollWidth - trace.clientWidth : -1,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      for (const section of trace?.querySelectorAll('.trace-section') ?? []) section.open = false
      if (trace) trace.open = false
      tc.open = false
      details.open = false
    }
    // Priority sits beside Rank for in the Step 3 toolbar and never widens the page.
    {
      const priority = document.querySelector('#army-objective'), ranking = document.querySelector('#army-ranking')
      const toolbar = document.querySelector('.lineups-toolbar'), toolbarRect = toolbar.getBoundingClientRect()
      const label = priority?.closest('label'), rect = label?.getBoundingClientRect(), selectRect = priority?.getBoundingClientRect()
      report.priority = {
        exists: Boolean(priority), visible: Boolean(priority?.checkVisibility()), value: priority?.value ?? '',
        labelText: label?.innerText.split('\n')[0].trim() ?? '', accessibleName: priority?.getAttribute('aria-label') ?? '',
        options: [...priority?.options ?? []].map(option => option.text),
        sameControls: priority?.closest('.army-controls') === ranking?.closest('.army-controls'),
        followsRanking: ranking?.closest('label')?.nextElementSibling === label,
        insideToolbar: Boolean(rect && rect.left >= toolbarRect.left - 1 && rect.right <= toolbarRect.right + 1 && selectRect.right <= toolbarRect.right + 1),
        overflow: label ? label.scrollWidth - label.clientWidth : -1, toolbarOverflow: toolbar.scrollWidth - toolbar.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    }
    // Compare my current army: collapsed by default, opened by a card's Load into sandbox button.
    {
      const sandbox = document.querySelector('.custom-army-sandbox')
      const scroll = [window.scrollX, window.scrollY]
      const initiallyClosed = Boolean(sandbox && !sandbox.open)
      const aboveCards = Boolean(sandbox && cards[0] && sandbox.compareDocumentPosition(cards[0]) & Node.DOCUMENT_POSITION_FOLLOWING)
      const load = cards[0]?.querySelector('button[name="load-into-sandbox"]')
      const loadRect = load?.getBoundingClientRect(), firstCardRect = cards[0]?.getBoundingClientRect()
      const loadButton = { visible: Boolean(load?.checkVisibility()), inSummary: Boolean(load?.closest('summary')), insideCard: Boolean(loadRect && loadRect.left >= firstCardRect.left - 1 && loadRect.right <= firstCardRect.right + 1) }
      const card1Details = cards[0]?.querySelector(':scope > details')
      if (card1Details) card1Details.open = true
      const card1LineupRows = [...(cards[0]?.querySelectorAll('.generated-lineup > li') ?? [])].map(li => ({
        group: li.querySelector('.minion-attribution')?.getAttribute('data-group') ?? '',
        supports: [...li.querySelectorAll('.generated-supports > li')].map(slot => {
          const t = slot.innerText.trim()
          return t === 'Empty slot' ? '' : t
        }),
      }))
      if (card1Details) card1Details.open = false
      load?.click()
      await new Promise(resolve => setTimeout(resolve, 50))
      const measure = () => {
        const rect = sandbox.getBoundingClientRect()
        return {
          open: sandbox.open,
          rows: sandbox.querySelectorAll('.sandbox-row').length,
          rowOrder: [...sandbox.querySelectorAll('.sandbox-row')].map(row => ({
            group: row.querySelector('select[name^="sandbox-group-"]')?.value ?? '',
            supports: [...row.querySelectorAll('select[name^="sandbox-support-"]')].map(sel => sel.value),
            supportLabels: [...row.querySelectorAll('.sandbox-support-field')].map(field => {
              const span = field.querySelector('span')
              const r = field.getBoundingClientRect()
              return {
                text: span?.innerText.trim() ?? '',
                visible: Boolean(span?.checkVisibility()),
                overflow: field.scrollWidth - field.clientWidth,
                inside: r.left >= rect.left - 1 && r.right <= rect.right + 1,
              }
            }),
          })),
          badge: sandbox.querySelector('.sandbox-badge')?.innerText ?? '',
          result: sandbox.querySelector('.sandbox-result')?.innerText ?? '',
          overflow: sandbox.scrollWidth - sandbox.clientWidth,
          rowOverflow: Math.max(0, ...[...sandbox.querySelectorAll('.sandbox-row, .sandbox-supports, .sandbox-stats, .sandbox-actions')].map(el => el.scrollWidth - el.clientWidth)),
          controlsInside: [...sandbox.querySelectorAll('select, input, button')].every(el => { const r = el.getBoundingClientRect(); return r.left >= rect.left - 1 && r.right <= rect.right + 1 }),
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      }
      const loaded = measure()
      const count = sandbox.querySelector('input[name^="sandbox-count-"]')
      count.value = '40'
      count.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise(resolve => setTimeout(resolve, 20))
      const infeasible = measure()
      sandbox.querySelector('button[name="sandbox-clear"]')?.click()
      await new Promise(resolve => setTimeout(resolve, 20))
      const cleared = measure()
      sandbox.open = false
      await new Promise(resolve => setTimeout(resolve, 20))
      window.scrollTo(...scroll)
      report.sandbox = { initiallyClosed, aboveCards, loadButton, card1LineupRows, loaded, infeasible, cleared }
    }
    report.duplicateSummary = Boolean(document.querySelector('[aria-label="Saved values"]'))
    // Measure every .planning-toggle (Step 2, Advanced options, reservation passives, Pierce follow-up) for clean hint line breaks.
    report.toggleLineBreaks = [...form.querySelectorAll('.planning-toggle')].map(label => {
      reveal(label)
      const input = label.querySelector('input')
      const span = label.querySelector('span')
      const small = span.querySelector('small')
      const titleNode = [...span.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0)
      const range = document.createRange()
      range.selectNode(titleNode)
      const titleRect = range.getBoundingClientRect()
      const smallRect = small.getBoundingClientRect()
      return {
        name: input?.name ?? '',
        titleBottom: titleRect.bottom,
        smallTop: smallRect.top,
        titleHeight: titleRect.height,
        smallHeight: smallRect.height,
        onNewLine: smallRect.top >= titleRect.bottom - 1,
        overflow: label.scrollWidth - label.clientWidth,
      }
    })
    let submitted = 0
    form.addEventListener('submit', () => submitted++)
    const exportDraft = () => {
      const createObjectURL = URL.createObjectURL, click = HTMLAnchorElement.prototype.click
      let exports = 0
      URL.createObjectURL = () => { exports++; return 'blob:planning-check' }
      HTMLAnchorElement.prototype.click = () => {}
      try {
        for (const format of ['json', 'yaml']) document.querySelector(`[name="export-planning-${format}"]`).click()
      } finally { URL.createObjectURL = createObjectURL; HTMLAnchorElement.prototype.click = click }
      return exports
    }
    report.validation = [['effective-level', '', ''], ['bones-of-ullr-efficiency', '25.5', 'save-inputs'], ['max-support-gems', '1.5', 'save-inputs'], ['pack-targets', '0', 'save-inputs'], ['sniper-present', '101', ''], ['frost-mage-base-spirit', '1.5', ''], ['frost-wraith-base-spirit', '1.5', '']].map(([name, value, submitter]) => {
      const input = form.elements.namedItem(name)
      const previous = input.value
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const disclosures = []
      for (let details = input.closest('details'); details; details = details.parentElement?.closest('details')) disclosures.push(details)
      for (const details of disclosures) details.open = false
      document.querySelector(`button[type="submit"][form="minion-planning"]${submitter ? `[name="${submitter}"]` : ':not([name])'}`).click()
      const result = { name, invalid: !input.validity.valid, revealed: disclosures.every(details => details.open), focused: document.activeElement === input, submitted, saved: localStorage.getItem('path-of-summoner:inputs:v1') }
      if (name === 'effective-level') report.missingLevel = { exports: exportDraft(), error: document.querySelector('[role="alert"]')?.textContent }
      input.value = previous
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('blur'))
      return result
    })
    reveal(document.querySelector('[name="add-reservation-modifier"]'))
    document.querySelector('[name="add-reservation-modifier"]').click()
    document.querySelector('[name="add-reservation-modifier"]').click()
    const sourceName = form.elements.namedItem('reservation-custom-1-name')
    sourceName.focus()
    sourceName.value = 'Long rune or gem source with a declared efficiency modifier'
    sourceName.dispatchEvent(new Event('input', { bubbles: true }))
    report.reservation = { sameControl: sourceName === form.elements.namedItem('reservation-custom-1-name'), focused: document.activeElement === sourceName }
    const scope = form.elements.namedItem('reservation-custom-1-scope')
    scope.value = 'group'
    scope.dispatchEvent(new Event('change', { bubbles: true }))
    report.reservation.groupSelector = Boolean(form.elements.namedItem('reservation-custom-1-group'))
    const efficiency = form.elements.namedItem('reservation-custom-1-percent')
    efficiency.focus()
    efficiency.select()
    report.reservation.typing = [...'-5.25'].map(character => {
      // Native editing preserves intermediate signs/decimals that assigning input.value cannot test.
      if (!document.execCommand('insertText', false, character)) throw new Error('Native number editing failed')
      return { value: efficiency.value, badInput: efficiency.validity.badInput }
    })
    report.reservation.draft = document.querySelector('[aria-label="Current overrides"]').innerText
    report.numeric = [
      ['effective-level', '1e1'], ['gem-level-bonus', '1e0'], ['quality', '2e1'], ['spirit', '1e2'], ['max-support-gems', '5'], ['enemy-level', '3e1'],
      ['bones-of-ullr-efficiency', '25'], ['pack-targets', '7'], ['pack-radius', '2.5'],
      ['melee-uptime', '29.5'], ['ranged-uptime', '57.5'], ['shock-uptime', '7.5'], ['freeze-window', '4.5'],
      ['freeze-threshold', '2093.5'], ['enemy-armour', '250.5'], ['enemy-life', '600.5'],
      ['enemy-cold-resistance', '-25.5'], ['enemy-fire-resistance', '-10.5'], ['enemy-lightning-resistance', '12.5'],
      ['frost-mage-present', '75.5'], ['frost-mage-acting', '30.5'],
    ].map(([name, typed]) => {
      const input = form.elements.namedItem(name)
      reveal(input)
      input.focus()
      input.select()
      for (const character of typed) if (!document.execCommand('insertText', false, character)) throw new Error('Native number editing failed')
      return { name, typed, value: input.value, valid: input.validity.valid }
    })
    const windowInput = form.elements.namedItem('freeze-window')
    windowInput.focus()
    windowInput.select()
    document.execCommand('insertText', false, '-')
    const exports = exportDraft()
    document.querySelector('[name="save-inputs"]').click()
    report.badNumber = { badInput: windowInput.validity.badInput, exports, submitted, saved: localStorage.getItem('path-of-summoner:inputs:v1') }
    windowInput.select()
    document.execCommand('insertText', false, '4.5')
    const ullrSlider = form.elements.namedItem('bones-of-ullr-slider')
    if (ullrSlider) {
      ullrSlider.value = '22'
      ullrSlider.dispatchEvent(new Event('input', { bubbles: true }))
    }
    report.externalNumber = form.elements.namedItem('bones-of-ullr-efficiency').value
    document.querySelector('[name="save-inputs"]').click()
    report.typedSave = JSON.parse(localStorage.getItem('path-of-summoner:inputs:v1'))
    // Effective level is 10 + bonus 1 = 11 here (sceptre base 10), so clicking Warrior + once sets Sceptre Lv 11 (effective 12 with +1, then 11 when bonus becomes 0).
    form.elements.namedItem('warrior-level-increase').click()
    const level = form.elements.namedItem('effective-level')
    level.value = '20'
    level.dispatchEvent(new Event('input', { bubbles: true }))
    const bonus = form.elements.namedItem('gem-level-bonus')
    bonus.value = '0'
    bonus.dispatchEvent(new Event('input', { bubbles: true }))
    report.level20 = {
      warriorLevel: document.querySelector('[data-level-control="warrior"] .minion-level-readout')?.dataset.level ?? '',
      warriorSceptreLevel: document.querySelector('[data-level-control="warrior"] .minion-level-readout')?.dataset.sceptreLevel ?? '',
      planningOverflow: form.scrollWidth - form.clientWidth,
      pool: [...document.querySelectorAll('.minion-pool input[type="checkbox"]')].filter(input => input.name.endsWith('-presence')).map(input => ({ name: input.name, disabled: input.disabled })),
      commandNotes: Object.fromEntries([...document.querySelectorAll('.minion-pool .minion-pool-row')].map(row => {
        const id = row.querySelector('input[type="checkbox"]')?.name?.replace(/-presence$/, '') ?? ''
        return [id, { texts: [...row.querySelectorAll('small')].map(el => el.innerText), overflow: row.scrollWidth - row.clientWidth }]
      })),
      text: document.body.innerText,
      viewport: window.innerWidth,
      overflow: document.querySelector('.minion-pool').scrollWidth - document.querySelector('.minion-pool').clientWidth,
      badges: [...document.querySelectorAll('.minion-pool .minion-cost-badge')].map(badge => {
        const row = badge.closest('.minion-pool-row'), rect = badge.getBoundingClientRect(), rowRect = row.getBoundingClientRect()
        return { minion: row.querySelector('input').name, text: badge.innerText, visible: badge.checkVisibility(), overflow: badge.scrollWidth - badge.clientWidth, insideRow: rect.left >= rowRect.left - 1 && rect.right <= rowRect.right + 1 }
      }),
    }
    const icon = document.querySelector('.minion-pool img[src="/icons/skeletal-storm-mage.webp"]')
    icon.loading = 'eager'
    await icon.decode()
    report.level20.stormIconWidth = icon.naturalWidth
    const bruteIcon = document.querySelector('.minion-pool img[src="/icons/skeletal-brute.webp"]')
    bruteIcon.loading = 'eager'
    await bruteIcon.decode()
    report.level20.bruteIconWidth = bruteIcon.naturalWidth
    const wolfIcon = document.querySelector('.minion-pool img[src="/icons/wolf-pack.webp"]')
    wolfIcon.loading = 'eager'
    await wolfIcon.decode()
    report.level20.wolfIconWidth = wolfIcon.naturalWidth
    // Custom base Spirit inputs for every modeled skill sit inside Advanced assumptions and drive live badges in the pool.
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const inside = (inner, outer) => { const a = inner.getBoundingClientRect(), b = outer.getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 }
    const baseSpiritPanel = document.querySelector('.generated-advanced .custom-base-spirit')
    const wasAdvancedOpenForBaseSpirit = advanced.open
    advanced.open = true
    baseSpiritPanel.open = true
    await frame()
    const baseSpiritInputs = [...baseSpiritPanel.querySelectorAll('input[name$="-base-spirit"]')]
    const baseSpiritReset = form.elements.namedItem('reset-base-spirit')
    report.spectreBaseSpirit = {
      inlinePoolInputs: form.querySelectorAll('.minion-pool input[name$="-base-spirit"]').length,
      names: baseSpiritInputs.map(input => input.name),
      summary: baseSpiritPanel.querySelector('summary')?.innerText ?? '',
      caption: baseSpiritPanel.querySelector('p')?.innerText ?? '',
      panelOverflow: baseSpiritPanel.scrollWidth - baseSpiritPanel.clientWidth,
      gridOverflow: baseSpiritPanel.querySelector('.planning-fields').scrollWidth - baseSpiritPanel.querySelector('.planning-fields').clientWidth,
      resetInitial: { visible: baseSpiritReset.checkVisibility(), disabled: baseSpiritReset.disabled },
      rows: baseSpiritInputs.map(input => ({
        id: input.name.replace(/-base-spirit$/, ''),
        visible: input.checkVisibility(),
        placeholder: input.placeholder,
        inputInside: inside(input, baseSpiritPanel),
        overflow: baseSpiritPanel.scrollWidth - baseSpiritPanel.clientWidth,
      })),
    }
    const frostCost = form.elements.namedItem('frost-wraith-base-spirit')
    const frostRow = form.elements.namedItem('frost-wraith-presence').closest('.minion-pool-row')
    frostCost.focus()
    frostCost.select()
    if (!document.execCommand('insertText', false, '-')) throw new Error('Native Spectre base Spirit editing failed')
    await frame()
    report.spectreBaseSpirit.badInput = {
      badInput: frostCost.validity.badInput,
      placeholder: frostCost.placeholder,
      overridesText: document.querySelector('[aria-label="Current overrides"]').innerText,
    }
    frostCost.select()
    if (!document.execCommand('delete')) throw new Error('Native Spectre base Spirit clearing failed')
    await frame()
    report.spectreBaseSpirit.afterDelete = { badInput: frostCost.validity.badInput, value: frostCost.value }
    frostCost.value = '42'
    frostCost.dispatchEvent(new Event('input', { bubbles: true }))
    await frame()
    report.spectreBaseSpirit.customBadge = frostRow.querySelector('.minion-cost-badge')?.innerText ?? ''
    report.spectreBaseSpirit.customSummary = baseSpiritPanel.querySelector('summary')?.innerText ?? ''
    frostCost.value = ''
    frostCost.dispatchEvent(new Event('input', { bubbles: true }))
    frostCost.dispatchEvent(new Event('blur'))
    await frame()
    report.spectreBaseSpirit.clearedBadge = frostRow.querySelector('.minion-cost-badge')?.innerText ?? ''
    // Forgotten Stag starts at the GhazzyTV 65 placeholder and accepts a live Custom base Spirit override.
    const stagCost = form.elements.namedItem('forgotten-stag-base-spirit')
    const stagRow = form.elements.namedItem('forgotten-stag-presence').closest('.minion-pool-row')
    const stagBadgeBefore = stagRow.querySelector('.minion-cost-badge')?.innerText ?? ''
    const stagPlaceholder = stagCost.placeholder
    stagCost.value = '50'
    stagCost.dispatchEvent(new Event('input', { bubbles: true }))
    await frame()
    report.spectreBaseSpirit.forgottenStagCustom = {
      placeholder: stagPlaceholder,
      badgeBefore: stagBadgeBefore,
      badgeAfter: stagRow.querySelector('.minion-cost-badge')?.innerText ?? '',
      summary: baseSpiritPanel.querySelector('summary')?.innerText ?? '',
      inputValue: stagCost.value,
      inputInside: inside(stagCost, baseSpiritPanel),
      rowOverflow: stagRow.scrollWidth - stagRow.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
    stagCost.value = ''
    stagCost.dispatchEvent(new Event('input', { bubbles: true }))
    stagCost.dispatchEvent(new Event('blur'))
    await frame()
    report.spectreBaseSpirit.forgottenStagCleared = {
      badge: stagRow.querySelector('.minion-cost-badge')?.innerText ?? '',
      value: stagCost.value,
      placeholder: stagCost.placeholder,
      summary: baseSpiritPanel.querySelector('summary')?.innerText ?? '',
    }
    // Also verify non-Spectre (Frost Mage) and Companion (Wolf Pack) overrides plus one-click Reset.
    const frostMageCost = form.elements.namedItem('frost-mage-base-spirit')
    const frostMageRow = form.elements.namedItem('frost-mage-presence').closest('.minion-pool-row')
    const wolfPackCost = form.elements.namedItem('wolf-pack-base-spirit')
    const wolfPackRow = form.elements.namedItem('wolf-pack-presence').closest('.minion-pool-row')
    frostMageCost.value = '25'
    frostMageCost.dispatchEvent(new Event('input', { bubbles: true }))
    wolfPackCost.value = '40'
    wolfPackCost.dispatchEvent(new Event('input', { bubbles: true }))
    await frame()
    report.spectreBaseSpirit.nonSpectreCustom = {
      frostMageBadge: frostMageRow.querySelector('.minion-cost-badge')?.innerText ?? '',
      wolfPackBadge: wolfPackRow.querySelector('.minion-cost-badge')?.innerText ?? '',
      summary: baseSpiritPanel.querySelector('summary')?.innerText ?? '',
      resetDisabled: baseSpiritReset.disabled,
    }
    baseSpiritReset.click()
    await frame()
    report.spectreBaseSpirit.afterReset = {
      frostMageBadge: frostMageRow.querySelector('.minion-cost-badge')?.innerText ?? '',
      wolfPackBadge: wolfPackRow.querySelector('.minion-cost-badge')?.innerText ?? '',
      frostMageValue: frostMageCost.value,
      wolfPackValue: wolfPackCost.value,
      summary: baseSpiritPanel.querySelector('summary')?.innerText ?? '',
      resetDisabled: baseSpiritReset.disabled,
    }
    report.spectreBaseSpirit.poolOverflow = document.querySelector('.minion-pool').scrollWidth - document.querySelector('.minion-pool').clientWidth
    report.spectreBaseSpirit.pageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
    baseSpiritPanel.open = false
    advanced.open = wasAdvancedOpenForBaseSpirit
    // Minion pool level controls: touch targets, aria-labels, live badge/wolf updates, Bind Spectre legend, reset & Reset all levels.
    {
      const minionPool = document.querySelector('.minion-pool')
      minionPool.open = true
      await frame()
      const controls = [...minionPool.querySelectorAll('[data-level-control]')]
      const controlIds = controls.map(el => el.dataset.levelControl)
      const allButtons = controls.flatMap(el => [...el.querySelectorAll('button')])
      const buttonMetrics = allButtons.map(button => {
        const rect = button.getBoundingClientRect()
        return {
          name: button.name,
          ariaLabel: button.getAttribute('aria-label') ?? '',
          width: rect.width,
          height: rect.height,
          insidePool: inside(button, minionPool),
        }
      })
      const spectreLegend = minionPool.querySelector('legend.spectre-legend')
      const spectreRowsWithLevel = ['frost-wraith', 'lightning-wraith', 'vaal-guard', 'gargantuan-wasp', 'plague-harvester', 'unearthed-runecaster', 'faridun-impaler', 'forgotten-stag'].filter(id => Boolean(minionPool.querySelector(`[data-level-control="${id}"]`)))
      const warriorRow = form.elements.namedItem('warrior-presence').closest('.minion-pool-row')
      const warriorTipEl = warriorRow?.querySelector('.minion-warrior-level-tip')
      const warriorTip = {
        visible: Boolean(warriorTipEl?.checkVisibility()),
        text: warriorTipEl?.innerText ?? '',
        overflow: warriorTipEl ? warriorTipEl.scrollWidth - warriorTipEl.clientWidth : -1,
        insideRow: Boolean(warriorTipEl && inside(warriorTipEl, warriorRow)),
      }
      // Click Sniper Lv 20 auto to lock custom, step down to 19, step Wolf Pack from 20 down to 12 (7 -> 5 wolves at quality 20), step Bind Spectre down to 19.
      const sniperRow = form.elements.namedItem('sniper-presence').closest('.minion-pool-row')
      const wolfRow = form.elements.namedItem('wolf-pack-presence').closest('.minion-pool-row')
      const sniperBadgeBefore = sniperRow.querySelector('.minion-cost-badge')?.innerText ?? ''
      const wolfTextBefore = wolfRow.innerText
      form.elements.namedItem('sniper-level-custom').click()
      await frame()
      const customHintEl = minionPool.querySelector('.minion-custom-level-hint')
      const sniperCustomAfterClick = {
        text: minionPool.querySelector('[data-level-control="sniper"] .minion-level-readout')?.innerText ?? '',
        hasReset: Boolean(form.elements.namedItem('sniper-level-reset')),
        resetAllVisible: Boolean(form.elements.namedItem('reset-all-levels')?.checkVisibility()),
        customHintVisible: Boolean(customHintEl?.checkVisibility()),
        customHintText: customHintEl?.innerText ?? '',
        customHintOverflow: customHintEl ? customHintEl.scrollWidth - customHintEl.clientWidth : -1,
      }
      // Step Sniper from 20 down to 1 to verify live Spirit badge change.
      for (let i = 0; i < 19; i++) form.elements.namedItem('sniper-level-decrease').click()
      for (let i = 0; i < 8; i++) form.elements.namedItem('wolf-pack-level-decrease').click()
      form.elements.namedItem('bind-spectre-level-decrease').click()
      await frame()
      const customButtons = [...minionPool.querySelectorAll('[data-level-control] button')].map(button => {
        const rect = button.getBoundingClientRect()
        return { name: button.name, ariaLabel: button.getAttribute('aria-label') ?? '', width: rect.width, height: rect.height, insidePool: inside(button, minionPool) }
      })
      const afterCustomSteps = {
        sniperLevel: minionPool.querySelector('[data-level-control="sniper"] .minion-level-readout')?.innerText ?? '',
        sniperBadge: sniperRow.querySelector('.minion-cost-badge')?.innerText ?? '',
        sniperBadgeChanged: (sniperRow.querySelector('.minion-cost-badge')?.innerText ?? '') !== sniperBadgeBefore,
        wolfLevel: minionPool.querySelector('[data-level-control="wolf-pack"] .minion-level-readout')?.innerText ?? '',
        wolfText: wolfRow.innerText,
        wolfTextChanged: wolfRow.innerText !== wolfTextBefore,
        spectreLevel: minionPool.querySelector('[data-level-control="bind-spectre"] .minion-level-readout')?.innerText ?? '',
        poolOverflow: minionPool.scrollWidth - minionPool.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        customButtons,
      }
      // Reset Sniper individually; Wolf Pack, Bind Spectre and Warrior stay custom so Reset all levels stays visible.
      form.elements.namedItem('sniper-level-reset').click()
      await frame()
      const levelReadoutText = id => minionPool.querySelector(`[data-level-control="${id}"] .minion-level-readout`)?.innerText.replace(/\s+/g, ' ').trim() ?? ''
      const afterSingleReset = {
        sniperText: levelReadoutText('sniper'),
        sniperResetGone: !form.elements.namedItem('sniper-level-reset'),
        resetAllStillVisible: Boolean(form.elements.namedItem('reset-all-levels')?.checkVisibility()),
      }
      // Reset all levels clears every custom level and hides itself.
      form.elements.namedItem('reset-all-levels').click()
      await frame()
      const afterResetAll = {
        resetAllGone: !form.elements.namedItem('reset-all-levels'),
        customHintGone: !minionPool.querySelector('.minion-custom-level-hint'),
        warriorText: levelReadoutText('warrior'),
        wolfText: levelReadoutText('wolf-pack'),
        spectreText: levelReadoutText('bind-spectre'),
        poolOverflow: minionPool.scrollWidth - minionPool.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      // Check locked row has no level control when Gem level is 5.
      level.value = '5'
      level.dispatchEvent(new Event('input', { bubbles: true }))
      form.elements.namedItem('show-unavailable-minions').click()
      await frame()
      const lockedState = {
        reaverControl: Boolean(minionPool.querySelector('[data-level-control="reaver"]')),
        spectreControl: Boolean(minionPool.querySelector('[data-level-control="bind-spectre"]')),
      }
      form.elements.namedItem('show-unavailable-minions').click()
      level.value = '20'
      level.dispatchEvent(new Event('input', { bubbles: true }))
      await frame()
      // Verify Warrior sceptre level 2 + 1 bonus scores as Lv 3 and updates Warrior Spirit badge live with zero overflow.
      for (let i = 0; i < 18; i++) form.elements.namedItem('warrior-level-decrease').click()
      await frame()
      const warriorBadgeLv2 = warriorRow.querySelector('.minion-cost-badge')?.innerText ?? ''
      bonus.value = '1'
      bonus.dispatchEvent(new Event('input', { bubbles: true }))
      await frame()
      const warriorReadoutEl = minionPool.querySelector('[data-level-control="warrior"] .minion-level-readout')
      const warriorBadgeLv3 = warriorRow.querySelector('.minion-cost-badge')?.innerText ?? ''
      const warriorSceptreLive = {
        text: warriorReadoutEl?.innerText.replace(/\s+/g, ' ').trim() ?? '',
        effectiveLevel: warriorReadoutEl?.dataset.level ?? '',
        sceptreLevel: warriorReadoutEl?.dataset.sceptreLevel ?? '',
        tipText: warriorRow.querySelector('.minion-warrior-level-tip')?.innerText ?? '',
        badgeChanged: warriorBadgeLv3 !== warriorBadgeLv2,
        poolOverflow: minionPool.scrollWidth - minionPool.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      bonus.value = '0'
      bonus.dispatchEvent(new Event('input', { bubbles: true }))
      form.elements.namedItem('warrior-level-reset').click()
      await frame()
      // Restore Warrior to custom Sceptre Lv 12 for the subsequent warriorFollow check below.
      for (let i = 0; i < 8; i++) form.elements.namedItem('warrior-level-decrease').click()
      await frame()
      for (let attempt = 0; attempt < 600 && !document.querySelector('#generated-minion-options .army-card'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      report.poolLevels = {
        viewport: window.innerWidth,
        oldPanelAbsent: !document.querySelector('.generated-advanced .per-skill-levels'),
        controlIds,
        spectreLegendText: spectreLegend?.querySelector('.spectre-legend-title')?.innerText ?? '',
        spectreRowsWithLevel,
        buttonMetrics,
        warriorTip,
        sniperCustomAfterClick,
        afterCustomSteps,
        afterSingleReset,
        afterResetAll,
        lockedState,
        warriorSceptreLive,
        lineupLevels: [...document.querySelectorAll('#generated-minion-options .army-mix .minion-type')].map(el => el.innerText.replace(/\s+/g, ' ').trim()),
      }
    }
    // Pin a minion and filter the support pool, measure layout, then restore the draft.
    const supportPool = document.querySelector('.support-pool')
    supportPool.open = true
    const brutePin = form.elements.namedItem('brute-pin')
    brutePin.click()
    form.elements.namedItem('exclude-utility-supports').click()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const pinRow = brutePin.closest('.minion-pool-row')
    report.constraints = {
      pinPressed: brutePin.getAttribute('aria-pressed'), pinText: brutePin.textContent,
      pinInsideRow: brutePin.getBoundingClientRect().right <= pinRow.getBoundingClientRect().right + 1,
      summary: supportPool.querySelector('summary').textContent,
      supportCheckboxes: supportPool.querySelectorAll('input[type="checkbox"]').length,
      unchecked: [...supportPool.querySelectorAll('input[type="checkbox"]')].filter(input => !input.checked).map(input => input.name).sort(),
      poolOverflow: supportPool.scrollWidth - supportPool.clientWidth,
      minionPoolOverflow: document.querySelector('.minion-pool').scrollWidth - document.querySelector('.minion-pool').clientWidth,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      step2Summary: document.querySelector('[data-step="step2"] .step-collapsed-summary').textContent,
    }
    form.elements.namedItem('support-pool-select-all').click()
    brutePin.click()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    report.constraints.restored = { pinPressed: brutePin.getAttribute('aria-pressed'), summary: supportPool.querySelector('summary').textContent }
    supportPool.open = false
    report.level20.wolfChecked = form.elements.namedItem('wolf-pack-presence').checked
    form.elements.namedItem('warrior-level-reset').click()
    report.warriorFollow = {
      text: document.querySelector('[data-level-control="warrior"] .minion-level-readout')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
      isAuto: Boolean(form.elements.namedItem('warrior-level-custom')),
    }
    level.value = '10'
    level.dispatchEvent(new Event('input', { bubbles: true }))
    bonus.value = '2'
    bonus.dispatchEvent(new Event('input', { bubbles: true }))
    report.warriorFollow.updated = document.querySelector('[data-level-control="warrior"] .minion-level-readout')?.innerText.replace(/\s+/g, ' ').trim() ?? ''
    document.querySelector('[name="save-inputs"]').click()
    report.warriorFollow.saved = JSON.parse(localStorage.getItem('path-of-summoner:inputs:v1'))
    form.elements.namedItem('warrior-level-custom').click()
    report.warriorFollow.manual = {
      level: document.querySelector('[data-level-control="warrior"] .minion-level-readout')?.dataset.level ?? '',
      sceptreLevel: document.querySelector('[data-level-control="warrior"] .minion-level-readout')?.dataset.sceptreLevel ?? '',
      hasReset: Boolean(form.elements.namedItem('warrior-level-reset')),
    }
    windowInput.focus()
    windowInput.select()
    document.execCommand('insertText', false, '-')
    const reset = [...document.querySelectorAll('button')].find(button => button.textContent === 'Reset default assumptions')
    reset.click()
    report.warriorReset = Boolean(form.elements.namedItem('warrior-level-custom')) && !form.elements.namedItem('reset-all-levels')
    report.resetNumber = { value: windowInput.value, badInput: windowInput.validity.badInput, saved: localStorage.getItem('path-of-summoner:inputs:v1') }
    const hiddenAfterReset = !document.querySelector('.floating-action-bar')
    for (let attempt = 0; attempt < 200 && !document.querySelector('#generated-minion-options .army-card'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    // Check MinionPool Enable all / Disable all buttons, disabled toggles, pin clearing, No minions state, and overflow.
    {
      step2.open = true
      const minionPool = document.querySelector('.minion-pool')
      minionPool.open = true
      const actionsBar = minionPool.querySelector('.minion-pool-actions')
      const enableAll = minionPool.querySelector('button[name="minion-pool-enable-all"]')
      const disableAll = minionPool.querySelector('button[name="minion-pool-disable-all"]')
      const showUnavailable = minionPool.querySelector('input[name="show-unavailable-minions"]')
      const sniperPin = form.elements.namedItem('sniper-pin')
      await frame()
      const poolRect = minionPool.getBoundingClientRect()
      const checkInsidePool = el => { const r = el.getBoundingClientRect(); return r.left >= poolRect.left - 1 && r.right <= poolRect.right + 1 }
      const initial = {
        viewport: window.innerWidth,
        noteText: minionPool.querySelector(':scope > .army-score-note')?.innerText ?? '',
        enableText: enableAll?.innerText ?? '',
        disableText: disableAll?.innerText ?? '',
        enableDisabled: Boolean(enableAll?.disabled),
        disableDisabled: Boolean(disableAll?.disabled),
        controlsVisible: Boolean(enableAll?.checkVisibility() && disableAll?.checkVisibility() && showUnavailable?.checkVisibility()),
        controlsInside: Boolean(enableAll && disableAll && showUnavailable && checkInsidePool(enableAll) && checkInsidePool(disableAll) && checkInsidePool(showUnavailable.closest('label'))),
        actionsOverflow: actionsBar ? actionsBar.scrollWidth - actionsBar.clientWidth : -1,
        poolOverflow: minionPool.scrollWidth - minionPool.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      sniperPin.click()
      await frame()
      const pinPressedBefore = sniperPin.getAttribute('aria-pressed')
      enableAll.click()
      await frame()
      const enabledChecks = [...minionPool.querySelectorAll('input[name$="-presence"]')].map(i => ({ name: i.name, checked: i.checked, disabled: i.disabled }))
      const afterEnableAll = {
        enableDisabled: enableAll.disabled,
        disableDisabled: disableAll.disabled,
        allChecked: enabledChecks.length === 13 && enabledChecks.every(c => c.checked && !c.disabled && c.name !== 'powered-zealot-presence'),
        pinStillPressed: sniperPin.getAttribute('aria-pressed'),
        poolOverflow: minionPool.scrollWidth - minionPool.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      disableAll.click()
      await frame()
      const disabledChecks = [...minionPool.querySelectorAll('input[name$="-presence"]')].map(i => ({ name: i.name, checked: i.checked }))
      const afterDisableAll = {
        enableDisabled: enableAll.disabled,
        disableDisabled: disableAll.disabled,
        noneChecked: disabledChecks.length === 13 && disabledChecks.every(c => !c.checked && c.name !== 'powered-zealot-presence'),
        pinCleared: sniperPin.getAttribute('aria-pressed'),
        step2Summary: step2.querySelector('.step-collapsed-summary')?.textContent ?? '',
        actionsOverflow: actionsBar.scrollWidth - actionsBar.clientWidth,
        poolOverflow: minionPool.scrollWidth - minionPool.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      // Wait for auto-compare to produce the clean no-lineups explanation with zero ranked cards and zero errors.
      for (let attempt = 0; attempt < 200 && !(document.querySelector('.planner-results .generated-status')?.innerText.includes('No feasible lineups') && document.querySelectorAll('#generated-minion-options .army-card').length === 0); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      const noMinionsResult = {
        statusText: document.querySelector('.planner-results .generated-status')?.innerText ?? '',
        limitText: [...document.querySelectorAll('.planner-results .generated-limit')].map(n => n.innerText).join(' '),
        cardCount: document.querySelectorAll('#generated-minion-options .army-card').length,
        alerts: [...document.querySelectorAll('[role="alert"]')].filter(n => n.checkVisibility()).length,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      report.minionPoolBulk = { initial, pinPressedBefore, afterEnableAll, afterDisableAll, noMinionsResult }
      reset.click()
      for (let attempt = 0; attempt < 200 && document.querySelectorAll('#generated-minion-options .army-card').length === 0; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    }
    // Check pos-r5um: require-full-supports defaults OFF, warns when limit < sockets, never ranks empty armies, and one-click fix works.
    {
      step1.open = true
      step2.open = true
      const advanced = form.querySelector('.generated-advanced')
      advanced.open = true
      const fullCheckbox = form.elements.namedItem('require-full-supports')
      const defaultChecked = fullCheckbox.checked
      const setNumeric = (name, value) => {
        const input = form.elements.namedItem(name)
        reveal(input)
        input.value = value
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      setNumeric('spirit', '100')
      const otherSceptre = form.querySelector('input[name="sceptre-type"][value="other"]')
      if (otherSceptre && !otherSceptre.checked) otherSceptre.click()
      setNumeric('effective-level', '1')
      setNumeric('gem-level-bonus', '1')
      const socketsSelect = form.elements.namedItem('support-sockets')
      socketsSelect.value = '2'
      socketsSelect.dispatchEvent(new Event('change', { bubbles: true }))
      setNumeric('max-support-gems', '1')
      await frame()
      const warningsBeforeToggle = document.querySelectorAll('.support-limit-warning').length
      fullCheckbox.click()
      await frame()
      const warningsAfterToggle = [...document.querySelectorAll('.support-limit-warning')].map(n => n.innerText)
      const checkedAfterToggle = fullCheckbox.checked
      for (let attempt = 0; attempt < 200 && !document.querySelector('button[name="disable-full-supports"]'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      const impossible = {
        cardCount: document.querySelectorAll('#generated-minion-options .army-card').length,
        statusText: document.querySelector('.planner-results .generated-status')?.innerText ?? '',
        fixText: document.querySelector('.planner-results .no-lineup-fix')?.innerText ?? '',
        fixButtonVisible: Boolean(document.querySelector('button[name="disable-full-supports"]')?.checkVisibility()),
        sidebarEmpty: document.querySelector('.setup-sidebar-empty')?.innerText ?? '',
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      document.querySelector('button[name="disable-full-supports"]').click()
      for (let attempt = 0; attempt < 200 && document.querySelectorAll('#generated-minion-options .army-card').length === 0; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      const fixedCards = [...document.querySelectorAll('#generated-minion-options .army-card .army-mix')].map(n => n.innerText)
      const afterFix = {
        checked: fullCheckbox.checked,
        warnings: document.querySelectorAll('.support-limit-warning').length,
        cardCount: fixedCards.length,
        firstCard: fixedCards[0] ?? '',
        hasEmptyCard: fixedCards.some(text => text.includes('No minions')),
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      reset.click()
      for (let attempt = 0; attempt < 200 && (document.querySelectorAll('#generated-minion-options .army-card').length < 10 || fullCheckbox.checked); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      report.impossibleFullSupports = { defaultChecked, warningsBeforeToggle, warningsAfterToggle, checkedAfterToggle, impossible, afterFix, resetChecked: fullCheckbox.checked }
      advanced.open = false
    }
    const isWide = window.innerWidth >= 1280
    window.scrollTo(0, 0)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const sidebar = document.querySelector('.setup-sidebar')
    const sidebarStatusEl = sidebar?.querySelector('.setup-sidebar-status')
    const sidebarCompare = sidebar?.querySelector('.setup-sidebar-buttons button[type="submit"]:not([name])')
    const sidebarSave = sidebar?.querySelector('.setup-sidebar-buttons button[type="submit"][name="save-inputs"]')
    const topPageRect = document.querySelector('.page')?.getBoundingClientRect()
    const topStep0Rect = form.querySelector('[data-step="step0"]')?.getBoundingClientRect()
    const topStep1Rect = step1?.getBoundingClientRect()
    const topSidebarRect = sidebar?.getBoundingClientRect()
    const topMainColRect = form.getBoundingClientRect()
    const topResultsRect = document.querySelector('.planner-results')?.getBoundingClientRect()
    const sidebarCompositionList = sidebar?.querySelector('ul.setup-sidebar-composition')
    const sidebarInitial = {
      exists: Boolean(sidebar),
      visible: Boolean(sidebar?.checkVisibility()),
      ariaLabel: sidebar?.getAttribute('aria-label') ?? '',
      position: sidebar ? getComputedStyle(sidebar).position : '',
      hasResetButton: [...(sidebar?.querySelectorAll('button') ?? [])].some(button => button.innerText === 'Reset default assumptions'),
      oldCardPresent: Boolean(document.querySelector('.planner-actions-bar')),
      instances: document.querySelectorAll('.setup-sidebar').length,
      formBottom: Math.round(topMainColRect.bottom),
      resultsTop: topResultsRect ? Math.round(topResultsRect.top) : -1,
      sidebarBottom: topSidebarRect ? Math.round(topSidebarRect.bottom) : -1,
      statusRole: sidebarStatusEl?.getAttribute('role') ?? '',
      statusLive: sidebarStatusEl?.getAttribute('aria-live') ?? '',
      statusText: sidebarStatusEl?.innerText ?? '',
      summaryText: sidebar?.querySelector('.setup-sidebar-summary')?.innerText ?? '',
      spiritInputValue: sidebar?.querySelector('input[name="sidebar-spirit"]')?.value ?? '',
      gemLevelInputValue: sidebar?.querySelector('input[name="sidebar-gem-level"]')?.value ?? '',
      bonusInputValue: sidebar?.querySelector('input[name="sidebar-gem-level-bonus"]')?.value ?? '',
      supportLimitInputValue: sidebar?.querySelector('input[name="sidebar-support-limit"]')?.value ?? '',
      prioritySelectValue: sidebar?.querySelector('select[name="sidebar-priority"]')?.value ?? '',
      topText: sidebar?.querySelector('.setup-sidebar-top')?.innerText ?? '',
      compositionIsList: Boolean(sidebarCompositionList),
      compositionItems: [...(sidebarCompositionList?.querySelectorAll('li') ?? [])].map(li => li.innerText),
      jumpHref: sidebar?.querySelector('.setup-sidebar-jump')?.getAttribute('href') ?? '',
      overflow: sidebar ? sidebar.scrollWidth - sidebar.clientWidth : -1,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      hasSemicolon: (sidebar?.innerText ?? '').includes(';'),
      pageLeft: topPageRect ? Math.round(topPageRect.left) : -1,
      pageRightMargin: topPageRect ? Math.round(document.documentElement.clientWidth - topPageRect.right) : -1,
      pageRight: topPageRect ? Math.round(topPageRect.right) : -1,
      mainColRight: topMainColRect ? Math.round(topMainColRect.right) : -1,
      step0Top: topStep0Rect ? Math.round(topStep0Rect.top) : -1,
      step1Top: topStep1Rect ? Math.round(topStep1Rect.top) : -1,
      sidebarTop: topSidebarRect ? Math.round(topSidebarRect.top) : -1,
      sidebarLeft: topSidebarRect ? Math.round(topSidebarRect.left) : -1,
      sidebarRight: topSidebarRect ? Math.round(topSidebarRect.right) : -1,
    }
    const spiritForFloat = form.elements.namedItem('spirit')
    spiritForFloat.value = '150'
    spiritForFloat.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const floatingBar = document.querySelector('.floating-action-bar')
    const floatingStatus = floatingBar?.querySelector('.floating-action-status')
    const floatingCompare = floatingBar?.querySelector('button[type="submit"]:not([name])')
    const floatingSave = floatingBar?.querySelector('button[type="submit"][name="save-inputs"]')
    const visibleOnEdit = Boolean(floatingBar?.checkVisibility())
    const sidebarOnEdit = {
      visible: Boolean(sidebar?.checkVisibility()),
      statusText: sidebarStatusEl?.innerText ?? '',
      summaryText: sidebar?.querySelector('.setup-sidebar-summary')?.innerText ?? '',
      spiritInputValue: sidebar?.querySelector('input[name="sidebar-spirit"]')?.value ?? '',
      gemLevelInputValue: sidebar?.querySelector('input[name="sidebar-gem-level"]')?.value ?? '',
      bonusInputValue: sidebar?.querySelector('input[name="sidebar-gem-level-bonus"]')?.value ?? '',
      supportLimitInputValue: sidebar?.querySelector('input[name="sidebar-support-limit"]')?.value ?? '',
      prioritySelectValue: sidebar?.querySelector('select[name="sidebar-priority"]')?.value ?? '',
      topText: sidebar?.querySelector('.setup-sidebar-top')?.innerText ?? '',
      overflow: sidebar ? sidebar.scrollWidth - sidebar.clientWidth : -1,
    }
    const role = floatingBar?.getAttribute('role') ?? ''
    const ariaLabel = floatingBar?.getAttribute('aria-label') ?? ''
    const statusRole = floatingStatus?.getAttribute('role') ?? ''
    const statusLive = floatingStatus?.getAttribute('aria-live') ?? ''
    const statusText = floatingStatus?.innerText ?? ''
    const floatingHasCompare = Boolean(floatingCompare)
    const floatingSaveText = floatingSave?.innerText ?? ''
    const pageOverflowWithBar = document.documentElement.scrollWidth - document.documentElement.clientWidth
    const barOverflow = floatingBar ? floatingBar.scrollWidth - floatingBar.clientWidth : -1
    const activeCompare = sidebarCompare
    const activeSave = isWide ? sidebarSave : floatingSave
    activeCompare?.focus()
    const compareFocused = document.activeElement === activeCompare
    activeSave?.focus()
    const saveFocused = document.activeElement === activeSave
    advanced.open = false
    document.querySelector('.minion-pool').open = true
    const step1Heading = step1.querySelector(':scope > .step-heading')
    const step2Heading = step2.querySelector(':scope > .step-heading')
    const step3 = document.querySelector('.planner-results')
    const step3Heading = step3.querySelector(':scope > .step-heading')
    const step2Top = step2.getBoundingClientRect().top + window.scrollY
    window.scrollTo(0, Math.round(step2Top + Math.min(280, Math.max(120, step2.offsetHeight * 0.35))))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const s1MidRect = step1Heading.getBoundingClientRect()
    const s2MidRect = step2Heading.getBoundingClientRect()
    const s2CardMidRect = step2.getBoundingClientRect()
    const activeOverlay = isWide ? sidebar : floatingBar
    const barMidRect = activeOverlay.getBoundingClientRect()
    const hitMidEl = document.elementFromPoint(Math.round(s2MidRect.left + 24), Math.round(s2MidRect.top + s2MidRect.height / 2))
    const stickyMidStep2 = {
      step2CardTop: Math.round(s2CardMidRect.top),
      step2Top: s2MidRect.top,
      step2Bottom: s2MidRect.bottom,
      step2Height: s2MidRect.height,
      step1Bottom: s1MidRect.bottom,
      hitInsideStep2Heading: Boolean(hitMidEl && step2Heading.contains(hitMidEl)),
      floatingBarTop: barMidRect.top,
      gapToFloatingBar: barMidRect.top - s2MidRect.bottom,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      step2Position: getComputedStyle(step2Heading).position,
      step2ZIndex: Number(getComputedStyle(step2Heading).zIndex),
      floatingBarZIndex: Number(getComputedStyle(activeOverlay).zIndex),
    }
    step2Heading.click()
    await new Promise(resolve => setTimeout(resolve, 25))
    const collapsedFromMidScroll = {
      open: step2.open,
      bodyVisible: step2.querySelector('.step-body').checkVisibility(),
      summaryVisible: step2.querySelector('.step-collapsed-summary').checkVisibility(),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
    step2Heading.click()
    await new Promise(resolve => setTimeout(resolve, 25))
    localStorage.removeItem('path-of-summoner:steps-open:v1')
    const step3Top = step3.getBoundingClientRect().top + window.scrollY
    window.scrollTo(0, Math.round(step3Top + Math.min(260, Math.max(100, step3.offsetHeight * 0.25))))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const s2AfterRect = step2Heading.getBoundingClientRect()
    const s3MidRect = step3Heading.getBoundingClientRect()
    const rootStyle = getComputedStyle(document.documentElement)
    report.stickyHeaders = {
      midStep2: stickyMidStep2,
      collapsedFromMidScroll,
      midStep3: {
        step3Top: s3MidRect.top,
        step2Bottom: s2AfterRect.bottom,
        step3Height: s3MidRect.height,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      },
      radiusTokens: {
        sm: rootStyle.getPropertyValue('--radius-sm').trim(),
        lg: rootStyle.getPropertyValue('--radius-lg').trim(),
        stepCardRadius: getComputedStyle(step2).borderTopLeftRadius,
        buttonRadius: getComputedStyle(document.querySelector('.setup-sidebar-buttons .journal-button')).borderTopLeftRadius,
        floatingBarRadius: getComputedStyle(activeOverlay).borderTopLeftRadius,
      },
    }
    window.scrollTo(0, document.documentElement.scrollHeight)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const barRect = activeOverlay?.getBoundingClientRect()
    const pageRect = document.querySelector('.page')?.getBoundingClientRect()
    const mainColRect = form.getBoundingClientRect()
    const statusElForRect = isWide ? sidebarStatusEl : floatingStatus
    const buttonsElForRect = isWide ? sidebar?.querySelector('.setup-sidebar-buttons') : floatingBar?.querySelector('.floating-action-buttons')
    const statusRect = statusElForRect?.getBoundingClientRect()
    const buttonsRect = buttonsElForRect?.getBoundingClientRect()
    const compareRect = activeCompare?.getBoundingClientRect()
    const saveRect = activeSave?.getBoundingClientRect()
    const footerRect = document.querySelector('footer')?.getBoundingClientRect()
    const assumptionsRect = document.querySelector('.assumptions-panel')?.getBoundingClientRect()
    const lastCardRect = [...document.querySelectorAll('#generated-minion-options .army-card')].at(-1)?.getBoundingClientRect()
    const floatingBarGeometry = barRect && pageRect && mainColRect && statusRect && buttonsRect && compareRect && saveRect ? {
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      pageLeft: pageRect.left,
      pageRight: pageRect.right,
      mainColRight: mainColRect.right,
      barLeft: barRect.left,
      barRight: barRect.right,
      barTop: barRect.top,
      barBottom: barRect.bottom,
      barWidth: barRect.width,
      statusTop: statusRect.top,
      statusBottom: statusRect.bottom,
      buttonsTop: buttonsRect.top,
      buttonsBottom: buttonsRect.bottom,
      compareLeft: compareRect.left,
      compareRight: compareRect.right,
      compareTop: compareRect.top,
      saveLeft: saveRect.left,
      saveRight: saveRect.right,
      saveTop: saveRect.top,
      barRadius: getComputedStyle(activeOverlay).borderTopLeftRadius,
      compareRadius: getComputedStyle(activeCompare).borderTopLeftRadius,
      saveRadius: getComputedStyle(activeSave).borderTopLeftRadius,
    } : null
    const beforeCompareSubmits = submitted
    const feedbackEl = document.querySelector('.compare-feedback-status')
    const compareStartedAt = performance.now()
    activeCompare?.click()
    await new Promise(resolve => setTimeout(resolve, 40))
    const compareWorking = {
      text: activeCompare?.innerText ?? '',
      disabled: Boolean(activeCompare?.disabled),
      ariaBusy: activeCompare?.getAttribute('aria-busy') ?? '',
      feedbackDuring: feedbackEl?.innerText ?? '',
    }
    for (let attempt = 0; attempt < 200 && activeCompare?.disabled; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    const compareElapsedMs = Math.round(performance.now() - compareStartedAt)
    const feedbackAfterUpdate = feedbackEl?.innerText ?? ''
    if (isWide) {
      for (let attempt = 0; attempt < 200 && !document.querySelector('.setup-sidebar-spirit')?.innerText.includes('/ 150 Spirit'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    }
    // Second Compare click on unchanged inputs also shows >=1s working state and announces unchanged.
    const unchangedStartedAt = performance.now()
    activeCompare?.click()
    await new Promise(resolve => setTimeout(resolve, 40))
    const unchangedWorking = {
      text: activeCompare?.innerText ?? '',
      disabled: Boolean(activeCompare?.disabled),
      ariaBusy: activeCompare?.getAttribute('aria-busy') ?? '',
    }
    for (let attempt = 0; attempt < 200 && activeCompare?.disabled; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    const unchangedElapsedMs = Math.round(performance.now() - unchangedStartedAt)
    const feedbackAfterUnchanged = feedbackEl?.innerText ?? ''
    const barAfterCompare = document.querySelector('.floating-action-bar')
    const overlayAfterCompare = isWide ? sidebar : barAfterCompare
    const barAfterCompareRect = overlayAfterCompare?.getBoundingClientRect()
    const afterCompare = {
      submittedDelta: submitted - beforeCompareSubmits,
      saved: localStorage.getItem('path-of-summoner:inputs:v1'),
      stillVisible: Boolean(barAfterCompare?.checkVisibility()),
      sidebarStillVisible: Boolean(sidebar?.checkVisibility()),
      sidebarStatusText: sidebarStatusEl?.innerText ?? '',
      sidebarTopText: sidebar?.querySelector('.setup-sidebar-top')?.innerText ?? '',
      sidebarFeedbackText: sidebar?.querySelector('.setup-sidebar-feedback')?.innerText ?? '',
      compareWorking,
      compareElapsedMs,
      feedbackAfterUpdate,
      unchangedWorking,
      unchangedElapsedMs,
      feedbackAfterUnchanged,
      barLeft: barAfterCompareRect?.left ?? -1,
      barRight: barAfterCompareRect?.right ?? -1,
      barOverflow: overlayAfterCompare ? overlayAfterCompare.scrollWidth - overlayAfterCompare.clientWidth : -1,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
    let jumpFocusedCard = false
    if (isWide) {
      sidebar?.querySelector('.setup-sidebar-jump')?.click()
      await new Promise(resolve => setTimeout(resolve, 25))
      jumpFocusedCard = Boolean(document.getElementById('generated-minion-options')?.contains(document.activeElement))
    }
    const beforeSaveSubmits = submitted
    const saveButtonNow = isWide
      ? document.querySelector('.setup-sidebar button[name="save-inputs"]')
      : document.querySelector('.floating-action-bar button[name="save-inputs"]')
    saveButtonNow?.click()
    await new Promise(resolve => setTimeout(resolve, 25))
    const afterSave = {
      submittedDelta: submitted - beforeSaveSubmits,
      saved: JSON.parse(localStorage.getItem('path-of-summoner:inputs:v1') ?? 'null'),
      hidden: !document.querySelector('.floating-action-bar'),
      sidebarVisible: Boolean(sidebar?.checkVisibility()),
      sidebarStatusText: sidebarStatusEl?.innerText ?? '',
    }
    reset.click()
    await new Promise(resolve => setTimeout(resolve, 25))
    report.floatingBarFlow = {
      hiddenAfterReset,
      visibleOnEdit,
      sidebarInitial,
      sidebarOnEdit,
      jumpFocusedCard,
      role,
      ariaLabel,
      statusRole,
      statusLive,
      statusText,
      floatingHasCompare,
      floatingSaveText,
      compareFocused,
      saveFocused,
      pageOverflowWithBar,
      barOverflow: isWide ? (sidebar ? sidebar.scrollWidth - sidebar.clientWidth : -1) : barOverflow,
      barWithinViewport: Boolean(barRect && barRect.left >= -1 && barRect.right <= document.documentElement.clientWidth + 1 && barRect.right <= window.innerWidth + 1 && barRect.bottom <= window.innerHeight + 1),
      clearsFooter: Boolean(barRect && footerRect && footerRect.bottom <= barRect.top + 1),
      clearsAssumptions: Boolean(barRect && assumptionsRect && assumptionsRect.bottom <= barRect.top + 1),
      clearsLastCard: Boolean(barRect && lastCardRect && lastCardRect.bottom <= barRect.top + 1),
      geometry: floatingBarGeometry,
      afterCompare,
      afterSave,
      hiddenAfterFinalReset: !document.querySelector('.floating-action-bar'),
      sidebarAfterReset: {
        visible: Boolean(sidebar?.checkVisibility()),
        statusText: sidebarStatusEl?.innerText ?? '',
        summaryText: sidebar?.querySelector('.setup-sidebar-summary')?.innerText ?? '',
        spiritInputValue: sidebar?.querySelector('input[name="sidebar-spirit"]')?.value ?? '',
      },
    }
    // End-to-end Stoic Sceptre + Discipline Lv 5 browser flow: compare, share URL, card detail, Copy, Trace, then switch back to Rattling.
    for (let attempt = 0; attempt < 200 && (document.querySelector('.search-progress-heading strong')?.textContent !== 'Search complete' || !document.querySelector('#generated-minion-options .army-card')); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    step1.open = true
    sceptreRadio('stoic').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const discCheckboxFlow = form.elements.namedItem('discipline-aura')
    const discDefaultOff = Boolean(discCheckboxFlow && !discCheckboxFlow.checked)
    discCheckboxFlow.click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const discLevelFlow = form.elements.namedItem('discipline-level')
    discLevelFlow.value = '5'
    discLevelFlow.dispatchEvent(new Event('input', { bubbles: true }))
    const stoicCompareBtn = document.querySelector('.setup-sidebar-buttons button[type="submit"]:not([name])')
    stoicCompareBtn.click()
    for (let attempt = 0; attempt < 200 && stoicCompareBtn.disabled; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    for (let attempt = 0; attempt < 200 && !location.search.includes('disc=5'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    const stoicSearch = location.search
    const stoicFirstCard = document.querySelector('#generated-minion-options .army-card')
    stoicFirstCard.querySelector(':scope > details > summary').click()
    stoicFirstCard.querySelector('.theorycrafter-details > summary').click()
    const stoicTraceDetails = stoicFirstCard.querySelector('.calculation-trace')
    stoicTraceDetails.querySelector(':scope > summary').click()
    for (let attempt = 0; attempt < 100 && !stoicTraceDetails.querySelector('.trace-body'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    const stoicDurabilityDetails = [...stoicTraceDetails.querySelectorAll('details')].find(d => d.querySelector('summary')?.innerText.includes('Durability'))
    if (stoicDurabilityDetails) stoicDurabilityDetails.querySelector(':scope > summary').click()
    await new Promise(resolve => setTimeout(resolve, 25))
    const stoicCardDetailText = stoicFirstCard.querySelector('.discipline-detail')?.innerText ?? ''
    const stoicTraceText = stoicDurabilityDetails?.innerText ?? stoicTraceDetails?.innerText ?? ''
    let stoicCopiedText = ''
    const prevStoicClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { stoicCopiedText = value } } })
    try {
      stoicFirstCard.querySelector('button[name="copy-combination"]').click()
      await new Promise(resolve => setTimeout(resolve, 25))
    } finally {
      if (prevStoicClipboard) Object.defineProperty(navigator, 'clipboard', prevStoicClipboard)
      else delete navigator.clipboard
    }
    const stoicPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
    sceptreRadio('rattling').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    const rattlingRestored = Boolean(sceptreRadio('rattling').checked && !form.elements.namedItem('discipline-aura'))
    const rattlingSidebarNote = sidebarSpiritSmall()
    reset.click()
    await new Promise(resolve => setTimeout(resolve, 25))
    report.stoicDisciplineFlow = {
      discDefaultOff,
      stoicSearch,
      stoicCardDetailText,
      stoicTraceText,
      stoicCopiedText,
      stoicPageOverflow,
      rattlingRestored,
      rattlingSidebarNote,
    }
  } catch (error) { report.error = String(error) }
  fetch('/__browser-check', { method: 'POST', body: JSON.stringify(report) })
}

if (!hasSmokeUrlFlag) test('the native browser checker reports missing forms or inputs without waiting for a timeout', async () => {
  for (const form of [null, { addEventListener() {}, elements: { namedItem: () => null } }]) {
    let report
    await runInNewContext(`(${checkPage})()`, {
      document: { title: '', documentElement: { scrollWidth: 0, clientWidth: 0 }, body: { outerHTML: '<body></body>' }, querySelector: () => form },
      fetch: (_, { body }) => { report = JSON.parse(body) },
    })
    assert.equal(report.html, '<body></body>')
    assert.match(report.error, /TypeError/)
  }
})

if (!hasSmokeUrlFlag) for (const width of [1279, 1280, 1607, 390]) test(`the public root page renders Summoner of Exile and reveals invalid planning inputs in a native Chrome ${width}px viewport`, { timeout: 60000 }, async t => {
  if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-browser-'))
  const rendered = Promise.withResolvers()
  let server, browser, exited, apiBuildRequests = 0
  t.after(async () => { browser?.kill(); await exited; await server?.close(); rmSync(directory, { recursive: true, force: true }) })
  // Module scripts finish before load; report the native DOM without a guessed capture delay.
  server = await serveDist({ check: checkPage, phone: width < 500 && { width, height: 900 }, onReport: rendered.resolve, onApiBuild: () => apiBuildRequests++ })
  const url = `${server.origin}/${width < 500 ? '__phone' : ''}`
  browser = spawn(chrome, [
    '--headless', '--no-sandbox', '--disable-gpu', `--user-data-dir=${directory}`, `--window-size=${width},900`,
    url,
  ], { stdio: 'ignore' })
  exited = new Promise(resolve => browser.once('exit', resolve).once('error', resolve))
  browser.once('error', rendered.reject)
  browser.once('exit', code => rendered.reject(new Error(`Chrome exited before reporting its rendered page (${code})`)))
  const { html, shell, steps, inputSections, step2Grid, stepCollapse, hintsText, toggleLineBreaks, disclosures, spiritHelper, spiritHighHint, spectreTags, budgetBars, attribution, calculationTrace, priority, sandbox, duplicateSummary, validation, level20, spectreBaseSpirit, poolLevels, constraints, minionPoolBulk, impossibleFullSupports, reservation, numeric, badNumber, externalNumber, typedSave, resetNumber, missingLevel, warriorFollow, warriorDefault, warriorReset, stickyHeaders, floatingBarFlow, stoicDisciplineFlow, error } = await rendered.promise
  assert.ifError(error)
  assert.equal(apiBuildRequests, 0, 'Static public shell never polls /api/build')
  assert.equal(shell.title, 'Summoner of Exile · PoE2 Minion Calculator')
  assert.match(shell.brand, /SUMMONER OF EXILE/i)
  assert.match(shell.brand, /PoE2 Minion Calculator/)
  assert.doesNotMatch(html.replace(/formerly Path of Summoner/gi, ''), /Path of Summoner/i, 'Rendered page HTML must not contain user-facing "Path of Summoner" outside the intentional FAQ note')
  assert.doesNotMatch(html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/formerly Path of Summoner/gi, ''), /Path of Summoner/i, 'Rendered page text must not contain user-facing "Path of Summoner" outside the intentional FAQ note')
  assert.equal(shell.hasNav, false, 'Public root renders the calculator directly without personal nav tabs')
  assert.equal(shell.hasJournalError, false, 'Public shell never renders a missing-journal error')
  assert.equal(shell.patchBadge.visible, true, 'Patch provenance badge is visible on first load')
  assert.equal(shell.patchBadge.text, 'Updated for 1.0.0 game data. Spectre scaling is an estimate, Vaal Guard, Plague Harvester and Forgotten Stag Spirit use 1.0 creator observations, and other Spectre costs are pre-1.0.', 'Hero patch badge uses plain player wording')
  assert.ok(shell.assumptions.text.toLowerCase().includes(`patch ${research.planning_catalog.source.game_patch.toLowerCase()}`), 'Exact patch provenance remains in assumptions panel')
  assert.ok(shell.assumptions.text.toLowerCase().includes(`checked ${research.checked_on.toLowerCase()}`), 'Checked date remains in assumptions panel')
  const expectedScopeNote = "Scores count only the minions' own automatic attacks. Command skills you trigger are not included."
  assert.equal(shell.heroScopeExists, false, 'Hero omits the duplicate automatic-attacks scope note')
  assert.equal(shell.scopeNoteElementCount, 1, 'Only one scope note element renders on the page')
  assert.equal(shell.scopeNoteCount, 1, 'Automatic-attacks-only scope sentence appears exactly once on the page')
  assert.deepEqual(shell.step3Scope, { visible: true, text: expectedScopeNote, withinFirstScreenOfResults: true, overflow: 0 }, 'Step 3 renders automatic-attacks-only scope within the first screen of results')
  assert.equal(shell.assumptions.visible, true, 'Honest assumptions panel is visible on first load')
  assert.equal(shell.assumptions.insideDetails, false, 'Honest assumptions panel is not hidden in a disclosure')
  assert.match(shell.assumptions.text, /Honest assumptions & model limits/)
  assert.equal(shell.assumptions.summaryItems.length, 4, 'Assumptions panel includes the hidden Spectre notice in its summary')
  assert.ok(shell.assumptions.summaryItems.every(item => item.visible && item.overflow === 0 && !item.text.includes(';')), 'All four player summary bullets are visible without overflow or semicolons')
  assert.match(shell.assumptions.summaryItems[0].text, /^Automatic attacks only — triggered command skills \(Gas Arrow, Explosive Demise, Death Storm, Enrage, Shattering Roar, Instability\) are not scored, and Skeletal Frost Mage's Ice Armour is off by default \(opt-in Durability only in Advanced assumptions\)\.$/)
  assert.match(shell.assumptions.summaryItems[1].text, /^Spectre estimates — Bind Spectre spell and attack scaling remain 1\.0 estimates pending live verification\. Vaal Guard \(32\), Plague Harvester \(60\) and Forgotten Stag \(65\) use GhazzyTV 1\.0 creator observations \(base vs build-reduced unknown\), while other Spectre Spirit costs still use PoB2's pre-1\.0 formula\.$/)
  assert.match(shell.assumptions.summaryItems[2].text, /^Partial profiles — Brute stun payoff, Cleric healing and revival, Reaver intrinsic Rage speed, Wolf Leap Slam and Rhoa riding are unmodeled, so those minions are undervalued here\.$/)
  assert.equal(shell.assumptions.summaryItems[3].text, 'Powered Zealot is hidden while we fix its Spark damage model.')
  assert.equal(shell.assumptions.fullDetails.exists, true, 'Full model limits live inside details.assumptions-full')
  assert.equal(shell.assumptions.fullDetails.initiallyClosed, true, 'Full model limits disclosure starts collapsed')
  assert.equal(shell.assumptions.fullDetails.listHiddenInitially, true, 'Full 17-bullet assumptions list is hidden while collapsed')
  assert.equal(shell.assumptions.fullDetails.summaryVisible, true, 'Full model limits toggle summary is visible')
  assert.equal(shell.assumptions.fullDetails.summaryText, `All ${research.planning_catalog.limits.length} model limits and data notes`)
  assert.equal(shell.assumptions.fullDetails.openAfterClick, true, 'Clicking the summary opens the full limits disclosure')
  assert.equal(shell.assumptions.fullDetails.listVisibleAfterClick, true, 'Clicking the summary reveals the full limits list')
  assert.equal((shell.assumptions.fullDetails.expandedText.match(/Covenant of Beidat/g) ?? []).length, 1, 'Covenant line appears exactly once from catalog limits when expanded')
  assert.ok(shell.assumptions.fullDetails.expandedText.includes("Covenant of Beidat sacrifices all your Undead minions on cast. Covenant of K'Tash minion damage is unmodeled"))
  assert.equal(shell.assumptions.fullDetails.expandedOverflow, 0, 'Expanded full limits panel has zero internal horizontal overflow')
  assert.equal(shell.assumptions.fullDetails.expandedPageOverflow, 0, 'Page has zero horizontal overflow when full limits panel is expanded')
  assert.equal(shell.assumptions.fullDetails.closedAfterSecondClick, true, 'Second click closes the full limits disclosure')
  assert.equal(shell.assumptions.fullDetails.listHiddenAfterSecondClick, true, 'Second click hides the full limits list again')
  assert.equal(shell.assumptions.limitCount, research.planning_catalog.limits.length)
  assert.equal(shell.pageOverflow, 0, 'Root page fits the viewport with zero horizontal overflow')
  assert.equal(shell.floatingBarInitiallyHidden, true, 'Floating action bar is hidden on untouched first visit')
  assert.equal(shell.oldStaleNoticePresent, false, 'Removed stale-results notice does not render')
  assert.deepEqual(steps.map(s => s.heading), ['0. Choose your ascendancy', '1. Your Spirit', '2. Your unlocked minions and options', '3. Your best lineups'])
  assert.ok(steps.every(s => s.visible), 'All four numbered steps (0 through 3) are visible on first load')
  assert.ok(steps.every(s => s.overflow === 0), 'Every numbered step fits the viewport with zero horizontal overflow')
  assert.equal(duplicateSummary, false, 'Saved inputs do not duplicate the current overrides')
  assert.deepEqual(inputSections, {
    stepHeadings: ['0. Choose your ascendancy', '1. Your Spirit', '2. Your unlocked minions and options'],
    coreVisible: true,
    ullrCollapsedInStep1: true,
    movedInsideAdvanced: true,
    filePicker: false,
    nested: ['Custom base Spirit on your gems', 'Spirit reservation efficiency', 'Pack coverage', 'Target defenses & combat uptime', 'Minion presence & ability'].map(title => ({ title, closed: true })),
    svgIcons: ['spirit', 'bones-of-ullr-efficiency', 'effective-level', 'gem-level-bonus', 'quality', 'support-sockets', 'max-support-gems', 'sceptre-group'].map(name => ({
      name, present: true, width: '15', height: '15', stroke: 'currentColor', fill: 'none', strokeWidth: '1.75', ariaHidden: 'true',
    })),
  }, 'Step 1 and Step 2 core controls stay open with inline SVG icons while niche inputs stay collapsed')
  assert.equal(step2Grid.cellCount, 5, 'Step 2 core grid renders exactly 5 inputs including Support gem limit')
  assert.ok(Math.abs(step2Grid.toggleBarWidth - step2Grid.gridWidth) <= 2, 'Require full support sets spans the full grid width without floating')
  if (width >= 1000) {
    assert.ok(Math.abs(step2Grid.cells[0].top - step2Grid.cells[1].top) <= 2 && Math.abs(step2Grid.cells[1].top - step2Grid.cells[2].top) <= 2, 'Desktop row 1 aligns Gem level, + Minion skill levels, and quality evenly')
    assert.ok(Math.abs(step2Grid.cells[3].top - step2Grid.cells[4].top) <= 2, 'Desktop row 2 aligns Support sockets and Support gem limit side by side')
    assert.ok(step2Grid.cells[3].top >= step2Grid.cells[0].bottom, 'Desktop row 2 sits cleanly below row 1')
    assert.ok(step2Grid.cells[1].left > step2Grid.cells[0].left && step2Grid.cells[2].left > step2Grid.cells[1].left, 'Desktop row 1 renders three columns')
    assert.ok(step2Grid.cells[4].left > step2Grid.cells[3].left, 'Support gem limit sits to the right of Support sockets per skill')
  } else {
    for (let i = 1; i < step2Grid.cells.length; i++) {
      assert.ok(step2Grid.cells[i].top >= step2Grid.cells[i - 1].bottom, `Mobile cell ${i} stacks vertically below cell ${i - 1}`)
    }
  }
  assert.deepEqual(stepCollapse.step1Initial, { open: true, bodyVisible: true, ledeVisible: true, summaryVisible: false, stored: null }, 'Step 1 opens by default without polluting localStorage')
  assert.deepEqual(stepCollapse.step2Initial, { open: true, bodyVisible: true, ledeVisible: true, summaryVisible: false }, 'Step 2 opens by default')
  assert.deepEqual(stepCollapse.step1Collapsed, { open: false, bodyVisible: false, ledeVisible: false, summaryVisible: true, summaryText: '220 Spirit · 2 free Warriors', overflow: 0, stored: JSON.stringify({ step1: false, step2: true }) }, 'Step 1 collapses cleanly with summary and persisted state')
  assert.deepEqual(stepCollapse.step2Collapsed, { open: false, bodyVisible: false, ledeVisible: false, summaryVisible: true, summaryText: 'Gem level 7 (+1) · 4 sockets · 6 minions enabled', overflow: 0, stored: JSON.stringify({ step1: false, step2: false }) }, 'Step 2 collapses cleanly with summary and persisted state')
  assert.deepEqual(stepCollapse.stepsReopened, { step1Open: true, step2Open: true, stored: JSON.stringify({ step1: true, step2: true }) }, 'Step 1 and Step 2 reopen cleanly and update persisted state')
  assert.doesNotMatch(hintsText, /Blank uses saved input|Engraving|Planning assumption/i, 'Step 1 and Step 2 hints use plain English without internal jargon')
  assert.ok(toggleLineBreaks.length >= 4, 'Checks all planning toggles including Step 2, Warrior follow, reservation passives and Pierce follow-up')
  for (const toggle of toggleLineBreaks) {
    assert.equal(toggle.onNewLine, true, `Toggle ${toggle.name} hint renders on its own line below label text (${toggle.smallTop} >= ${toggle.titleBottom})`)
    assert.ok(toggle.titleHeight > 0 && toggle.smallHeight > 0, `Toggle ${toggle.name} renders both label and hint`)
    assert.equal(toggle.overflow, 0, `Toggle ${toggle.name} fits viewport with zero horizontal overflow`)
  }
  for (const { selector, initial, focused, opened, collapsed } of disclosures) assert.deepEqual({ initial, focused, opened, collapsed }, { initial: true, focused: true, opened: true, collapsed: true }, `${selector} matches its first-load state and supports native focus and toggling`)
  assert.equal(spiritHelper.inputCount, 7, 'Spirit helper exposes all 7 gear, campaign, flat Sceptre and Beidat inputs')
  assert.deepEqual(spiritHelper.inputNames, [
    'spirit-helper-campaign',
    'spirit-helper-sceptre',
    'spirit-helper-amulet',
    'spirit-helper-body-armour',
    'spirit-helper-helmet',
    'spirit-helper-beidats-will',
    'spirit-helper-other',
  ], 'Spirit helper includes flat Sceptre Spirit beside Amulet, Body Armour and Helmet')
  assert.deepEqual(spiritHelper.sceptreGroupInputs, [
    { name: 'sceptre-type', type: 'radio', value: 'rattling' },
    { name: 'sceptre-type', type: 'radio', value: 'stoic' },
    { name: 'sceptre-type', type: 'radio', value: 'other' },
  ], 'Your sceptre group renders the 3-way sceptre selector by default')
  assert.equal(spiritHelper.sceptreInputCount, 0, 'Your sceptre group renders zero numeric Spirit inputs')
  assert.equal(spiritHelper.hasLegacySceptreInputs, false, 'Removed sceptre base and % inputs are absent')
  assert.equal(spiritHelper.sceptreGroupOverflow, 0, 'Your sceptre group fits the viewport with zero horizontal overflow')
  assert.equal(spiritHelper.sceptreGroupOverflowStoic, 0, 'Your sceptre group with Stoic + Discipline fits the viewport with zero horizontal overflow')
  assert.match(spiritHelper.sceptreHelperSummary, /Calculate Spirit from gear and campaign · 115 Spirit/)
  assert.deepEqual(spiritHelper.sceptreToggle, {
    initialChecked: true,
    before: 'Rattling Sceptre (2 free Warriors)',
    rattling: 'Rattling Sceptre (2 free Warriors)',
    rattlingChecked: true,
    other: 'No Warrior sceptre',
    otherChecked: true,
    stoicDisciplineInitial: false,
    stoicOff: 'Stoic Sceptre (Discipline off)',
    stoicLv5: 'Stoic Sceptre · Discipline Lv 5 (+41 ES)',
    rechecked: 'Rattling Sceptre (2 free Warriors)',
    recheckedState: true,
  }, '3-way sceptre selector defaults to Rattling Sceptre and switches cleanly across Rattling, Other, and Stoic (+ Discipline Lv 5)')
  assert.equal(spiritHelper.hasUnsourcedMax, false, 'Spirit helper omits unsourced slot maxima')
  assert.match(spiritHelper.text, /1\.0\.0 rate: 1 Spirit per 25 max Life\. Reserves 33% max Life\./)
  assert.match(spiritHelper.summaryText, /297 Spirit/)
  assert.match(spiritHelper.summaryText, /Beidat's Will: \+32 Spirit/)
  assert.equal(spiritHelper.appliedSpirit, '297', 'Use this total fills Total Spirit directly')
  assert.match(spiritHelper.overridesText, /Total Spirit\s*297/, 'Use this total updates Current overrides immediately')
  assert.equal(spiritHelper.overflow, 0, 'Expanded Spirit helper fits the viewport')
  assert.equal(spiritHighHint.visible, true, 'Total Spirit above 1,000 shows the calm hint')
  assert.equal(spiritHighHint.text, 'High Spirit budgets above 1,000 can take longer to search. Narrowing the minion pool or pinning key minions keeps searches fast.')
  assert.equal(spiritHighHint.role, null, 'The high-Spirit hint is not an alert')
  assert.equal(spiritHighHint.alerts, 0, 'High Spirit raises no visible alert')
  assert.equal(spiritHighHint.insideLabel, true, 'The hint stays inside the Total Spirit field')
  for (const key of ['overflow', 'labelOverflow', 'stepOverflow', 'pageOverflow']) assert.equal(spiritHighHint[key], 0, `High-Spirit hint ${key} is zero`)
  assert.ok(budgetBars.cardCount > 0, 'Ranked lineup cards render in the browser')
  assert.equal(spectreTags.length, budgetBars.cardCount)
  const chipLabel = 'Spectre · 1.0 estimate'
  const chipDetail = "Spell damage uses 1.0 Summon Spectre ×1.25 without the pre-1.0 attack ratio. Attack Spectres keep pinned 1.0 actor tables and estimated attack scaling. Vaal Guard (32), Plague Harvester (60) and Forgotten Stag (65) use GhazzyTV 1.0 creator-observation Spirit defaults (2026-12-13, base vs build-reduced unknown), while other Spectres keep pre-1.0 costs."
  const copyNote = `Note: ${chipLabel}. ${chipDetail}`
  assert.ok(spectreTags.some(card => card.hasSpectre), 'Default level 7 comparison includes at least one Bind Spectre lineup')
  assert.ok(spectreTags.some(card => !card.hasSpectre), 'Default level 7 comparison includes at least one non-Spectre lineup')
  for (const card of spectreTags) {
    assert.equal(card.hasChip, card.hasSpectre, 'Spectre estimate chip appears only on cards containing a Bind Spectre')
    assert.equal(card.hasOldBox, false, 'The two-line orange Spectre warning box is gone')
    if (card.hasSpectre) {
      assert.equal(card.chipTag, 'BUTTON')
      assert.equal(card.chipText, chipLabel)
      assert.equal(card.chipTitle, chipDetail, 'Chip carries the native title tooltip')
      assert.equal(card.chipInSummary, false, 'Chip is not nested inside the card summary toggle')
      assert.equal(card.chipOneLine, true, 'Chip stays on one compact line')
      assert.equal(card.chipInsideCard, true, 'Chip stays inside the card')
      assert.equal(card.chipOverflow, 0, 'Chip text does not overflow')
      assert.equal(card.collapsedVisible, true, 'Chip is visible when the card is collapsed')
      assert.equal(card.expandedVisible, true, 'Chip stays visible when the card is expanded')
      assert.equal(card.noteHiddenInitially, true, 'Detail note starts hidden')
      assert.equal(card.noteShownOnTap, true, 'Tapping the chip reveals the detail note')
      assert.equal(card.expandedAttr, 'true')
      assert.equal(card.cardStayedClosed, true, 'Tapping the chip does not toggle the lineup card')
      assert.equal(card.noteText, chipDetail)
      assert.equal(card.noteOverflow, 0, 'Detail note fits without horizontal overflow')
      assert.equal(card.noteHiddenOnSecondTap, true, 'A second tap hides the detail note')
      assert.equal(card.copied.split('\n').filter(line => line === copyNote).length, 1, 'Copied summary for a Spectre lineup includes one estimate note line')
    } else {
      assert.equal(card.copied.includes(chipLabel), false, 'Copied summary for a non-Spectre lineup omits the Spectre note')
    }
    assert.doesNotMatch(card.copied, /;/, 'Copied summary contains no semicolons')
  }
  assert.equal(budgetBars.pageOverflowWithCards, 0, 'Page with rendered lineup cards and budget bars fits with zero horizontal overflow')
  assert.equal(budgetBars.armyBudgetCount, 0, 'Ranked card headers omit the duplicate .army-budget Spirit block')
  assert.equal(budgetBars.headers.length, budgetBars.cardCount)
  for (const header of budgetBars.headers) {
    assert.equal(header.hasArmyBudget, false, 'Card header contains no .army-budget block')
    assert.equal(header.childCount, 2, 'Card header renders only .army-position and .army-overview')
    assert.equal(header.trackCount, 3, 'Card header uses a 2-content-column + chevron grid with no empty Spirit column')
    assert.equal(header.overflow, 0, 'Card header has zero horizontal overflow')
    assert.ok(header.trailingGapDelta <= 2, `Card overview reaches the chevron with no empty right-hand gap (delta ${header.trailingGapDelta}px)`)
  }
  for (const bar of budgetBars.bars) {
    assert.equal(bar.visible, true, 'Spirit budget bar remains visible on every ranked card')
  }
  assert.equal(attribution.length, budgetBars.cardCount)
  for (const card of attribution) {
    assert.ok(card.blocks.length > 0, 'Every expanded card shows per-minion attribution')
    assert.equal(card.hiddenWhileCollapsed, true, 'Attribution stays hidden while the card is collapsed')
    assert.doesNotMatch(card.summaryText, /Boss DPS|Pack DPS|Enables assumed Shock|Muster type|capacity/, 'Collapsed headers stay scannable')
    assert.equal(card.pageOverflow, 0, 'An expanded card with attribution fits with zero horizontal overflow')
    for (const block of card.blocks) {
      assert.deepEqual([block.visible, block.inSummary, block.inLineup, block.insideCard], [true, false, true, true], 'Attribution is visible inside the expanded lineup and card')
      assert.equal(block.overflow, 0, 'Attribution text wraps without horizontal overflow')
      assert.ok(block.tagsOverflow.every(right => right <= 1), 'Attribution tags stay inside the card')
      assert.match(block.text, /^Boss DPS [\d,]+ \((<1|\d+)%\) · Pack DPS [\d,]+ \((<1|\d+)%\)/)
      assert.match(block.fillWidth, /^\d+(?:\.\d+)?%$/)
      assert.doesNotMatch(block.text, /;/)
    }
    assert.doesNotMatch(card.summaryText, /breakpoint|Efficiency check/, 'Breakpoints never enter collapsed headers')
    for (const block of card.breakpoints) {
      assert.deepEqual([block.visible, block.inSummary, block.inDetail, block.insideCard, block.overflow], [true, false, true, true, 0], 'Breakpoints render inside the expanded card body without overflow')
      assert.match(block.text, /^Next Spirit breakpoints: \d+ spare · |^Efficiency check: /)
      assert.doesNotMatch(block.text, /;/)
    }
  }
  assert.ok(attribution.some(card => card.breakpoints.length), 'At least one default lineup shows Spirit breakpoints')
  assert.equal(calculationTrace.exists, true, 'Every lineup has a calculation trace inside Details for theorycrafters')
  assert.equal(calculationTrace.initiallyClosed, true, 'Calculation trace starts collapsed')
  assert.equal(calculationTrace.emptyWhileClosed, true, 'Calculation trace renders only when opened')
  assert.ok(calculationTrace.sections >= 8 && calculationTrace.tags > 0, 'Opened trace shows nested steps with provenance tags')
  assert.match(calculationTrace.text, /Base hit at gem level \d+/)
  assert.match(calculationTrace.text, /Boss DPS/)
  assert.match(calculationTrace.text, /First Freeze|Control/)
  assert.match(calculationTrace.text, /Score/)
  assert.doesNotMatch(calculationTrace.text, /\bFit\b/)
  assert.doesNotMatch(calculationTrace.text, /;/)
  assert.ok(calculationTrace.overflow <= 0, `Calculation trace has no internal horizontal overflow (${calculationTrace.overflow})`)
  assert.equal(calculationTrace.pageOverflow, 0, 'Opened calculation trace never widens the page')
  for (const card of attribution) {
    assert.equal(card.formulas.length, 1, 'Every expanded card shows one Score formula line')
    assert.doesNotMatch(card.summaryText, /Score [\d.]+ = /, 'The Score formula never enters collapsed headers')
    assert.equal(card.hasArmyCode, false, 'Card face omits internal 3-letter army code')
    assert.equal(card.fitLabel.visible, true, 'Score label is visible on .army-score')
    assert.match(card.fitLabel.text, /^Score$/i)
    assert.match(card.fitLabel.ariaLabel, /^Score [\d.]+ out of 100$/)
    assert.equal(card.statChips.length, 6, 'Every Balanced card face shows all 6 labeled stat chips (including Durability and Control)')
    for (const chip of card.statChips) {
      assert.deepEqual([chip.visible, chip.overflow, chip.insideCard], [true, 0, true], `Stat chip "${chip.text}" renders visibly without overflow`)
      assert.doesNotMatch(chip.text, /Safety|Protection|;/)
    }
    assert.match(card.statChips[0].text, /^[\d,]+ Avg DPS$/)
    const [, formulaDurability] = card.formulas[0].text.match(/Durability ([\d.]+) ×/) ?? []
    const [, formulaControl] = card.formulas[0].text.match(/Control ([\d.]+) ×/) ?? []
    assert.equal(card.statChips[1].text, `${formulaDurability} /100 Durability`, 'Durability chip matches Score formula Durability 1-to-1')
    assert.equal(card.statChips[2].text, `${formulaControl} /100 Control`, 'Control chip matches Score formula Control 1-to-1')
    assert.match(card.statChips[3].text, /^\d+ minions?$/)
    assert.match(card.statChips[4].text, /^\d+ skill gems$/)
    assert.match(card.statChips[5].text, /^\d+ support gems$/)
    assert.doesNotMatch(card.lineupText, /applicable efficiency|present \d+%|able to act \d+%/, 'Per-minion reservation efficiency and presence lines move into theorycrafter details')
    assert.equal(card.theorycrafter.exists, true)
    assert.equal(card.theorycrafter.summaryText, 'Details for theorycrafters')
    assert.equal(card.theorycrafter.initiallyClosed, true, 'Details for theorycrafters starts collapsed inside expanded cards')
    assert.equal(card.theorycrafter.bodyHiddenInitially, true, 'Theorycrafter tables stay hidden until opened')
    assert.equal(card.theorycrafter.openAfterClick, true, 'Details for theorycrafters opens cleanly on click')
    assert.equal(card.theorycrafter.bodyVisibleAfterClick, true, 'Theorycrafter tables appear when opened')
    assert.equal(card.theorycrafter.overflow, 0, 'Expanded theorycrafter details have zero internal overflow')
    assert.equal(card.theorycrafter.pageOverflow, 0, 'Page has zero horizontal overflow when theorycrafter details open')
    assert.equal(card.theorycrafter.closedAfterSecondClick, true, 'Details for theorycrafters closes cleanly on second click')
    assert.match(card.theorycrafter.bodyText, /Raw minion HP pool/)
    assert.match(card.theorycrafter.bodyText, /Available minion HP pool/)
    assert.match(card.theorycrafter.bodyText, /DPS \/ Durability scores/)
    assert.doesNotMatch(card.fullCardText, /\{"present":|"acting":|frost-mage\.presence:|warrior\.presence:|lightning-wraith\.presence:|DPS \/ Protection|Safety|\bFit\b|;/, 'Card UI omits raw JSON assumptions, mixed Safety/Protection labels, Fit labels, and semicolons')
    for (const block of card.formulas) {
      assert.deepEqual([block.visible, block.inSummary, block.inDetail, block.insideCard, block.overflow], [true, false, true, true, 0], 'The Score formula renders inside the expanded card body without overflow')
      assert.match(block.text, /^Score [\d.]+ = DPS [\d.]+ × 60% \+ Durability [\d.]+ × 20% \+ Control [\d.]+ × 20%$/)
    }
  }
  assert.deepEqual([priority.exists, priority.visible, priority.value, priority.labelText, priority.accessibleName], [true, true, 'balanced', 'Priority', 'Priority for score'], 'Priority renders with a clear label')
  assert.deepEqual(priority.options, ['Balanced', 'Pure DPS', 'DPS + Freeze control', 'Defensive'])
  assert.equal(priority.sameControls, true, 'Priority shares the Rank for controls group')
  assert.equal(priority.followsRanking, true, 'Priority sits right after Rank for')
  assert.equal(priority.insideToolbar, true, 'Priority stays inside the Step 3 toolbar')
  assert.deepEqual([priority.overflow, priority.toolbarOverflow, priority.pageOverflow], [0, 0, 0], 'Priority adds zero horizontal overflow')
  assert.equal(sandbox.initiallyClosed, true, 'Check my current army starts collapsed')
  assert.equal(sandbox.aboveCards, true, 'The sandbox sits above the ranked cards')
  assert.deepEqual(sandbox.loadButton, { visible: true, inSummary: false, insideCard: true }, 'Load into sandbox sits in the card action bar, outside the collapsed header')
  assert.equal(sandbox.loaded.open, true, 'Load into sandbox opens the sandbox')
  assert.ok(sandbox.loaded.rows > 0)
  assert.deepEqual(
    sandbox.loaded.rowOrder.map(({ group, supports }) => ({ group, supports })),
    sandbox.card1LineupRows,
    'Load into sandbox matches card #1 arrangedLineup minion row order and support slot order 1-for-1',
  )
  if (sandbox.card1LineupRows[0]?.supports[0] === 'Muster') {
    assert.equal(sandbox.loaded.rowOrder[0].supports[0], 'Muster', 'Muster lands in Support 1 when card #1 shows Muster in slot 1')
  }
  for (const row of sandbox.loaded.rowOrder) {
    assert.ok(row.supportLabels.length > 0)
    row.supportLabels.forEach((label, idx) => {
      assert.deepEqual(label, { text: `Support ${idx + 1}`, visible: true, overflow: 0, inside: true }, `Sandbox support label Support ${idx + 1} renders visibly without overflow`)
    })
  }
  assert.match(sandbox.loaded.badge, /^Matches #1 · Score [\d.]+$/)
  assert.match(sandbox.loaded.result, /Matches #1/)
  assert.match(sandbox.loaded.result, /Available minion HP pool/)
  assert.doesNotMatch(sandbox.loaded.result, /Available capacity|Safety|Protection|\bFit\b/)
  assert.match(sandbox.infeasible.result, /^Not feasible under current inputs/)
  assert.match(sandbox.infeasible.result, /Spirit budget/)
  assert.doesNotMatch(sandbox.infeasible.result, /vs #1|Matches|\bFit\b/, 'Infeasible armies never show a comparable Score')
  assert.equal(sandbox.infeasible.badge, 'Not feasible')
  assert.equal(sandbox.cleared.rows, 0)
  for (const state of ['loaded', 'infeasible', 'cleared']) {
    assert.equal(sandbox[state].overflow, 0, `The ${state} sandbox has zero horizontal overflow`)
    assert.equal(sandbox[state].rowOverflow, 0, `The ${state} sandbox rows and stats wrap without overflow`)
    assert.equal(sandbox[state].controlsInside, true, `The ${state} sandbox keeps every control inside the panel`)
    assert.equal(sandbox[state].pageOverflow, 0, `The page has zero horizontal overflow with the ${state} sandbox open`)
    assert.doesNotMatch(sandbox[state].result, /;/)
  }
  for (const bar of budgetBars.bars) {
    assert.equal(bar.visible, true, 'Spirit budget bar is visible on every lineup card')
    assert.equal(bar.total, 220)
    assert.equal(bar.used + bar.remaining, bar.total, 'Used + remaining equals total Spirit')
    assert.match(bar.width, /^\d+(?:\.\d+)?%$/, 'Spirit budget bar width is a valid percentage')
    assert.equal(bar.meterMax, '220')
    assert.match(bar.text, new RegExp(`${bar.used} / 220 Spirit`))
    assert.match(bar.text, new RegExp(`${bar.remaining} remaining`))
  }
  assert.deepEqual(warriorDefault, {
    autoButton: true,
    text: 'Lv 8 auto',
    resetVisible: false,
    resetAllVisible: false,
    oldControlsAbsent: true,
  })
  assert.equal(warriorReset, true)
  assert.equal(missingLevel.exports, 0, 'A cleared required level cannot be exported with an implicit default')
  assert.match(missingLevel.error, /Gem level is required/, 'Export explains the required level')
  for (const { name, invalid, revealed, focused, submitted, saved } of validation) {
    assert.equal(invalid, true, `${name} fails native validation`)
    assert.equal(revealed, true, `${name} opens every enclosing disclosure`)
    assert.equal(focused, true, `${name} receives native validation focus`)
    assert.equal(submitted, 0, 'Invalid inputs cannot apply')
    assert.equal(saved, null, 'Invalid inputs cannot save')
  }
  assert.equal(level20.pool.length, 19)
  assert.equal(level20.viewport, width, 'The browser uses the requested desktop or phone width')
  assert.ok(level20.pool.every(input => !input.disabled), 'All nineteen visible non-Infernalist profiles remain eligible at effective level 20 (Infernal Hound stays locked)')
  assert.equal(level20.overflow, 0, 'The expanded minion pool fits the viewport')
  assert.ok(level20.badges.length >= 10, 'Every visible eligible minion shows a live cost badge')
  for (const badge of level20.badges) {
    assert.deepEqual([badge.visible, badge.overflow, badge.insideRow], [true, 0, true], `${badge.minion} badge fits beside its Pin button`)
    assert.match(badge.text, /^(\d+ free \+ )?\d+(–\d+)? Spirit( · max \d+)?$/)
  }
  assert.equal(level20.badges.find(b => b.minion === 'wolf-pack-presence')?.text, '60 Spirit · max 1')
  assert.equal(spectreBaseSpirit.inlinePoolInputs, 0, 'Minion pool no longer renders inline base Spirit inputs')
  assert.deepEqual(spectreBaseSpirit.names, research.planning_catalog.skills.filter(s => !s.disabled_reason).map(s => `${s.id}-base-spirit`), 'Every selectable minion, companion, and Spectre gets a base Spirit input inside Advanced assumptions')
  assert.equal(spectreBaseSpirit.summary, 'Custom base Spirit on your gems')
  assert.equal(spectreBaseSpirit.caption, 'Catalog 1.0 table costs, GhazzyTV 1.0 creator observations (Vaal Guard 32, Plague Harvester 60, Forgotten Stag 65), and pre-1.0 costs for other Spectres are used by default. Enter the base Spirit shown on your skill gem before reservation efficiency. Bones of Ullr and passives apply on top.')
  assert.deepEqual(spectreBaseSpirit.resetInitial, { visible: true, disabled: true })
  assert.deepEqual([spectreBaseSpirit.panelOverflow, spectreBaseSpirit.gridOverflow], [0, 0], 'Expanded base Spirit panel and grid have zero horizontal overflow')
  for (const row of spectreBaseSpirit.rows) {
    assert.deepEqual([row.visible, row.inputInside, row.overflow], [true, true, 0], `${row.id} base Spirit input renders cleanly inside Advanced assumptions`)
  }
  const placeholderById = Object.fromEntries(spectreBaseSpirit.rows.map(row => [row.id, row.placeholder]))
  assert.deepEqual(placeholderById, {
    sniper: '30', warrior: '22', 'frost-mage': '39', 'storm-mage': '39', 'frost-wraith': '59', 'lightning-wraith': '71', 'vaal-guard': '32', 'gargantuan-wasp': '84', 'plague-harvester': '60', 'unearthed-runecaster': '60', 'faridun-impaler': '67', 'forgotten-stag': '65',
    arsonist: '39', reaver: '30', brute: '48', cleric: '20', hound: '0', 'wolf-pack': '60', 'rhoa-companion': '100', 'ravenous-swarm': '30',
  }, 'Base Spirit placeholders match 1.0 table costs, GhazzyTV creator observations (Vaal Guard 32, Plague Harvester 60, Forgotten Stag 65), and pre-1.0 Spectre defaults')
  // Bones of Ullr is 22% here: round(42 / 1.22) = 34, round(59 / 1.22) = 48, round(32 / 1.22) = 26, round(60 / 1.22) = 49, round(84 / 1.22) = 69.
  assert.equal(level20.badges.find(b => b.minion === 'frost-wraith-presence')?.text, '48 Spirit · max 2')
  assert.equal(level20.badges.find(b => b.minion === 'vaal-guard-presence')?.text, '26 Spirit · max 3')
  assert.equal(level20.badges.find(b => b.minion === 'plague-harvester-presence')?.text, '49 Spirit · max 2')
  assert.ok(!level20.badges.some(b => b.minion === 'powered-zealot-presence'))
  assert.equal(level20.badges.find(b => b.minion === 'gargantuan-wasp-presence')?.text, '69 Spirit · max 1')
  assert.equal(spectreBaseSpirit.badInput.badInput, true, 'Typing a minus sign keeps native badInput state instead of wiping the field')
  assert.equal(spectreBaseSpirit.badInput.placeholder, '59', 'badInput preserves the catalog placeholder instead of NaN–NaN')
  assert.ok(!spectreBaseSpirit.badInput.overridesText.includes('NaN'), 'Current overrides never renders NaN–NaN')
  assert.deepEqual(spectreBaseSpirit.afterDelete, { badInput: false, value: '' }, 'Deleting the partial sign recovers cleanly')
  assert.equal(spectreBaseSpirit.customBadge, '34 Spirit · max 2', 'A typed gem cost updates the live badge')
  assert.equal(spectreBaseSpirit.customSummary, 'Custom base Spirit on your gems · 1 custom', 'Summary shows count of custom base Spirit overrides')
  assert.equal(spectreBaseSpirit.clearedBadge, '48 Spirit · max 2', 'Clearing returns to the catalog cost')
  assert.deepEqual(spectreBaseSpirit.forgottenStagCustom, {
    placeholder: '65',
    badgeBefore: '53 Spirit · max 1',
    badgeAfter: '41 Spirit · max 2',
    summary: 'Custom base Spirit on your gems · 1 custom',
    inputValue: '50',
    inputInside: true,
    rowOverflow: 0,
    pageOverflow: 0,
  }, 'Forgotten Stag exposes the 65 Spirit placeholder and a live Custom base Spirit override')
  assert.deepEqual(spectreBaseSpirit.forgottenStagCleared, {
    badge: '53 Spirit · max 1',
    value: '',
    placeholder: '65',
    summary: 'Custom base Spirit on your gems',
  }, 'Clearing Forgotten Stag Custom base Spirit restores the 65 Spirit creator-observation default')
  // Non-Spectre Frost Mage (25 / 1.22 -> 20) and Companion Wolf Pack (40, unaffected by Ullr) update live and reset cleanly.
  assert.deepEqual(spectreBaseSpirit.nonSpectreCustom, {
    frostMageBadge: '20 Spirit · max 5',
    wolfPackBadge: '40 Spirit · max 1',
    summary: 'Custom base Spirit on your gems · 2 custom',
    resetDisabled: false,
  })
  assert.deepEqual(spectreBaseSpirit.afterReset, {
    frostMageBadge: '32 Spirit · max 3',
    wolfPackBadge: '60 Spirit · max 1',
    frostMageValue: '',
    wolfPackValue: '',
    summary: 'Custom base Spirit on your gems',
    resetDisabled: true,
  })
  assert.deepEqual([spectreBaseSpirit.poolOverflow, spectreBaseSpirit.pageOverflow], [0, 0])
  assert.equal(poolLevels.oldPanelAbsent, true, 'Old Advanced per-skill effective levels panel is removed')
  assert.equal(poolLevels.spectreLegendText, 'Bind Spectre', 'Spectres fieldset legend labels the shared Bind Spectre level control')
  assert.deepEqual(poolLevels.spectreRowsWithLevel, [], 'Individual Spectre rows do not render separate level controls')
  assert.ok(poolLevels.controlIds.includes('warrior') && poolLevels.controlIds.includes('sniper') && poolLevels.controlIds.includes('bind-spectre'))
  for (const button of [...poolLevels.buttonMetrics, ...poolLevels.afterCustomSteps.customButtons]) {
    assert.ok(button.ariaLabel.length > 0, `${button.name} has an aria-label`)
    assert.ok(button.width >= 43.5 && button.height >= 43.5, `${button.name} has a 44px touch target (${button.width}x${button.height} at ${width}px)`)
    assert.equal(button.insidePool, true, `${button.name} stays inside Minion pool at ${width}px`)
  }
  assert.deepEqual(poolLevels.warriorTip, {
    visible: true,
    text: 'Enter the level printed on your sceptre. Your + Minion skill levels adds on top automatically (Level 2 with +1 scores as Level 3).',
    overflow: 0,
    insideRow: true,
  }, `Skeletal Warrior level tip is always visible inside its row without overflow at ${width}px`)
  assert.deepEqual(poolLevels.sniperCustomAfterClick, {
    text: 'Lv 20',
    hasReset: true,
    resetAllVisible: true,
    customHintVisible: true,
    customHintText: 'Other custom levels are final: include your + Minion skill levels.',
    customHintOverflow: 0,
  }, 'Clicking Lv N auto makes it custom and reveals reset, Reset all levels, and the custom-level hint')
  assert.deepEqual(poolLevels.warriorSceptreLive, {
    text: 'Sceptre Lv 2',
    effectiveLevel: '3',
    sceptreLevel: '2',
    tipText: 'Scores as Lv 3 (Sceptre Lv 2 + 1). Enter the level printed on your sceptre. Your + Minion skill levels adds on top automatically.',
    badgeChanged: true,
    poolOverflow: 0,
    pageOverflow: 0,
  }, `Sceptre Lv 2 with +1 bonus displays and scores Warriors at Lv 3 and updates Spirit badge live with zero overflow at ${width}px`)
  assert.equal(poolLevels.afterCustomSteps.sniperLevel, 'Lv 1')
  assert.equal(poolLevels.afterCustomSteps.sniperBadgeChanged, true, 'Stepping Sniper level updates its Spirit badge live')
  assert.equal(poolLevels.afterCustomSteps.wolfLevel, 'Lv 12')
  assert.equal(poolLevels.afterCustomSteps.wolfTextChanged, true, 'Stepping Wolf Pack level updates its wolf count live')
  assert.match(poolLevels.afterCustomSteps.wolfText, /5 wolves per pack/)
  assert.equal(poolLevels.afterCustomSteps.spectreLevel, 'Lv 19')
  assert.deepEqual([poolLevels.afterCustomSteps.poolOverflow, poolLevels.afterCustomSteps.pageOverflow], [0, 0], `Pool level controls fit without overflow at ${width}px`)
  assert.deepEqual(poolLevels.afterSingleReset, { sniperText: 'Lv 20 auto', sniperResetGone: true, resetAllStillVisible: true })
  assert.deepEqual(poolLevels.afterResetAll, {
    resetAllGone: true,
    customHintGone: true,
    warriorText: 'Lv 20 auto',
    wolfText: 'Lv 20 auto',
    spectreText: 'Lv 20 auto',
    poolOverflow: 0,
    pageOverflow: 0,
  }, 'Reset all levels restores every skill to auto and hides itself')
  assert.deepEqual(poolLevels.lockedState, { reaverControl: false, spectreControl: false }, 'Locked rows and locked Spectres show no level control')
  assert.ok(poolLevels.lineupLevels.length > 0 && poolLevels.lineupLevels.every(text => /· Lv \d+/.test(text)), 'Lineup cards show per-minion Lv N')
  const warriorBadgeMatch = level20.badges.find(b => b.minion === 'warrior-presence')?.text.match(/^2 free \+ (\d+) Spirit · max (\d+)$/)
  assert.ok(warriorBadgeMatch, 'Default Rattling Warrior badge shows 2 free + paid Spirit cost and max count')
  assert.equal(Number(warriorBadgeMatch[2]), 2 + Math.floor(100 / Number(warriorBadgeMatch[1])), 'Warrior max counts 2 free + paid Warriors within the edited 100 Spirit budget')
  assert.deepEqual([constraints.pinPressed, constraints.pinText, constraints.pinInsideRow], ['true', 'Pinned', true], 'The Pin toggle presses and stays inside its minion row')
  assert.equal(constraints.supportCheckboxes, 42)
  assert.deepEqual(constraints.unchecked, ['support-deep-freeze', 'support-elemental-army', 'support-last-gasp', 'support-maim'])
  assert.match(constraints.summary, /38 of 42 supports · 4 excluded/)
  assert.match(constraints.step2Summary, /· 1 pinned · 4 supports off/)
  assert.deepEqual([constraints.poolOverflow, constraints.minionPoolOverflow, constraints.pageOverflow], [0, 0, 0], 'Support pool and pinned minion pool fit the viewport')
  assert.deepEqual(constraints.restored.pinPressed, 'false')
  assert.match(constraints.restored.summary, /All 42 supports/)
  assert.equal(minionPoolBulk.initial.viewport, width, `MinionPool bulk actions run at true ${width}px viewport width`)
  assert.ok(minionPoolBulk.initial.noteText.includes('Disable all clears any pins.'), 'MinionPool note states that Disable all clears pins')
  assert.equal(minionPoolBulk.initial.noteText.includes(';'), false, 'MinionPool note contains no semicolons')
  assert.deepEqual([minionPoolBulk.initial.enableText, minionPoolBulk.initial.disableText], ['Enable all', 'Disable all'])
  assert.deepEqual([minionPoolBulk.initial.enableDisabled, minionPoolBulk.initial.disableDisabled], [false, false], 'Both Enable all and Disable all start enabled at default level 7')
  assert.deepEqual([minionPoolBulk.initial.controlsVisible, minionPoolBulk.initial.controlsInside], [true, true], 'Enable all, Disable all, and Show unavailable stay visible inside MinionPool')
  assert.deepEqual([minionPoolBulk.initial.actionsOverflow, minionPoolBulk.initial.poolOverflow, minionPoolBulk.initial.pageOverflow], [0, 0, 0], 'MinionPool actions bar fits with zero horizontal overflow')
  assert.equal(minionPoolBulk.pinPressedBefore, 'true')
  assert.deepEqual(minionPoolBulk.afterEnableAll, { enableDisabled: true, disableDisabled: false, allChecked: true, pinStillPressed: 'true', poolOverflow: 0, pageOverflow: 0 }, 'Enable all checks all eligible minions, preserves pins, disables itself, and keeps zero overflow')
  assert.equal(minionPoolBulk.afterDisableAll.enableDisabled, false)
  assert.equal(minionPoolBulk.afterDisableAll.disableDisabled, true)
  assert.equal(minionPoolBulk.afterDisableAll.noneChecked, true, 'Disable all unchecks all eligible minions')
  assert.equal(minionPoolBulk.afterDisableAll.pinCleared, 'false', 'Disable all clears pinned minions')
  assert.match(minionPoolBulk.afterDisableAll.step2Summary, /0 minions enabled/)
  assert.deepEqual([minionPoolBulk.afterDisableAll.actionsOverflow, minionPoolBulk.afterDisableAll.poolOverflow, minionPoolBulk.afterDisableAll.pageOverflow], [0, 0, 0], 'MinionPool stays overflow-free after Disable all')
  assert.equal(minionPoolBulk.noMinionsResult.cardCount, 0, 'All-disabled pool never renders an empty ranked card')
  assert.match(minionPoolBulk.noMinionsResult.statusText, /No feasible lineups for these inputs/)
  assert.match(minionPoolBulk.noMinionsResult.limitText, /No minions are enabled in the minion pool/)
  assert.equal(minionPoolBulk.noMinionsResult.alerts, 0, 'All-disabled pool renders zero error alerts')
  assert.equal(minionPoolBulk.noMinionsResult.pageOverflow, 0)
  assert.equal(impossibleFullSupports.defaultChecked, false, 'Require full support sets defaults OFF on fresh setup')
  assert.equal(impossibleFullSupports.warningsBeforeToggle, 0, 'Partial mode with limit < sockets shows no warning')
  assert.equal(impossibleFullSupports.checkedAfterToggle, true, 'Warning never silently changes Require full support sets')
  assert.equal(impossibleFullSupports.warningsAfterToggle.length, 1, 'Warns once in Step 2 next to Support gem limit')
  for (const warning of impossibleFullSupports.warningsAfterToggle) {
    assert.match(warning, /Full support sets need 2 support gems per minion, but your support gem limit is 1\./)
    assert.equal(warning.includes(';'), false)
  }
  assert.equal(impossibleFullSupports.impossible.cardCount, 0, 'Impossible full support sets never rank an empty #1 card')
  assert.match(impossibleFullSupports.impossible.statusText, /No feasible lineups for these inputs/)
  assert.match(impossibleFullSupports.impossible.fixText, /Full support sets need 2 support gems per minion, but your support gem limit is 1\./)
  assert.equal(impossibleFullSupports.impossible.fixButtonVisible, true, 'One-click fix button is visible')
  assert.equal(impossibleFullSupports.impossible.sidebarEmpty, 'No feasible lineup')
  assert.equal(impossibleFullSupports.impossible.pageOverflow, 0)
  assert.deepEqual(impossibleFullSupports.afterFix, {
    checked: false,
    warnings: 0,
    cardCount: 6,
    firstCard: impossibleFullSupports.afterFix.firstCard,
    hasEmptyCard: false,
    pageOverflow: 0,
  }, 'One-click button turns off Require full support sets, clears warnings, and ranks real nonempty lineups')
  assert.match(impossibleFullSupports.afterFix.firstCard, /Skeletal Sniper/)
  assert.equal(impossibleFullSupports.resetChecked, false, 'Reset returns Require full support sets to OFF')
  assert.equal(level20.planningOverflow, 0, 'Planning inputs fit the viewport')
  assert.equal(reservation.sameControl && reservation.focused && reservation.groupSelector, true, 'Custom rows retain focus and expose scoped skill selection')
  assert.deepEqual(reservation.typing, [{ value: '', badInput: true }, { value: '-5', badInput: false }, { value: '-5', badInput: false }, { value: '-5.2', badInput: false }, { value: '-5.25', badInput: false }], 'Signed fractional values survive native editing')
  assert.match(reservation.draft, /-5\.25%/, 'Typed percentages update the draft immediately')
  for (const { name, typed, value, valid } of numeric) {
    assert.equal(value, typed, `${name} retains native signed/fractional/exponent editing`)
    assert.equal(valid, true, `${name} remains valid`)
  }
  assert.deepEqual(badNumber, { badInput: true, exports: 0, submitted: 0, saved: null }, 'Incomplete optional numbers cannot apply, save or export default values')
  assert.equal(externalNumber, '22', 'Slider changes synchronize an edited number control')
  assert.equal(typedSave.free_warriors_from_sceptre, 2)
  assert.equal(typedSave.max_support_gems, 5)
  assert.equal(typedSave.bones_of_ullr_efficiency_percent, 22)
  assert.equal(typedSave.target.cold_resistance, -25.5)
  assert.equal(typedSave.combat.freeze_window, 4.5)
  assert.equal(typedSave.combat.ranged_firing_uptime, .575)
  assert.equal(typedSave.groups['frost-mage'].presence.present, .755)
  assert.equal(typedSave.groups['frost-mage'].presence.acting, .305)
  assert.deepEqual(resetNumber, { value: '', badInput: false, saved: null }, 'Reset clears native incomplete input as well as the model and save')
  assert.equal(floatingBarFlow.hiddenAfterReset, true, 'Floating action bar starts hidden after reset')
  assert.equal(floatingBarFlow.sidebarInitial.exists, true, 'Setup sidebar renders in the DOM')
  assert.equal(floatingBarFlow.sidebarInitial.ariaLabel, 'Setup summary')
  assert.equal(floatingBarFlow.sidebarInitial.statusRole, 'status')
  assert.equal(floatingBarFlow.sidebarInitial.statusLive, 'polite')
  assert.equal(floatingBarFlow.sidebarInitial.jumpHref, '#generated-minion-options')
  assert.equal(floatingBarFlow.sidebarInitial.hasSemicolon, false, 'Sidebar text contains no semicolons')
  assert.equal(floatingBarFlow.role, 'region')
  assert.equal(floatingBarFlow.ariaLabel, 'Unsaved input changes')
  assert.equal(floatingBarFlow.statusRole, 'status')
  assert.equal(floatingBarFlow.statusLive, 'polite')
  assert.equal(floatingBarFlow.floatingHasCompare, false, 'Floating action bar is Save-only with no redundant Compare button')
  assert.equal(floatingBarFlow.compareFocused, true, 'Active Compare button accepts keyboard focus')
  assert.equal(floatingBarFlow.saveFocused, true, 'Active Save button accepts keyboard focus')
  assert.equal(floatingBarFlow.pageOverflowWithBar, 0, 'Page has zero horizontal overflow with active overlay visible')
  assert.equal(floatingBarFlow.barOverflow, 0, 'Active overlay has zero internal horizontal overflow')
  assert.equal(floatingBarFlow.barWithinViewport, true, 'Active overlay fits completely inside viewport')
  const { geometry } = floatingBarFlow
  assert.ok(geometry, 'Active overlay geometry was captured')
  assert.equal(geometry.compareRadius, '6px', 'Compare button uses --radius-sm')
  assert.equal(geometry.saveRadius, '6px', 'Save button uses --radius-sm')
  assert.equal(geometry.barRadius, width <= 720 ? '0px' : '10px', 'Overlay uses --radius-lg on desktop/wide and 0px on mobile')
  assert.equal(floatingBarFlow.sidebarInitial.instances, 1, 'Exactly one setup card renders at every width')
  assert.equal(floatingBarFlow.sidebarInitial.oldCardPresent, false, 'The old in-form actions card is gone at every width')
  assert.equal(floatingBarFlow.sidebarInitial.hasResetButton, true, 'Reset default assumptions lives in the setup card')
  if (width >= 1280) {
    assert.equal(floatingBarFlow.sidebarInitial.visible, true, 'Wide viewport shows the sticky setup sidebar on first load')
    assert.equal(floatingBarFlow.sidebarInitial.position, 'sticky', 'Wide setup sidebar uses CSS sticky positioning, not fixed')
    assert.ok(Math.abs(floatingBarFlow.sidebarInitial.pageLeft - floatingBarFlow.sidebarInitial.pageRightMargin) <= 2, `Wide main+sidebar group is horizontally centered with equal outer margins (left=${floatingBarFlow.sidebarInitial.pageLeft}, right=${floatingBarFlow.sidebarInitial.pageRightMargin})`)
    assert.ok(Math.abs(floatingBarFlow.sidebarInitial.sidebarTop - floatingBarFlow.sidebarInitial.step0Top) <= 2, `Wide setup sidebar starts aligned with Step 0 card top (sidebarTop=${floatingBarFlow.sidebarInitial.sidebarTop}, step0Top=${floatingBarFlow.sidebarInitial.step0Top})`)
    assert.equal(floatingBarFlow.sidebarInitial.compositionIsList, true, 'Sidebar Current #1 renders a semantic <ul> list')
    assert.ok(floatingBarFlow.sidebarInitial.compositionItems.length >= 1, 'Sidebar Current #1 lists at least one minion group')
    assert.ok(floatingBarFlow.sidebarInitial.compositionItems.every(item => !item.includes(' + ')), 'Sidebar Current #1 renders one minion group per line with no + joiners')
    assert.equal(floatingBarFlow.sidebarInitial.overflow, 0, 'Wide setup sidebar has zero internal overflow initially')
    assert.equal(floatingBarFlow.sidebarInitial.pageOverflow, 0, 'Wide page has zero overflow with setup sidebar')
    assert.equal(floatingBarFlow.sidebarInitial.statusText, 'Default setup')
    assert.equal(floatingBarFlow.sidebarInitial.spiritInputValue, '220')
    assert.equal(floatingBarFlow.sidebarInitial.gemLevelInputValue, '7')
    assert.equal(floatingBarFlow.sidebarInitial.bonusInputValue, '1')
    assert.equal(floatingBarFlow.sidebarInitial.supportLimitInputValue, '')
    assert.equal(floatingBarFlow.sidebarInitial.prioritySelectValue, 'balanced')
    assert.match(floatingBarFlow.sidebarInitial.summaryText, /Rattling Sceptre \(2 free Warriors\)/)
    assert.match(floatingBarFlow.sidebarInitial.summaryText, /Lv/)
    assert.match(floatingBarFlow.sidebarInitial.summaryText, /limit · 4 sockets/)
    assert.match(floatingBarFlow.sidebarInitial.summaryText, /6 enabled/)
    assert.match(floatingBarFlow.sidebarInitial.topText, /Current #1/i)
    assert.match(floatingBarFlow.sidebarInitial.topText, /Score [\d.]+/)
    assert.match(floatingBarFlow.sidebarInitial.topText, /Average DPS [\d,]+/)
    assert.match(floatingBarFlow.sidebarInitial.topText, /\/ 220 Spirit/)
    assert.match(floatingBarFlow.sidebarInitial.topText, /Jump to #1/)
    assert.equal(floatingBarFlow.visibleOnEdit, false, 'Wide viewport hides duplicate floating action bar when editing')
    assert.equal(floatingBarFlow.sidebarOnEdit.visible, true, 'Wide setup sidebar stays visible on edit')
    assert.equal(floatingBarFlow.sidebarOnEdit.overflow, 0, 'Wide setup sidebar has zero internal overflow on edit')
    assert.equal(floatingBarFlow.sidebarOnEdit.statusText, 'Inputs changed')
    assert.equal(floatingBarFlow.sidebarOnEdit.spiritInputValue, '150')
    assert.match(floatingBarFlow.sidebarOnEdit.topText, /Pending changes/)
    assert.ok(geometry.barLeft >= geometry.mainColRight + 20, `Wide setup sidebar sits beside the inputs column with >=20px gap (sidebarLeft=${geometry.barLeft}, mainColRight=${geometry.mainColRight})`)
    assert.ok(geometry.barRight <= geometry.pageRight + 1, `Wide setup sidebar stays inside centered .page group (sidebarRight=${geometry.barRight}, pageRight=${geometry.pageRight})`)
    assert.ok(geometry.barRight <= width && geometry.barRight <= geometry.clientWidth, `Wide setup sidebar fits inside viewport right edge (sidebarRight=${geometry.barRight}, clientWidth=${geometry.clientWidth}, width=${width})`)
    assert.ok(geometry.buttonsTop >= geometry.statusBottom - 1, `Wide setup sidebar stacks status above buttons (buttonsTop=${geometry.buttonsTop}, statusBottom=${geometry.statusBottom})`)
    assert.ok(Math.abs(geometry.compareTop - geometry.saveTop) <= 2 && geometry.saveLeft >= geometry.compareRight, 'Wide setup sidebar keeps Compare and Save cleanly side-by-side')
    assert.equal(floatingBarFlow.afterCompare.stillVisible, false, 'Wide viewport keeps floating action bar hidden after Compare')
    assert.equal(floatingBarFlow.afterCompare.sidebarStillVisible, true, 'Wide setup sidebar remains visible after Compare')
    assert.equal(floatingBarFlow.afterCompare.sidebarStatusText, 'Applied, not saved')
    assert.match(floatingBarFlow.afterCompare.sidebarTopText, /\/ 150 Spirit/)
    assert.match(floatingBarFlow.afterCompare.sidebarFeedbackText, /^Compared \d{2}:\d{2} · results unchanged$/)
    assert.ok(floatingBarFlow.afterCompare.barLeft >= geometry.mainColRight + 20, 'Wide setup sidebar stays clear of the inputs column after Compare')
    assert.ok(floatingBarFlow.afterCompare.barRight <= geometry.clientWidth, 'Wide setup sidebar stays within viewport after Compare')
    assert.equal(floatingBarFlow.afterCompare.barOverflow, 0, 'Wide setup sidebar has zero internal overflow after Compare')
    assert.equal(floatingBarFlow.afterCompare.pageOverflow, 0, 'Page has zero horizontal overflow after Compare')
    assert.equal(floatingBarFlow.jumpFocusedCard, true, 'Jump to #1 moves focus into ranked results')
    assert.equal(floatingBarFlow.afterSave.sidebarVisible, true, 'Wide setup sidebar stays visible after Save')
    assert.equal(floatingBarFlow.afterSave.sidebarStatusText, 'Saved')
    assert.equal(floatingBarFlow.sidebarAfterReset.visible, true, 'Wide setup sidebar stays visible after final reset')
    assert.equal(floatingBarFlow.sidebarAfterReset.statusText, 'Default setup')
    assert.equal(floatingBarFlow.sidebarAfterReset.spiritInputValue, '220')
  } else {
    assert.equal(floatingBarFlow.sidebarInitial.visible, true, 'Setup card renders in-column below 1280px')
    assert.equal(floatingBarFlow.sidebarInitial.position, 'static', 'In-column setup card is static, not sticky')
    assert.ok(floatingBarFlow.sidebarInitial.sidebarTop >= floatingBarFlow.sidebarInitial.formBottom, `In-column setup card follows the inputs (cardTop=${floatingBarFlow.sidebarInitial.sidebarTop}, formBottom=${floatingBarFlow.sidebarInitial.formBottom})`)
    assert.ok(floatingBarFlow.sidebarInitial.sidebarBottom <= floatingBarFlow.sidebarInitial.resultsTop, `In-column setup card sits before the results (cardBottom=${floatingBarFlow.sidebarInitial.sidebarBottom}, resultsTop=${floatingBarFlow.sidebarInitial.resultsTop})`)
    assert.equal(floatingBarFlow.sidebarInitial.overflow, 0, 'In-column setup card has zero internal overflow')
    assert.equal(floatingBarFlow.sidebarOnEdit.visible, true, 'In-column setup card stays visible on edit')
    assert.equal(floatingBarFlow.sidebarOnEdit.statusText, 'Inputs changed')
    assert.equal(floatingBarFlow.afterCompare.sidebarStillVisible, true, 'In-column setup card stays visible after Compare')
    assert.equal(floatingBarFlow.afterCompare.sidebarStatusText, 'Applied, not saved')
    assert.equal(floatingBarFlow.afterSave.sidebarVisible, true, 'In-column setup card stays visible after Save')
    assert.equal(floatingBarFlow.afterSave.sidebarStatusText, 'Saved')
    assert.equal(floatingBarFlow.sidebarAfterReset.statusText, 'Default setup')
    assert.equal(floatingBarFlow.visibleOnEdit, true, 'Save-only floating bar appears when draft is unsaved below 1280px')
    assert.equal(floatingBarFlow.statusText, 'Unsaved changes')
    assert.equal(floatingBarFlow.floatingSaveText, 'Save inputs')
    assert.equal(floatingBarFlow.afterCompare.stillVisible, true, 'Save-only floating bar stays visible while changes remain unsaved')
    if (width > 720) {
      const barCenter = (geometry.barLeft + geometry.barRight) / 2
      assert.ok(Math.abs(barCenter - geometry.clientWidth / 2) <= 2, `Medium floating pill stays horizontally centered (barCenter=${barCenter}, halfViewport=${geometry.clientWidth / 2})`)
      assert.ok(Math.abs((geometry.statusTop + geometry.statusBottom) / 2 - (geometry.buttonsTop + geometry.buttonsBottom) / 2) <= 6, 'Medium floating pill stays on a single horizontal row')
    } else {
      assert.ok(geometry.barLeft <= 1 && geometry.barRight >= geometry.clientWidth - 1, `Mobile floating bar spans full viewport width (left=${geometry.barLeft}, right=${geometry.barRight}, clientWidth=${geometry.clientWidth})`)
      assert.ok(Math.abs(geometry.barBottom - geometry.innerHeight) <= 1, `Mobile floating bar anchors flush to viewport bottom (bottom=${geometry.barBottom}, height=${geometry.innerHeight})`)
    }
    assert.equal(floatingBarFlow.clearsFooter, true, 'Floating action bar never covers the footer when scrolled to bottom')
    assert.equal(floatingBarFlow.clearsAssumptions, true, 'Floating action bar never covers the assumptions panel when scrolled to bottom')
    assert.equal(floatingBarFlow.clearsLastCard, true, 'Floating action bar never covers the last lineup card when scrolled to bottom')
  }
  assert.equal(floatingBarFlow.afterCompare.submittedDelta, 2, 'Both Compare clicks submit the planning form')
  assert.deepEqual(floatingBarFlow.afterCompare.compareWorking, { text: 'Comparing...', disabled: true, ariaBusy: 'true', feedbackDuring: '' }, 'Compare enters Comparing... busy state without prematurely showing feedback')
  assert.ok(floatingBarFlow.afterCompare.compareElapsedMs >= 950, `First Compare click lasts at least 1s (got ${floatingBarFlow.afterCompare.compareElapsedMs}ms)`)
  assert.match(floatingBarFlow.afterCompare.feedbackAfterUpdate, /^Compared \d{2}:\d{2} · results updated$/)
  assert.deepEqual(floatingBarFlow.afterCompare.unchangedWorking, { text: 'Comparing...', disabled: true, ariaBusy: 'true' }, 'Second Compare click on unchanged inputs also shows Comparing... working state')
  assert.ok(floatingBarFlow.afterCompare.unchangedElapsedMs >= 950, `Unchanged Compare click also lasts at least 1s (got ${floatingBarFlow.afterCompare.unchangedElapsedMs}ms)`)
  assert.match(floatingBarFlow.afterCompare.feedbackAfterUnchanged, /^Compared \d{2}:\d{2} · results unchanged$/)
  assert.equal(floatingBarFlow.afterCompare.saved, null, 'Compare does not save inputs')
  assert.equal(floatingBarFlow.afterSave.submittedDelta, 1, 'Save button submits the planning form')
  assert.equal(floatingBarFlow.afterSave.saved.spirit, 150, 'Save persists the edited Spirit value')
  assert.equal(floatingBarFlow.afterSave.hidden, true, 'Floating action bar hides once applied and saved')
  assert.equal(floatingBarFlow.hiddenAfterFinalReset, true, 'Floating action bar stays hidden after final reset')
  assert.equal(stoicDisciplineFlow.discDefaultOff, true, 'Switching Rattling -> Stoic leaves Discipline checkbox OFF by default')
  assert.match(stoicDisciplineFlow.stoicSearch, /disc=5/, 'Applying Stoic + Discipline Lv 5 updates the URL to disc=5')
  assert.match(stoicDisciplineFlow.stoicSearch, /fw=0/, 'Stoic Sceptre explicitly encodes fw=0 in v=4 URL')
  assert.match(stoicDisciplineFlow.stoicCardDetailText, /Discipline Lv 5 \(\+41 ES\)/, 'Ranked card shows Discipline Lv 5 (+41 ES)')
  assert.match(stoicDisciplineFlow.stoicTraceText, /\+ 41 ES \(Discipline Lv 5\)/, 'Calculation trace displays + 41 ES (Discipline Lv 5)')
  assert.match(stoicDisciplineFlow.stoicCopiedText, /Discipline Lv 5 \(\+41 ES, 0 Spirit\)/, 'Copied summary includes Discipline Lv 5 (+41 ES, 0 Spirit)')
  assert.equal(stoicDisciplineFlow.stoicPageOverflow, 0, 'Page has zero horizontal overflow with Stoic + Discipline Lv 5 active')
  assert.equal(stoicDisciplineFlow.rattlingRestored, true, 'Switching back to Rattling restores Rattling and clears Discipline')
  assert.equal(stoicDisciplineFlow.rattlingSidebarNote, 'Rattling Sceptre (2 free Warriors)')
  assert.equal(stickyHeaders.midStep2.step2Position, 'sticky', 'Step 2 heading uses CSS sticky positioning')
  assert.ok(stickyHeaders.midStep2.step2ZIndex < stickyHeaders.midStep2.floatingBarZIndex, 'Sticky step heading z-index stays strictly below active overlay')
  assert.ok(stickyHeaders.midStep2.step2CardTop < -50, 'Scrolled meaningfully into Step 2 card')
  assert.ok(stickyHeaders.midStep2.step2Top >= -2 && stickyHeaders.midStep2.step2Top <= 2, `Step 2 sticky header pins near top (got ${stickyHeaders.midStep2.step2Top}px)`)
  assert.ok(stickyHeaders.midStep2.step1Bottom <= 0, `Step 1 header scrolls off without stacking (got bottom ${stickyHeaders.midStep2.step1Bottom}px)`)
  assert.equal(stickyHeaders.midStep2.hitInsideStep2Heading, true, 'Step 2 sticky header is directly clickable from mid-scroll')
  assert.equal(stickyHeaders.midStep2.pageOverflow, 0, 'Zero horizontal overflow while Step 2 header is sticky')
  assert.deepEqual(stickyHeaders.collapsedFromMidScroll, { open: false, bodyVisible: false, summaryVisible: true, pageOverflow: 0 }, 'Clicking Step 2 sticky header from mid-scroll collapses Step 2 cleanly')
  assert.ok(stickyHeaders.midStep3.step3Top >= -2 && stickyHeaders.midStep3.step3Top <= 2, `Step 3 sticky header pins near top (got ${stickyHeaders.midStep3.step3Top}px)`)
  assert.ok(stickyHeaders.midStep3.step2Bottom <= 0, `Step 2 header releases cleanly before Step 3 (got bottom ${stickyHeaders.midStep3.step2Bottom}px)`)
  assert.equal(stickyHeaders.midStep3.pageOverflow, 0, 'Zero horizontal overflow while Step 3 header is sticky')
  if (width < 500) {
    assert.ok(stickyHeaders.midStep2.step2Height <= 64, `Mobile Step 2 sticky header stays slim (got ${stickyHeaders.midStep2.step2Height}px)`)
    assert.ok(stickyHeaders.midStep3.step3Height <= 64, `Mobile Step 3 sticky header stays slim (got ${stickyHeaders.midStep3.step3Height}px)`)
    assert.ok(stickyHeaders.midStep2.gapToFloatingBar >= 400, `Ample vertical gap between mobile sticky header and floating bar (got ${stickyHeaders.midStep2.gapToFloatingBar}px)`)
  } else if (width < 1280) {
    assert.ok(stickyHeaders.midStep2.gapToFloatingBar >= 400, `Ample vertical gap between desktop sticky header and floating bar (got ${stickyHeaders.midStep2.gapToFloatingBar}px)`)
  }
  assert.deepEqual(stickyHeaders.radiusTokens, {
    sm: '6px',
    lg: '10px',
    stepCardRadius: '10px',
    buttonRadius: '6px',
    floatingBarRadius: width < 500 ? '0px' : '10px',
  }, 'Corner radius tokens apply consistently across desktop and mobile')
  assert.equal(level20.warriorLevel, '11', 'Warrior sceptre level 11 with bonus 0 resolves to effective level 11')
  assert.equal(level20.warriorSceptreLevel, '11', 'Warrior pool sceptre level survives shared-level edits')
  assert.equal(warriorFollow.text, 'Lv 20 auto')
  assert.equal(warriorFollow.isAuto, true)
  assert.equal(warriorFollow.updated, 'Lv 12 auto')
  assert.equal(warriorFollow.saved.warrior_follows_common_level, true)
  assert.equal(warriorFollow.saved.groups.warrior.effective_level, 12)
  assert.deepEqual(warriorFollow.manual, { level: '12', sceptreLevel: '10', hasReset: true })
  assert.equal(level20.stormIconWidth, 64, 'The local Storm Mage icon loads')
  assert.equal(level20.bruteIconWidth, 64, 'The local Brute icon loads')
  assert.equal(level20.wolfIconWidth, 64, 'The local Wolf Pack icon loads')
  assert.equal(level20.wolfChecked, false, 'Omitted Wolf Pack stays opt-in')
  assert.match(level20.text, /7 wolves per pack · Companion/)
  assert.match(level20.text, /Basic attacks only · Shattering Roar command and stun payoff not scored/)
  for (const [id, expectedNote] of Object.entries({
    sniper: 'Gas Arrow command not scored',
    arsonist: 'Explosive Demise command not scored',
    'frost-mage': 'Ice Armour command off by default (opt-in Durability in Advanced)',
    'storm-mage': 'Death Storm command not scored',
    reaver: 'Enrage command and intrinsic Rage speed not scored',
    brute: 'Basic attacks only · Shattering Roar command and stun payoff not scored',
  })) {
    assert.ok(level20.commandNotes[id]?.texts.includes(expectedNote), `${id} shows verified unscored command note in MinionPool`)
    assert.equal(level20.commandNotes[id]?.overflow, 0, `${id} MinionPool row fits with zero horizontal overflow`)
  }
  assert.equal(level20.commandNotes.hound, undefined, 'Infernal Hound stays locked and hidden from non-Infernalist MinionPool at level 20')
  assert.match(level20.text, /Sets every minion you haven't changed in the Minion pool\. Also decides which skills are unlocked\./)
  assert.match(level20.text, /Enter the bonus from your gear\. It adds to each minion’s level without unlocking skills\./)
  assert.ok(/<h2 id="step-spirit-title"><span class="step-number">1\.<\/span> Your Spirit<\/h2>/.test(html), 'Native rendering mounts Step 1')
  assert.ok(/<h2 id="step-options-title"><span class="step-number">2\.<\/span> Your unlocked minions and options<\/h2>/.test(html), 'Native rendering mounts Step 2')
  assert.ok(/<h2 id="step-lineups-title"><span class="step-number">3\.<\/span> Your best lineups<\/h2>/.test(html), 'Native rendering mounts Step 3')
  assert.ok(/<progress[^>]*aria-label="Minion search progress"/.test(html), 'The native progress bar renders')
  const hound = html.match(/<input\b[^>]*name="hound-presence"[^>]*>/)?.[0]
  assert.equal(hound, undefined, 'Infernal Hound starts locked and hidden from the default Minion pool')
  assert.match(html, /Enter your Spirit and the minion gems you have\. Summoner of Exile ranks the strongest minion lineups for that Spirit by damage, durability, and Freeze\./)
  assert.match(html, /Example: with 220 Spirit at gem level 7, it compares Frost Mages, Arsonists, Snipers, and supports to find your highest-scoring setup\./)
  assert.match(html, /Early campaign starting assumptions\./)
  assert.match(html, /<summary id="minion-pool-title">Minion pool<\/summary>/)
  assert.match(html, /<input\b[^>]*name="sniper-presence"[^>]*aria-label="Allow Skeletal Sniper"/)
  assert.match(html, /\/icons\/skeletal-sniper.webp/)
  assert.match(html, /<button\b[^>]*type="submit"[^>]*form="minion-planning"[^>]*>Compare<\/button>/)
  assert.match(html.match(/<input\b[^>]*name="effective-level"[^>]*>/)?.[0] ?? '', /required/, 'Gem level uses native required validation')
  const slider = html.match(/<input\b[^>]*name="gem-level-slider"[^>]*>/)?.[0] ?? ''
  for (const attribute of ['type="range"', 'min="1"', 'max="20"', 'step="1"', 'aria-label="Gem level slider"']) assert.ok(slider.includes(attribute), `Native engraving slider includes ${attribute}`)
  const bonusSlider = html.match(/<input\b[^>]*name="gem-level-bonus-slider"[^>]*>/)?.[0] ?? ''
  for (const attribute of ['type="range"', 'min="0"', 'max="10"', 'step="1"', 'aria-label="+ Minion skill levels slider"']) assert.ok(bonusSlider.includes(attribute), `Native bonus slider includes ${attribute}`)
  assert.doesNotMatch(html, /name="warrior-level-slider"|name="warrior-follow-common"|per-skill-levels/)
  assert.match(html, /data-level-control="warrior"/)
  assert.match(html, /data-level-control="bind-spectre"/)
  const qualitySlider = html.match(/<input\b[^>]*name="gem-quality-slider"[^>]*>/)?.[0] ?? ''
  for (const attribute of ['type="range"', 'min="0"', 'max="23"', 'step="1"', 'aria-label="Common gem quality slider"']) assert.ok(qualitySlider.includes(attribute), `Native quality slider includes ${attribute}`)
  const ullrSlider = html.match(/<input\b[^>]*name="bones-of-ullr-slider"[^>]*>/)?.[0] ?? ''
  for (const attribute of ['type="range"', 'min="0"', 'max="30"', 'step="1"', 'aria-label="Bones of Ullr efficiency slider"']) assert.ok(ullrSlider.includes(attribute), `Native Ullr slider includes ${attribute}`)
  assert.doesNotMatch(html, /Hardcore \/ Campaign|Character observations|data\/build\.yml|data\/progression\.yml/)
  const sceptreRadioHtml = html.match(/<input\b[^>]*name="sceptre-type"[^>]*>/)?.[0] ?? ''
  assert.ok(sceptreRadioHtml.includes('type="radio"'), 'Sceptre selector renders radio inputs')
  assert.match(html, /Your sceptre/)
  assert.match(html, /Rattling Sceptre/)
  assert.match(html, /Stoic Sceptre/)
  assert.match(html, /Other \/ no sceptre/)
  assert.match(html.match(/<select\b[^>]*name="uptime-basis"[^>]*>/)?.[0] ?? '', /name="uptime-basis"/)
  for (const name of ['frost-mage-present', 'frost-mage-acting', 'warrior-present', 'hound-acting', 'enemy-level', 'enemy-armour', 'enemy-cold-resistance', 'enemy-fire-resistance', 'enemy-lightning-resistance', 'freeze-window', 'enemy-life']) assert.ok(html.includes(`name="${name}"`), `Native rendering includes ${name}`)
})

// Runs on every page load of the share flow. sessionStorage carries the phase across navigations.
async function checkShareFlow() {
  const state = JSON.parse(sessionStorage.getItem('share-check') ?? '{"phase":"start","report":{}}')
  const { report } = state
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (condition, label) => {
    for (let attempt = 0; attempt < 400; attempt++) { if (condition()) return; await wait(25) }
    throw new Error(`Timed out waiting for ${label}`)
  }
  const form = () => document.querySelector('#minion-planning')
  const field = name => form().elements.namedItem(name)
  const settled = () => until(() => document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete' && document.querySelector('#generated-minion-options .army-card'), 'search results')
  const results = () => [...document.querySelectorAll('#generated-minion-options .army-card')].map(card => `${card.dataset.candidateId}@${card.dataset.score}`)
  const setValue = (element, value, type) => { element.value = value; element.dispatchEvent(new Event(type, { bubbles: true })) }
  const go = (phase, href) => { sessionStorage.setItem('share-check', JSON.stringify({ phase, report })); location.href = href }
  const inputs = () => ({
    spirit: field('spirit').value, level: field('effective-level').value, quality: field('quality').value, sockets: field('support-sockets').value, hound: field('hound-presence').checked,
    metric: document.querySelector('#army-ranking').value, case: document.querySelector('#army-scenario').value, variants: document.querySelector('[name="support-variants"]').checked,
  })
  const steps = () => ({ step1: document.querySelector('[data-step="step1"]').open, step2: document.querySelector('[data-step="step2"]').open })
  try {
    if (state.phase === 'start') {
      await settled()
      // Typing alone applies valid inputs after a quiet pause, without Compare or saving.
      const before = results()
      const submits = { count: 0 }
      form().addEventListener('submit', () => { submits.count++ })
      const typedAt = performance.now()
      setValue(field('spirit'), '12', 'input')
      setValue(field('spirit'), '120', 'input')
      const typingSearch = location.search
      await wait(250)
      const midPauseSearch = location.search
      await until(() => location.search !== '', 'auto-compare URL')
      const appliedAfterMs = performance.now() - typedAt
      await settled()
      report.auto = { typingSearch, midPauseSearch, search: location.search, appliedAfterMs, submits: submits.count, changed: JSON.stringify(results()) !== JSON.stringify(before), saved: localStorage.getItem('path-of-summoner:inputs:v1') }
      setValue(field('spirit'), '150', 'input')
      setValue(field('effective-level'), '12', 'input')
      setValue(field('quality'), '5', 'input')
      setValue(field('support-sockets'), '3', 'change')
      const showUnavail = document.querySelector('input[name="show-unavailable-minions"]')
      if (!field('hound-presence') && showUnavail && !showUnavail.checked) showUnavail.click()
      field('hound-presence').click()
      const typedSearch = location.search
      document.querySelector('.setup-sidebar-buttons button[type="submit"]:not([name])').click()
      await wait(20)
      setValue(document.querySelector('#army-ranking'), 'singleTarget', 'change')
      setValue(document.querySelector('#army-scenario'), 'reducedUptime', 'change')
      document.querySelector('[name="support-variants"]').click()
      await settled()
      const copied = []
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { copied.push(value) } } })
      const button = document.querySelector('[name="copy-share-link"]')
      const status = document.querySelector('.share-link-status')
      button.click()
      await wait(20)
      report.start = {
        typedSearch, search: location.search, href: location.href, copied: copied[0], inputs: inputs(), results: results(), statusText: status.innerText, statusRole: status.getAttribute('role'), statusLive: status.getAttribute('aria-live'),
        buttonVisible: button.checkVisibility(), buttonText: button.innerText, pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      // The visitor already has their own saved setup and collapsed cards.
      report.savedInputs = JSON.stringify({ effective_level: 7, warrior_follows_common_level: true, spirit: 77, free_warriors_from_sceptre: 2, bones_of_ullr_efficiency_percent: 0, gem_level_bonus: 0, groups: { warrior: { effective_level: 7 } } })
      report.savedSteps = JSON.stringify({ step1: false, step2: false })
      localStorage.setItem('path-of-summoner:inputs:v1', report.savedInputs)
      localStorage.setItem('path-of-summoner:steps-open:v1', report.savedSteps)
      go('shared', copied[0])
      return
    }
    if (state.phase === 'shared') {
      await settled()
      const openSteps = steps()
      document.querySelector('[data-step="step1"] > summary').click()
      await wait(20)
      report.shared = {
        href: location.href, inputs: inputs(), results: results(), steps: openSteps, collapsedStep1: !document.querySelector('[data-step="step1"]').open,
        savedInputs: localStorage.getItem('path-of-summoner:inputs:v1'), savedSteps: localStorage.getItem('path-of-summoner:steps-open:v1'), alert: Boolean(document.querySelector('.share-link-error')),
      }
      go('legacyWarrior', '/?v=1&wfollow=0&wlvl=3&bonus=1')
      return
    }
    if (state.phase === 'legacyWarrior') {
      await settled()
      const readout = document.querySelector('[data-level-control="warrior"] .minion-level-readout')
      report.legacyWarrior = {
        alert: Boolean(document.querySelector('.share-link-error')),
        warriorText: readout?.innerText.replace(/\s+/g, ' ').trim() ?? '',
        effectiveLevel: readout?.dataset.level ?? '',
        hasReset: Boolean(field('warrior-level-reset')),
        hasResetAll: Boolean(field('reset-all-levels')),
      }
      go('sceptreWarrior', '/?v=1&wfollow=0&wsceptre=2&bonus=1')
      return
    }
    if (state.phase === 'sceptreWarrior') {
      await settled()
      const readout = document.querySelector('[data-level-control="warrior"] .minion-level-readout')
      report.sceptreWarrior = {
        alert: Boolean(document.querySelector('.share-link-error')),
        warriorText: readout?.innerText.replace(/\s+/g, ' ').trim() ?? '',
        effectiveLevel: readout?.dataset.level ?? '',
        hasReset: Boolean(field('warrior-level-reset')),
      }
      go('highGemBonus', '/?v=1&spirit=200&lvl=20&bonus=6&wfollow=0&wsceptre=20')
      return
    }
    if (state.phase === 'highGemBonus') {
      await settled()
      const warriorReadout = document.querySelector('[data-level-control="warrior"] .minion-level-readout')
      const mageReadout = document.querySelector('[data-level-control="frost-mage"] .minion-level-readout')
      const mageRow = field('frost-mage-presence')?.closest('.minion-pool-row')
      const mageBadge = mageRow?.querySelector('.minion-cost-badge')?.innerText.replace(/\s+/g, ' ').trim() ?? ''
      report.highGemBonus = {
        alert: Boolean(document.querySelector('.share-link-error')),
        warriorText: warriorReadout?.innerText.replace(/\s+/g, ' ').trim() ?? '',
        warriorEffectiveLevel: warriorReadout?.dataset.level ?? '',
        mageText: mageReadout?.innerText.replace(/\s+/g, ' ').trim() ?? '',
        mageBadge,
        hasCards: document.querySelectorAll('#generated-minion-options .army-card').length > 0,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
      go('malformed', '/?v=1&spirit=abc')
      return
    }
    if (state.phase === 'malformed') {
      await until(() => document.querySelector('#generated-minion-options .army-card'), 'fallback results')
      const alert = document.querySelector('[role="alert"].share-link-error')
      report.malformed = { alertText: alert?.innerText ?? '', alertVisible: Boolean(alert?.checkVisibility()), spirit: field('spirit').value, steps: steps(), savedInputs: localStorage.getItem('path-of-summoner:inputs:v1') }
      go('fractionalUllr', '/?v=1&ullr=25.5')
      return
    }
    await until(() => document.querySelector('#generated-minion-options .army-card'), 'fractional ullr fallback results')
    const ullrAlert = document.querySelector('[role="alert"].share-link-error')
    report.fractionalUllr = { alertText: ullrAlert?.innerText ?? '', alertVisible: Boolean(ullrAlert?.checkVisibility()), spirit: field('spirit').value }
    ;[...document.querySelectorAll('button')].find(button => button.innerText === 'Reset default assumptions').click()
    await wait(20)
    report.reset = { pathname: location.pathname, search: location.search }
  } catch (error) { report.error = String(error) }
  sessionStorage.removeItem('share-check')
  fetch('/__browser-check', { method: 'POST', body: JSON.stringify(report) })
}

if (!hasSmokeUrlFlag) test('a copied share link restores the same inputs, results and open cards in native Chrome without touching saved browser state', { timeout: 60000 }, async t => {
  if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-share-'))
  const rendered = Promise.withResolvers()
  let server, browser, exited
  t.after(async () => { browser?.kill(); await exited; await server?.close(); rmSync(directory, { recursive: true, force: true }) })
  server = await serveDist({ check: checkShareFlow, onReport: rendered.resolve })
  const { origin } = server
  browser = spawn(chrome, ['--headless', '--no-sandbox', '--disable-gpu', `--user-data-dir=${directory}`, '--window-size=1280,900', `${origin}/`], { stdio: 'ignore' })
  exited = new Promise(resolve => browser.once('exit', resolve).once('error', resolve))
  browser.once('error', rendered.reject)
  browser.once('exit', code => rendered.reject(new Error(`Chrome exited before reporting the share flow (${code})`)))
  const { auto, start, shared, legacyWarrior, sceptreWarrior, highGemBonus, malformed, fractionalUllr, reset, savedInputs, savedSteps, error } = await rendered.promise
  assert.ifError(error)
  assert.equal(auto.typingSearch, '', 'Keystrokes leave the address bar alone')
  assert.equal(auto.midPauseSearch, '', 'The address bar waits for the quiet period')
  assert.equal(auto.search, '?v=4&spirit=120', 'Auto-compare syncs the settled inputs into the address bar')
  assert.ok(auto.appliedAfterMs >= 450, `Auto-compare waits for the quiet period (${auto.appliedAfterMs}ms)`)
  assert.equal(auto.submits, 0, 'Auto-compare needs no Compare click')
  assert.equal(auto.changed, true, 'Auto-compare refreshes the ranked lineups')
  assert.equal(auto.saved, null, 'Auto-compare never saves inputs')
  const search = '?v=4&spirit=150&lvl=12&qual=5&sock=3&on=hound&metric=singleTarget&case=reducedUptime&variants=1'
  assert.equal(start.typedSearch, auto.search, 'Typing drafts leaves the address bar on the last applied inputs')
  assert.equal(start.search, search, 'Compare and view changes sync the address bar')
  assert.equal(start.copied, `${origin}/${search}`)
  assert.equal(start.copied, start.href, 'Copy share link copies the synchronized address bar')
  assert.deepEqual({ text: start.statusText, role: start.statusRole, live: start.statusLive }, { text: 'Share link copied.', role: 'status', live: 'polite' })
  assert.equal(start.buttonVisible, true)
  assert.equal(start.buttonText, 'Copy share link')
  assert.equal(start.pageOverflow, 0, 'The share button fits without horizontal overflow')
  const expected = { spirit: '150', level: '12', quality: '5', sockets: '3', hound: true, metric: 'singleTarget', case: 'reducedUptime', variants: true }
  assert.deepEqual(start.inputs, expected)
  assert.equal(shared.href, start.copied)
  assert.deepEqual(shared.inputs, expected, 'The shared link restores every input and view option')
  assert.ok(start.results.length > 0)
  assert.deepEqual(shared.results, start.results, 'The shared link reproduces the same ranked lineups')
  assert.deepEqual(shared.steps, { step1: true, step2: true }, 'A shared link opens both cards over saved collapse state')
  assert.equal(shared.collapsedStep1, true)
  assert.equal(shared.savedInputs, savedInputs, 'Opening a shared link keeps saved inputs')
  assert.equal(shared.savedSteps, savedSteps, 'Opening and collapsing during a shared view keeps the saved card state')
  assert.equal(shared.alert, false)
  assert.deepEqual(legacyWarrior, { alert: false, warriorText: 'Sceptre Lv 2', effectiveLevel: '3', hasReset: true, hasResetAll: true }, 'Old share link wfollow=0&wlvl=3&bonus=1 migrates once to Sceptre Lv 2 and STILL scores Warriors at Lv 3')
  assert.deepEqual(sceptreWarrior, { alert: false, warriorText: 'Sceptre Lv 2', effectiveLevel: '3', hasReset: true }, 'New share link wfollow=0&wsceptre=2&bonus=1 loads cleanly and scores Warriors at Lv 3')
  assert.equal(highGemBonus.alert, false)
  assert.equal(highGemBonus.warriorText, 'Sceptre Lv 20')
  assert.equal(highGemBonus.warriorEffectiveLevel, '26')
  assert.equal(highGemBonus.mageText, 'Lv 26 auto')
  assert.match(highGemBonus.mageBadge, /37 Spirit/, 'Frost Mage Lv 26 shows dropped 37 Spirit badge in Chrome')
  assert.equal(highGemBonus.hasCards, true)
  assert.equal(highGemBonus.pageOverflow, 0)
  assert.equal(malformed.alertText, 'Shared link could not be loaded. Spirit must be a whole number. Showing your saved inputs instead.')
  assert.equal(malformed.alertVisible, true)
  assert.equal(malformed.spirit, '77', 'A malformed link falls back to saved inputs')
  assert.deepEqual(malformed.steps, { step1: false, step2: false }, 'Saved card state applies when the link is not loaded')
  assert.equal(malformed.savedInputs, savedInputs)
  assert.equal(fractionalUllr.alertText, 'Shared link could not be loaded. Bones of Ullr efficiency must be a whole number. Showing your saved inputs instead.')
  assert.equal(fractionalUllr.alertVisible, true)
  assert.equal(fractionalUllr.spirit, '77', 'Fractional Bones of Ullr share link falls back to saved inputs cleanly')
  assert.deepEqual(reset, { pathname: '/', search: '' }, 'Reset returns to the clean pathname')
})

async function checkFastLineupFlow() {
  const report = {}
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (ready, label) => {
    for (let i = 0; i < 400; i++) {
      if (ready()) return
      await wait(25)
    }
    throw new Error(`Timed out waiting for ${label}`)
  }
  try {
    // Untouched fresh visit: wait for first results to finish without interacting with Step 2.
    await until(() => document.querySelector('#generated-minion-options .army-card') && document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete', 'initial results')
    await wait(50)
    const form = document.querySelector('#minion-planning')
    const step1 = form.querySelector('[data-step="step1"]')
    const step2 = form.querySelector('[data-step="step2"]')
    const h3 = document.querySelector('#step-lineups-title')
    const card1 = document.querySelector('#generated-minion-options .army-card')
    const h3Rect = h3.getBoundingClientRect()
    const card1Rect = card1.getBoundingClientRect()
    const mobileShortcut = document.querySelector('.mobile-top-shortcut')
    const sidebar = document.querySelector('.setup-sidebar')
    const drawer = document.querySelector('.results-coverage-drawer')
    const completedProgress = document.querySelector('.search-progress')
    const toolbar = document.querySelector('.lineups-toolbar')
    const advanced = document.querySelector('.generated-advanced')
    const scenario = document.querySelector('#army-scenario')
    report.fresh = {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      step1Open: step1.open,
      step2Open: step2.open,
      step2SummaryVisible: Boolean(step2.querySelector('.step-collapsed-summary')?.checkVisibility()),
      step2SummaryText: step2.querySelector('.step-collapsed-summary')?.innerText ?? '',
      storedSteps: localStorage.getItem('path-of-summoner:steps-open:v1'),
      h3ToCard1Px: Math.round(card1Rect.top - h3Rect.top),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      mobileShortcut: {
        visible: Boolean(mobileShortcut?.checkVisibility()),
        overflow: mobileShortcut ? mobileShortcut.scrollWidth - mobileShortcut.clientWidth : -1,
        composition: mobileShortcut?.querySelector('.mobile-top-shortcut-composition')?.innerText ?? '',
        fit: mobileShortcut?.querySelector('.mobile-top-shortcut-fit')?.innerText ?? '',
        jumpHref: mobileShortcut?.querySelector('.mobile-top-shortcut-jump')?.getAttribute('href') ?? '',
      },
      sidebarVisible: Boolean(sidebar?.checkVisibility()),
      drawer: {
        exists: Boolean(drawer),
        open: Boolean(drawer?.open),
        summaryText: drawer?.querySelector(':scope > summary')?.innerText ?? '',
        duplicateCoverageSummary: [...drawer.querySelectorAll('summary')].filter(s => /Inputs .* model coverage/i.test(s.textContent)).length,
        progressInsideDrawer: Boolean(completedProgress && drawer?.contains(completedProgress)),
        progressVisibleOutside: Boolean(completedProgress?.checkVisibility()),
      },
      toolbarSelectIds: [...toolbar.querySelectorAll('.army-controls select')].map(s => s.id),
      scenarioInsideAdvanced: Boolean(scenario && advanced?.contains(scenario)),
      scenarioInsideToolbar: Boolean(scenario && toolbar?.contains(scenario)),
      statusText: document.querySelector('.generated-status')?.innerText ?? '',
      presetBadgeInitiallyPresent: Boolean(document.querySelector('.results-preset-badge')),
    }

    if (mobileShortcut?.checkVisibility()) {
      mobileShortcut.querySelector('.mobile-top-shortcut-jump')?.click()
      await wait(20)
      report.fresh.mobileShortcut.focusedAfterJump = Boolean(document.getElementById('generated-minion-options')?.contains(document.activeElement) || document.activeElement === document.getElementById('generated-minion-options'))
    }

    // Invalid input inside collapsed Step 2 reopens Step 2 and focuses the field on submit.
    const levelInput = form.elements.namedItem('effective-level')
    const previousLevel = levelInput.value
    levelInput.value = ''
    levelInput.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.setup-sidebar-buttons button[type="submit"]:not([name])').click()
    await wait(20)
    report.invalidCollapsedStep2 = {
      step2Reopened: step2.open,
      levelFocused: document.activeElement === levelInput,
    }
    levelInput.value = previousLevel
    levelInput.dispatchEvent(new Event('input', { bubbles: true }))

    // Manual Step 2 reopen persists and stays open across a subsequent search.
    step2.querySelector(':scope > summary').click()
    await wait(20)
    step2.querySelector(':scope > summary').click()
    await wait(20)
    const spiritInput = form.elements.namedItem('spirit')
    spiritInput.value = '130'
    spiritInput.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.setup-sidebar-buttons button[type="submit"]:not([name])').click()
    await until(() => location.search.includes('spirit=130') && document.querySelector('#generated-minion-options .army-card'), 'subsequent search')
    report.manualReopen = {
      step2StillOpen: step2.open,
      storedSteps: localStorage.getItem('path-of-summoner:steps-open:v1'),
    }

    // Open Advanced assumptions, switch Sensitivity preset, and verify worker rerun, URL state, and summary badge.
    advanced.open = true
    await wait(20)
    const presetVisible = Boolean(scenario.checkVisibility())
    const presetOverflow = advanced.scrollWidth - advanced.clientWidth
    scenario.value = 'conservative'
    scenario.dispatchEvent(new Event('change', { bubbles: true }))
    await until(() => location.search.includes('case=conservative') && document.querySelector('.results-preset-badge'), 'preset results')
    report.preset = {
      visible: presetVisible,
      advancedOverflow: presetOverflow,
      search: location.search,
      badgeVisible: Boolean(document.querySelector('.results-preset-badge')?.checkVisibility()),
      badgeText: document.querySelector('.results-preset-badge')?.innerText ?? '',
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  } catch (error) { report.error = String(error) }
  fetch('/__browser-check', { method: 'POST', body: JSON.stringify(report) })
}

if (!hasSmokeUrlFlag) for (const [width, height] of [[1607, 900], [1280, 900], [1279, 800], [390, 844]]) {
  test(`fresh visit auto-collapses Step 2, shows #1 shortcut below 1280px, and keeps card #1 within one screen at ${width}px`, { timeout: 60000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-fast-lineup-'))
    const rendered = Promise.withResolvers()
    let server, browser, exited
    t.after(async () => { browser?.kill(); await exited; await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist({ check: checkFastLineupFlow, phone: width < 500 && { width, height }, onReport: rendered.resolve })
    const { origin } = server
    const url = `${origin}/${width < 500 ? '__phone' : ''}`
    browser = spawn(chrome, ['--headless', '--no-sandbox', '--disable-gpu', `--user-data-dir=${directory}`, `--window-size=${width},${height}`, url], { stdio: 'ignore' })
    exited = new Promise(resolve => browser.once('exit', resolve).once('error', resolve))
    browser.once('error', rendered.reject)
    browser.once('exit', code => rendered.reject(new Error(`Chrome exited before reporting fast-lineup flow (${code})`)))
    const { fresh, invalidCollapsedStep2, manualReopen, preset, error } = await rendered.promise
    assert.ifError(error)
    assert.equal(fresh.viewport.width, width, `Browser check runs at true ${width}px viewport width`)
    assert.equal(fresh.step1Open, true, 'Step 1 stays open on fresh visit')
    assert.equal(fresh.step2Open, false, 'Step 2 auto-collapses after initial results load on fresh visit')
    assert.equal(fresh.step2SummaryVisible, true, 'Collapsed Step 2 shows its one-line summary')
    assert.match(fresh.step2SummaryText, /^Gem level 7 \(\+1\) · 4 sockets · \d+ minions enabled$/)
    assert.equal(fresh.storedSteps, null, 'Auto-collapse does not write to localStorage')
    assert.ok(fresh.h3ToCard1Px > 0 && fresh.h3ToCard1Px <= fresh.viewport.height, `Card #1 starts within one viewport of Step 3 heading (${fresh.h3ToCard1Px}px vs ${fresh.viewport.height}px)`)
    assert.equal(fresh.pageOverflow, 0, 'No horizontal overflow on fresh visit')
    const expectMobileShortcut = width < 1280
    assert.equal(fresh.mobileShortcut.visible, expectMobileShortcut, `Mobile #1 shortcut visibility matches < 1280px rule at ${width}px`)
    assert.equal(fresh.sidebarVisible, true, `Setup card is visible at ${width}px, sticky beside the inputs from 1280px and in-column below`)
    if (expectMobileShortcut) {
      assert.equal(fresh.mobileShortcut.overflow, 0, 'Mobile #1 shortcut has no horizontal overflow')
      assert.ok(fresh.mobileShortcut.composition.length > 0, 'Mobile #1 shortcut shows #1 composition')
      assert.match(fresh.mobileShortcut.fit, /^Score \d+(\.\d+)?$/)
      assert.equal(fresh.mobileShortcut.jumpHref, '#generated-minion-options')
      assert.equal(fresh.mobileShortcut.focusedAfterJump, true, 'Clicking Jump to #1 moves focus to results')
    }
    assert.equal(fresh.drawer.exists, true)
    assert.equal(fresh.drawer.open, false, 'Inputs and model coverage drawer starts collapsed')
    assert.equal(fresh.drawer.summaryText, 'Inputs and model coverage')
    assert.equal(fresh.drawer.duplicateCoverageSummary, 1, 'No duplicate Inputs and model coverage heading')
    assert.equal(fresh.drawer.progressInsideDrawer, true, 'Completed idle progress sits inside the collapsed drawer')
    assert.equal(fresh.drawer.progressVisibleOutside, false, 'Completed idle progress is hidden while the drawer is collapsed')
    assert.deepEqual(fresh.toolbarSelectIds, ['army-ranking', 'army-objective'], 'Step 3 toolbar keeps only Rank for and Priority')
    assert.equal(fresh.scenarioInsideAdvanced, true, 'Sensitivity preset lives inside Advanced assumptions')
    assert.equal(fresh.scenarioInsideToolbar, false, 'Sensitivity preset is not in the Step 3 toolbar')
    assert.match(fresh.statusText, /^\d+ lineups? for 220 Spirit · best supports per composition · exact support search$/)
    assert.equal(fresh.presetBadgeInitiallyPresent, false)
    assert.equal(invalidCollapsedStep2.step2Reopened, true, 'Submitting invalid field inside auto-collapsed Step 2 reopens Step 2')
    assert.equal(invalidCollapsedStep2.levelFocused, true, 'Invalid field inside auto-collapsed Step 2 receives focus')
    assert.equal(manualReopen.step2StillOpen, true, 'Manually reopened Step 2 stays open across subsequent searches')
    assert.deepEqual(JSON.parse(manualReopen.storedSteps), { step1: true, step2: true })
    assert.equal(preset.visible, true, 'Sensitivity preset is visible inside opened Advanced assumptions')
    assert.equal(preset.advancedOverflow, 0, 'Advanced assumptions has zero horizontal overflow with Sensitivity preset')
    assert.match(preset.search, /case=conservative/, 'Switching Sensitivity preset updates URL state')
    assert.equal(preset.badgeVisible, true, 'Non-default Sensitivity preset shows a visible badge in the summary line')
    assert.equal(preset.badgeText, 'Preset: Level 7 Spectres · no Shock')
    assert.equal(preset.pageOverflow, 0, 'Zero horizontal overflow after opening Advanced assumptions and switching preset')
  })
}

// One setup card at every width (pos-qelt): a sticky sidebar from 1280px, in-column between inputs and results below.
// Set BROWSER_SCREENSHOT_DIR to save one viewport screenshot per width.
const searchSettled = `document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete' && document.querySelectorAll('#generated-minion-options .army-card').length >= 1 && !document.querySelector('.setup-sidebar-buttons button')?.disabled`

// Runs in the page. Reports layout facts for one viewport.
const measureSetupLayout = `(() => {
  const visible = element => Boolean(element?.checkVisibility())
  const rect = element => { const r = element.getBoundingClientRect(); return { top: Math.round(r.top + scrollY), bottom: Math.round(r.bottom + scrollY), left: Math.round(r.left), right: Math.round(r.right) } }
  const card = document.querySelector('.setup-sidebar')
  const form = document.querySelector('#minion-planning')
  const results = document.querySelector('.planner-results')
  const buttons = [...card.querySelectorAll('button')].filter(visible).map(button => button.innerText.trim())
  const actionButtons = [...card.querySelectorAll('.setup-sidebar-actions button')].filter(visible).map(button => button.innerText.trim())
  const style = getComputedStyle(card)
  const overflowing = [...document.querySelectorAll('.planner-step, .planner-step .step-body, .planning-fields, #generated-minion-options, #generated-minion-options .army-card, .lineups-toolbar')]
    .filter(element => visible(element) && element.scrollWidth - element.clientWidth > 0).map(element => element.className || element.id)
  return {
    cards: document.querySelectorAll('.setup-sidebar').length,
    oldCard: Boolean(document.querySelector('.planner-actions-bar')),
    cardVisible: visible(card),
    position: style.position,
    maxHeight: style.maxHeight,
    buttons,
    actionButtons,
    shortcutVisible: visible(document.querySelector('.mobile-top-shortcut')),
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    overflowing,
    card: rect(card),
    form: rect(form),
    sectionRights: Object.fromEntries(['.masthead', '.minion-options > .intro', '.assumptions-panel', '.minion-research', '.page > footer', '#minion-planning', '.planner-results']
      .map(selector => [selector, document.querySelector(selector)]).filter(([, element]) => visible(element)).map(([selector, element]) => [selector, Math.round(element.getBoundingClientRect().right)])),
    results: rect(results),
  }
})()`

if (!hasSmokeUrlFlag) test('one setup card is a sticky sidebar from 1280px and sits in-column between inputs and results below, with working controls and no horizontal scroll', { timeout: 180000 }, async t => {
  if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-setup-card-'))
  const server = await serveDist()
  const cdp = await openCdpChrome(directory)
  t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })
  const screenshotDir = process.env.BROWSER_SCREENSHOT_DIR
  if (screenshotDir) mkdirSync(screenshotDir, { recursive: true })
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1470, height: 900 }, { width: 1600, height: 900 }, { width: 1279, height: 800 }, { width: 390, height: 844, mobile: true }]) {
    const { width } = viewport
    const wide = width >= 1280
    const page = await cdp.openPage(`${server.origin}/`, { mobile: false, ...viewport })
    const run = expression => cdp.evaluate(page.sessionId, expression)
    try {
      await cdp.until(page.sessionId, searchSettled, `first results at ${width}px`)
      const layout = await run(measureSetupLayout)
      assert.equal(layout.cards, 1, `${width}px: exactly one setup card`)
      assert.equal(layout.oldCard, false, `${width}px: the old actions card is gone`)
      assert.equal(layout.cardVisible, true, `${width}px: the setup card is visible`)
      assert.deepEqual(layout.actionButtons, ['Compare', 'Save', 'Reset default assumptions'], `${width}px: the setup card holds Compare, Save and Reset`)
      if (!wide) assert.deepEqual(layout.buttons, ['Compare', 'Save', 'Reset default assumptions'], `${width}px: narrow and phone setup card keeps only Compare, Save and Reset`)
      assert.equal(layout.pageOverflow, 0, `${width}px: no horizontal page scroll`)
      assert.deepEqual(layout.overflowing, [], `${width}px: inputs grid and ranked lineups fit their columns`)
      assert.equal(layout.shortcutVisible, !wide, `${width}px: the top #1 shortcut shows only below 1280px`)
      if (wide) {
        assert.equal(layout.position, 'sticky', `${width}px: the setup card is a sticky sidebar`)
        assert.ok(layout.card.left >= layout.form.right + 20, `${width}px: the sidebar sits beside the inputs (cardLeft=${layout.card.left}, formRight=${layout.form.right})`)
        assert.ok(Math.abs(layout.card.top - layout.form.top) <= 2, `${width}px: the sidebar starts level with Step 1`)
        assert.ok(layout.card.right <= width, `${width}px: the sidebar fits inside the viewport`)
        const rights = Object.values(layout.sectionRights)
        assert.ok(rights.length >= 6 && rights.every(right => Math.abs(right - layout.form.right) <= 1), `${width}px: page sections share the main column's right edge and stay clear of the sidebar (${JSON.stringify(layout.sectionRights)})`)
        if (width === 1280) assert.ok(layout.form.right - layout.form.left >= 900, `1280px: the main column keeps about 930px (got ${layout.form.right - layout.form.left})`)
        // Sticky: deep in the results the sidebar stays pinned near the top of the viewport.
        const pinned = await run(`(async () => {
          const results = document.querySelector('.planner-results')
          scrollTo(0, results.getBoundingClientRect().top + scrollY + 400)
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const r = document.querySelector('.setup-sidebar').getBoundingClientRect()
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), innerHeight }
        })()`)
        assert.ok(pinned.top >= 0 && pinned.top <= 20 && pinned.bottom <= pinned.innerHeight, `${width}px: the sidebar stays pinned in view while scrolling the results (${JSON.stringify(pinned)})`)
      } else {
        assert.equal(layout.position, 'static', `${width}px: the in-column card is static`)
        assert.equal(layout.maxHeight, 'none', `${width}px: the in-column card has no max-height scroll`)
        assert.ok(layout.card.top >= layout.form.bottom && layout.card.bottom <= layout.results.top, `${width}px: the card sits after the inputs and before the results (${JSON.stringify(layout)})`)
      }
      if (screenshotDir) {
        await run(wide
          ? `scrollTo(0, document.querySelector('.planner-results').getBoundingClientRect().top + scrollY - 200)`
          : `document.querySelector('.setup-sidebar').scrollIntoView({ block: 'center' })`)
        await new Promise(resolve => setTimeout(resolve, 150))
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, page.sessionId)
        writeFileSync(join(screenshotDir, `${width}.png`), Buffer.from(data, 'base64'))
      }
      // Controls: an edit shows the floating Save bar only below 1280px, Enter submits through the outside Compare button,
      // Save persists and Reset restores the defaults.
      const edited = await run(`(async () => {
        const spirit = document.querySelector('#minion-planning').elements.namedItem('spirit')
        spirit.scrollIntoView({ block: 'center' })
        spirit.focus()
        spirit.value = '150'
        spirit.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        return { floating: Boolean(document.querySelector('.floating-action-bar')?.checkVisibility()), status: document.querySelector('.setup-sidebar-status').innerText, focused: document.activeElement === spirit }
      })()`)
      assert.equal(edited.focused, true)
      assert.equal(edited.floating, !wide, `${width}px: the floating Save bar shows only below 1280px`)
      assert.equal(edited.status, 'Inputs changed')
      for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }, page.sessionId)
      assert.equal(await run(`document.querySelector('.setup-sidebar-buttons button:not([name])').innerText`), 'Comparing...', `${width}px: Enter in an input submits like Compare`)
      await cdp.until(page.sessionId, `${searchSettled} && new URL(location.href).searchParams.get('spirit') === '150'`, `Enter compare at ${width}px`)
      assert.equal(await run(`document.querySelector('.setup-sidebar-status').innerText`), 'Applied, not saved')
      await run(`document.querySelector('.setup-sidebar button[name="save-inputs"]').click()`)
      await cdp.until(page.sessionId, `JSON.parse(localStorage.getItem('path-of-summoner:inputs:v1') ?? 'null')?.spirit === 150 && document.querySelector('.setup-sidebar-status').innerText === 'Saved'`, `Save at ${width}px`)
      assert.equal(await run(`Boolean(document.querySelector('.floating-action-bar'))`), false, `${width}px: Save hides the floating bar`)
      await run(`[...document.querySelectorAll('.setup-sidebar button')].find(button => button.innerText === 'Reset default assumptions').click()`)
      await cdp.until(page.sessionId, `localStorage.getItem('path-of-summoner:inputs:v1') === null && document.querySelector('.setup-sidebar-status').innerText === 'Default setup'`, `Reset at ${width}px`)
    } finally { await page.close() }
  }

  // Worst case at 1280x720: unreadable saved inputs (Clear), a failed save (input error) and a long #1 lineup.
  const page = await cdp.openPage(`${server.origin}/`, { width: 1280, height: 720, mobile: false })
  const run = expression => cdp.evaluate(page.sessionId, expression)
  try {
    await run(`localStorage.setItem('path-of-summoner:inputs:v1', '{'), location.reload()`)
    await cdp.until(page.sessionId, `document.readyState === 'complete' && Boolean(document.querySelector('.setup-sidebar button[name="clear-saved-inputs"]'))`, 'corrupt saved inputs')
    await run(`(() => {
      const spirit = document.querySelector('#minion-planning').elements.namedItem('spirit')
      spirit.value = '1500'
      spirit.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('.setup-sidebar-buttons button:not([name])').click()
    })()`)
    await cdp.until(page.sessionId, `${searchSettled} && document.querySelector('.setup-sidebar-spirit')?.innerText.includes('/ 1,500 Spirit')`, 'long #1 lineup', 60000)
    await run(`(() => {
      const setItem = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) { if (key === 'path-of-summoner:inputs:v1') throw new Error('denied'); return setItem.call(this, key, value) }
      document.querySelector('.setup-sidebar button[name="save-inputs"]').click()
    })()`)
    await cdp.until(page.sessionId, `Boolean(document.querySelector('.setup-sidebar [role="alert"]'))`, 'save error')
    const worst = await run(`(async () => {
      scrollTo(0, 600)
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const card = document.querySelector('.setup-sidebar')
      const cardRect = card.getBoundingClientRect()
      const order = [...card.querySelectorAll('[role="alert"], button[name="clear-saved-inputs"], .setup-sidebar-top')].map(element => element.className || element.getAttribute('role'))
      const controls = [...card.querySelectorAll('button, a')]
      const reachable = []
      for (const control of controls) {
        control.scrollIntoView({ block: 'nearest' })
        await new Promise(resolve => requestAnimationFrame(resolve))
        const r = control.getBoundingClientRect(), c = card.getBoundingClientRect()
        const x = r.left + Math.min(8, r.width / 2), y = r.top + r.height / 2
        reachable.push({ label: control.innerText.trim(), inside: r.top >= c.top - 1 && r.bottom <= c.bottom + 1 && r.bottom <= innerHeight, hit: control.contains(document.elementFromPoint(x, y)) })
      }
      return {
        alert: card.querySelector('[role="alert"]').innerText,
        alerts: document.querySelectorAll('[role="alert"]').length,
        order,
        compositionLines: card.querySelectorAll('.setup-sidebar-composition li').length,
        cardTop: Math.round(cardRect.top),
        cardBottom: Math.round(cardRect.bottom),
        scrolls: card.scrollHeight > card.clientHeight,
        innerHeight,
        reachable,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })()`)
    if (screenshotDir) {
      await run(`document.querySelector('.setup-sidebar').scrollTop = 0`)
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, page.sessionId)
      writeFileSync(join(screenshotDir, '1280-worst-case.png'), Buffer.from(data, 'base64'))
    }
    assert.match(worst.alert, /could not save your inputs.*Previous applied inputs remain active\./)
    assert.equal(worst.alerts, 1, 'The input error renders once')
    assert.deepEqual(worst.order, ['generated-limit setup-sidebar-error', 'journal-button setup-sidebar-clear', 'setup-sidebar-top'], 'Input error and Clear saved inputs sit above Current #1')
    assert.ok(worst.compositionLines >= 3, `The #1 lineup is long (${worst.compositionLines} lines)`)
    assert.ok(worst.cardTop >= 0 && worst.cardBottom <= worst.innerHeight, `The sticky card fits the 720px viewport (${worst.cardTop}-${worst.cardBottom})`)
    assert.ok(worst.reachable.length >= 5 && worst.reachable.every(control => control.inside && control.hit), `Every sidebar control scrolls into reach and takes clicks: ${JSON.stringify(worst.reachable)}`)
    assert.equal(worst.scrolls, true, 'The worst case overflows the 720px sticky card, so its internal scroll is exercised')
    assert.equal(worst.pageOverflow, 0)
  } finally { await page.close() }
})

if (!hasSmokeUrlFlag) test('wide sidebar quick-edit controls mirror main-form draft state, Priority select, and Minion pool jump while phone layout stays unchanged', { timeout: 180000 }, async t => {
  if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
  const directory = mkdtempSync(join(tmpdir(), 'poe2-sidebar-remote-'))
  const server = await serveDist()
  const cdp = await openCdpChrome(directory)
  t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

  // 1. Wide viewports (1280px and 1600px): full remote-control behavior, 44px targets, validation, auto-compare, Priority sync, Minions jump.
  for (const viewport of [{ width: 1280, height: 900 }, { width: 1600, height: 900 }]) {
    const page = await cdp.openPage(`${server.origin}/`, { mobile: false, ...viewport })
    const run = expression => cdp.evaluate(page.sessionId, expression)
    try {
      await cdp.until(page.sessionId, searchSettled, `initial results at ${viewport.width}px`)
      const initial = await run(`(() => {
        const sidebar = document.querySelector('.setup-sidebar')
        const form = document.querySelector('#minion-planning')
        const step2 = form.querySelector('[data-step="step2"]')
        const advanced = form.querySelector('.generated-advanced')
        const quickButtons = [
          'sidebar-spirit-decrease', 'sidebar-spirit-increase',
          'sidebar-gem-level-decrease', 'sidebar-gem-level-increase',
          'sidebar-support-limit-decrease', 'sidebar-support-limit-increase',
          'sidebar-open-minion-pool',
        ].map(name => {
          const el = sidebar.querySelector('button[name="' + name + '"]')
          const rect = el.getBoundingClientRect()
          return { name, visible: Boolean(el.checkVisibility()), width: Math.round(rect.width), height: Math.round(rect.height), ariaLabel: el.getAttribute('aria-label') ?? '' }
        })
        const levelRow = sidebar.querySelector('.sidebar-level-row')
        const levelStepperRect = levelRow.querySelector('.sidebar-stepper').getBoundingClientRect()
        const bonusRect = levelRow.querySelector('.sidebar-bonus-field').getBoundingClientRect()
        const limitInStep2 = Boolean(step2.querySelector('input[name="max-support-gems"]')) && !advanced.querySelector('input[name="max-support-gems"]')
        const freshValues = {
          mainSpirit: form.elements.namedItem('spirit').value,
          sidebarSpirit: sidebar.querySelector('input[name="sidebar-spirit"]').value,
          mainLevel: form.elements.namedItem('effective-level').value,
          sidebarLevel: sidebar.querySelector('input[name="sidebar-gem-level"]').value,
          mainBonus: form.elements.namedItem('gem-level-bonus').value,
          sidebarBonus: sidebar.querySelector('input[name="sidebar-gem-level-bonus"]').value,
          mainLimit: form.elements.namedItem('max-support-gems').value,
          mainLimitPlaceholder: form.elements.namedItem('max-support-gems').placeholder,
          sidebarLimit: sidebar.querySelector('input[name="sidebar-support-limit"]').value,
          sidebarLimitPlaceholder: sidebar.querySelector('input[name="sidebar-support-limit"]').placeholder,
        }
        return {
          quickButtons,
          sameRowLevelBonus: Math.abs(levelStepperRect.top - bonusRect.top) <= 2 && bonusRect.left >= levelStepperRect.right,
          limitInStep2,
          freshValues,
          sidebarOverflow: sidebar.scrollWidth - sidebar.clientWidth,
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          hasSemicolon: sidebar.innerText.includes(';'),
        }
      })()`)
      assert.equal(initial.limitInStep2, true, `${viewport.width}px: Support gem limit is in Step 2 and not in Advanced`)
      assert.deepEqual(initial.freshValues, {
        mainSpirit: '220',
        sidebarSpirit: '220',
        mainLevel: '7',
        sidebarLevel: '7',
        mainBonus: '1',
        sidebarBonus: '1',
        mainLimit: '',
        mainLimitPlaceholder: 'Unlimited',
        sidebarLimit: '',
        sidebarLimitPlaceholder: 'Unlimited',
      }, `${viewport.width}px: fresh load shows real active values matching sidebar while keeping optional Support gem limit blank`)
      const clearAndBlur = await run(`(() => {
        const step2 = document.querySelector('[data-step="step2"]')
        const step2WasOpen = step2.open
        step2.open = true
        const testField = name => {
          const el = document.querySelector('#minion-planning').elements.namedItem(name)
          el.focus()
          const focused = document.activeElement === el
          el.value = ''
          el.dispatchEvent(new Event('input', { bubbles: true }))
          const whileTyping = el.value
          el.blur()
          const afterBlur = el.value
          return { focused, whileTyping, afterBlur }
        }
        try {
          return {
            spirit: testField('spirit'),
            bonus: testField('gem-level-bonus'),
          }
        } finally {
          step2.open = step2WasOpen
        }
      })()`)
      assert.deepEqual(clearAndBlur, {
        spirit: { focused: true, whileTyping: '', afterBlur: '220' },
        bonus: { focused: true, whileTyping: '', afterBlur: '1' },
      }, `${viewport.width}px: clearing Step 1/2 fallback-backed fields stays blank during typing and restores defaults on blur`)
      assert.equal(initial.sameRowLevelBonus, true, `${viewport.width}px: Gem level stepper and + Minion skill levels sit on the same row`)
      assert.equal(initial.sidebarOverflow, 0, `${viewport.width}px: sidebar has zero horizontal overflow`)
      assert.equal(initial.pageOverflow, 0, `${viewport.width}px: page has zero horizontal overflow`)
      assert.equal(initial.hasSemicolon, false, `${viewport.width}px: sidebar copy has no semicolons`)
      for (const button of initial.quickButtons) {
        assert.equal(button.visible, true, `${viewport.width}px: ${button.name} is visible`)
        assert.ok(button.width >= 44 && button.height >= 44, `${viewport.width}px: ${button.name} has >= 44px target (got ${button.width}x${button.height})`)
        assert.ok(button.ariaLabel.length > 0, `${viewport.width}px: ${button.name} has an aria-label`)
      }

      // Spirit: stepper + typing both directions + auto-compare updates #1 + validation.
      await run(`document.querySelector('.setup-sidebar button[name="sidebar-spirit-increase"]').click()`)
      const afterSpiritStep = await run(`(() => ({
        sidebar: document.querySelector('input[name="sidebar-spirit"]').value,
        main: document.querySelector('#minion-planning').elements.namedItem('spirit').value,
        freeNote: document.querySelector('.setup-sidebar-summary').innerText.includes('Rattling Sceptre (2 free Warriors)'),
      }))()`)
      assert.deepEqual(afterSpiritStep, { sidebar: '221', main: '221', freeNote: true }, `${viewport.width}px: sidebar Spirit + steps by 1 and syncs main form`)
      await cdp.until(page.sessionId, `${searchSettled} && document.querySelector('.setup-sidebar-spirit')?.innerText.includes('/ 221 Spirit')`, `auto-compare after Spirit + at ${viewport.width}px`)

      await run(`(() => {
        const input = document.querySelector('input[name="sidebar-spirit"]')
        input.focus()
        input.value = '140'
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      assert.equal(await run(`document.querySelector('#minion-planning').elements.namedItem('spirit').value`), '140', `${viewport.width}px: typing Spirit in sidebar updates main form`)
      await run(`(() => {
        const main = document.querySelector('#minion-planning').elements.namedItem('spirit')
        main.value = '120'
        main.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      assert.equal(await run(`document.querySelector('input[name="sidebar-spirit"]').value`), '120', `${viewport.width}px: typing Spirit in main form updates sidebar`)

      // Keyboard Enter on sidebar Spirit input routes through #minion-planning requestSubmit() so form-level validation runs.
      await run(`(() => {
        const ullr = document.querySelector('#minion-planning').elements.namedItem('bones-of-ullr-efficiency')
        ullr.value = '25.5'
        ullr.dispatchEvent(new Event('input', { bubbles: true }))
        const input = document.querySelector('input[name="sidebar-spirit"]')
        input.focus()
      })()`)
      for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }, page.sessionId)
      const blockedByFormValidation = await run(`(() => {
        const ullr = document.querySelector('#minion-planning').elements.namedItem('bones-of-ullr-efficiency')
        const focusedBadField = document.activeElement === ullr
        const comparing = document.querySelector('.setup-sidebar-buttons button:not([name])').innerText === 'Comparing...'
        ullr.value = '0'
        ullr.dispatchEvent(new Event('input', { bubbles: true }))
        return { focusedBadField, comparing }
      })()`)
      assert.deepEqual(blockedByFormValidation, { focusedBadField: true, comparing: false }, `${viewport.width}px: sidebar Enter runs #minion-planning form validation instead of bypassing it`)

      await run(`(() => {
        const input = document.querySelector('input[name="sidebar-spirit"]')
        input.focus()
        input.value = '135'
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }, page.sessionId)
      await cdp.until(page.sessionId, `${searchSettled} && document.querySelector('.setup-sidebar-spirit')?.innerText.includes('/ 135 Spirit')`, `Enter compare in sidebar Spirit at ${viewport.width}px`)

      // Gem level + bonus: both directions + bounds validation.
      await run(`document.querySelector('.setup-sidebar button[name="sidebar-gem-level-increase"]').click()`)
      assert.equal(await run(`document.querySelector('#minion-planning').elements.namedItem('effective-level').value`), '8', `${viewport.width}px: sidebar Gem level + updates main form`)
      await run(`(() => {
        const main = document.querySelector('#minion-planning').elements.namedItem('effective-level')
        main.value = '11'
        main.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      assert.equal(await run(`document.querySelector('input[name="sidebar-gem-level"]').value`), '11', `${viewport.width}px: main form Gem level updates sidebar`)
      await run(`(() => {
        const bonus = document.querySelector('input[name="sidebar-gem-level-bonus"]')
        bonus.value = '2'
        bonus.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      assert.equal(await run(`document.querySelector('#minion-planning').elements.namedItem('gem-level-bonus').value`), '2', `${viewport.width}px: sidebar bonus updates main form`)
      await run(`(() => {
        const mainBonus = document.querySelector('#minion-planning').elements.namedItem('gem-level-bonus')
        mainBonus.value = '1'
        mainBonus.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      assert.equal(await run(`document.querySelector('input[name="sidebar-gem-level-bonus"]').value`), '1', `${viewport.width}px: main form bonus updates sidebar`)

      // Validation matches main fields identically (Spirit >= 0 int, Gem level >= 1 int with 1-20 stepper clamp, bonus >= 0 int, limit >= 0 int).
      const validationCheck = await run(`(() => {
        const checkInvalid = (selector, badValue, restoreValue) => {
          const el = document.querySelector(selector)
          el.value = badValue
          el.dispatchEvent(new Event('input', { bubbles: true }))
          const invalid = !el.validity.valid
          el.value = restoreValue
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return invalid
        }
        return {
          negSpirit: checkInvalid('input[name="sidebar-spirit"]', '-1', '135'),
          fracSpirit: checkInvalid('input[name="sidebar-spirit"]', '10.5', '135'),
          lowLevel: checkInvalid('input[name="sidebar-gem-level"]', '0', '11'),
          highLevelInvalid: checkInvalid('input[name="sidebar-gem-level"]', '21', '11'),
          highBonusValid: !checkInvalid('input[name="sidebar-gem-level-bonus"]', '12', '1'),
          negBonus: checkInvalid('input[name="sidebar-gem-level-bonus"]', '-1', '1'),
          negLimit: checkInvalid('input[name="sidebar-support-limit"]', '-1', ''),
        }
      })()`)
      assert.deepEqual(validationCheck, { negSpirit: true, fracSpirit: true, lowLevel: true, highLevelInvalid: true, highBonusValid: true, negBonus: true, negLimit: true }, `${viewport.width}px: sidebar field validation matches main-field bounds`)

      // Supports row: stepper, blank = Unlimited, socket count text, and compact warning when limit < sockets and full sets on.
      const supportsFlow = await run(`(async () => {
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const form = document.querySelector('#minion-planning')
        const step2 = form.querySelector('[data-step="step2"]')
        step2.open = true
        const sockets = form.elements.namedItem('support-sockets')
        sockets.value = '2'
        sockets.dispatchEvent(new Event('change', { bubbles: true }))
        document.querySelector('.setup-sidebar button[name="sidebar-support-limit-increase"]').click()
        await frame()
        const afterInc = {
          sidebar: document.querySelector('input[name="sidebar-support-limit"]').value,
          main: form.elements.namedItem('max-support-gems').value,
          note: document.querySelector('.setup-sidebar-note').innerText,
          warningBeforeFull: Boolean(document.querySelector('.setup-sidebar-warning')),
        }
        const full = form.elements.namedItem('require-full-supports')
        full.click()
        await frame()
        const warningText = document.querySelector('.setup-sidebar-warning')?.innerText ?? ''
        full.click()
        const limitInput = document.querySelector('input[name="sidebar-support-limit"]')
        limitInput.value = ''
        limitInput.dispatchEvent(new Event('input', { bubbles: true }))
        await frame()
        const afterClear = {
          sidebar: limitInput.value,
          main: form.elements.namedItem('max-support-gems').value,
          warningAfterClear: Boolean(document.querySelector('.setup-sidebar-warning')),
        }
        const mainLimit = form.elements.namedItem('max-support-gems')
        mainLimit.value = '5'
        mainLimit.dispatchEvent(new Event('input', { bubbles: true }))
        await frame()
        const afterMainEdit = document.querySelector('input[name="sidebar-support-limit"]').value
        return { afterInc, warningText, afterClear, afterMainEdit }
      })()`)
      assert.deepEqual(supportsFlow.afterInc, { sidebar: '1', main: '1', note: 'limit · 2 sockets', warningBeforeFull: false })
      assert.match(supportsFlow.warningText, /Full support sets need 2 support gems per minion, but your support gem limit is 1\./)
      assert.deepEqual(supportsFlow.afterClear, { sidebar: '', main: '', warningAfterClear: false })
      assert.equal(supportsFlow.afterMainEdit, '5')

      // Priority select syncs in both directions with #army-objective above the lineups.
      await run(`(() => {
        const select = document.querySelector('select[name="sidebar-priority"]')
        select.value = 'dps'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      assert.equal(await run(`document.getElementById('army-objective').value`), 'dps', `${viewport.width}px: sidebar Priority updates main Priority`)
      await run(`(() => {
        const mainSelect = document.getElementById('army-objective')
        mainSelect.value = 'defensive'
        mainSelect.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      assert.equal(await run(`document.querySelector('select[name="sidebar-priority"]').value`), 'defensive', `${viewport.width}px: main Priority updates sidebar Priority`)

      // Minions button opens both Step 2 and collapsed Minion pool and scrolls/focuses it.
      const poolJump = await run(`(async () => {
        const step2 = document.querySelector('[data-step="step2"]')
        const pool = document.querySelector('.minion-pool')
        pool.open = false
        step2.open = false
        window.scrollTo(0, 0)
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        document.querySelector('button[name="sidebar-open-minion-pool"]').click()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        return {
          step2Open: step2.open,
          poolOpen: pool.open,
          focusedPoolTitle: document.activeElement?.id === 'minion-pool-title',
        }
      })()`)
      assert.deepEqual(poolJump, { step2Open: true, poolOpen: true, focusedPoolTitle: true }, `${viewport.width}px: Minions button opens Step 2 and Minion pool and focuses it`)
    } finally { await page.close() }
  }

  // 2. Old share link and old saved inputs load cleanly into both main form and wide sidebar.
  const sharedPage = await cdp.openPage(`${server.origin}/?v=1&spirit=145&lvl=10&bonus=2&sock=3&maxsup=5&obj=dpsControl`, { width: 1280, height: 900, mobile: false })
  try {
    await cdp.until(sharedPage.sessionId, searchSettled, 'shared link results')
    const sharedValues = await cdp.evaluate(sharedPage.sessionId, `(() => ({
      sidebarSpirit: document.querySelector('input[name="sidebar-spirit"]').value,
      mainSpirit: document.querySelector('#minion-planning').elements.namedItem('spirit').value,
      sidebarLevel: document.querySelector('input[name="sidebar-gem-level"]').value,
      sidebarBonus: document.querySelector('input[name="sidebar-gem-level-bonus"]').value,
      sidebarLimit: document.querySelector('input[name="sidebar-support-limit"]').value,
      mainLimit: document.querySelector('#minion-planning').elements.namedItem('max-support-gems').value,
      sidebarNote: document.querySelector('.setup-sidebar-note').innerText,
      sidebarPriority: document.querySelector('select[name="sidebar-priority"]').value,
      mainPriority: document.getElementById('army-objective').value,
    }))()`)
    assert.deepEqual(sharedValues, {
      sidebarSpirit: '145',
      mainSpirit: '145',
      sidebarLevel: '10',
      sidebarBonus: '2',
      sidebarLimit: '5',
      mainLimit: '5',
      sidebarNote: 'limit · 3 sockets',
      sidebarPriority: 'dpsControl',
      mainPriority: 'dpsControl',
    }, 'Existing share links load cleanly into both main form and sidebar controls')
  } finally { await sharedPage.close() }

  // 3. Phone (390px) keeps the unchanged read-only setup card with quick-edit controls hidden.
  const phonePage = await cdp.openPage(`${server.origin}/`, { width: 390, height: 844, mobile: true })
  try {
    await cdp.until(phonePage.sessionId, searchSettled, 'phone results')
    const phone = await cdp.evaluate(phonePage.sessionId, `(() => {
      const sidebar = document.querySelector('.setup-sidebar')
      const quickVisible = [...sidebar.querySelectorAll('.setup-sidebar-quick')].some(el => el.checkVisibility())
      const staticVisible = [...sidebar.querySelectorAll('.setup-sidebar-static')].every(el => el.checkVisibility())
      const visibleButtons = [...sidebar.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.innerText.trim())
      const limitInStep2 = Boolean(document.querySelector('[data-step="step2"] input[name="max-support-gems"]')) && !document.querySelector('.generated-advanced input[name="max-support-gems"]')
      const form = document.querySelector('#minion-planning')
      return {
        quickVisible,
        staticVisible,
        visibleButtons,
        summaryText: sidebar.querySelector('.setup-sidebar-summary').innerText,
        limitInStep2,
        freshValues: {
          spirit: form.elements.namedItem('spirit').value,
          level: form.elements.namedItem('effective-level').value,
          bonus: form.elements.namedItem('gem-level-bonus').value,
          limit: form.elements.namedItem('max-support-gems').value,
        },
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })()`)
    assert.equal(phone.quickVisible, false, 'Phone hides wide-screen sidebar quick-edit controls')
    assert.equal(phone.staticVisible, true, 'Phone keeps static read-only summary values visible')
    assert.deepEqual(phone.visibleButtons, ['Compare', 'Save', 'Reset default assumptions'], 'Phone setup card buttons are unchanged')
    assert.match(phone.summaryText, /220 Spirit/)
    assert.match(phone.summaryText, /Level 7/)
    assert.match(phone.summaryText, /4 sockets/)
    assert.deepEqual(phone.freshValues, { spirit: '220', level: '7', bonus: '1', limit: '' }, 'Phone Step 1/2 fields show real active values matching setup card')
    assert.equal(phone.limitInStep2, true, 'Support gem limit is in Step 2 on phone too')
    assert.equal(phone.pageOverflow, 0, 'Phone has zero horizontal overflow')
  } finally { await phonePage.close() }
})

const EXPECTED_PATCH_BADGE = 'Updated for 1.0.0 game data. Spectre scaling is an estimate, Vaal Guard, Plague Harvester and Forgotten Stag Spirit use 1.0 creator observations, and other Spectre costs are pre-1.0.'
const SMOKE_VIEWPORTS = [
  { label: 'desktop', width: 1280, height: 900, mobile: false },
  { label: 'phone', width: 390, height: 844, mobile: true },
]

function normalizeSmokeUrl(rawUrl) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`Invalid smoke test URL: ${rawUrl}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Smoke test URL must use http:// or https:// (got ${parsed.protocol})`)
  }
  return parsed.toString()
}

function formatConsoleArgs(args = []) {
  return args.map(arg => {
    if (arg?.value !== undefined) return String(arg.value)
    if (arg?.description) return arg.description
    return arg?.type ?? ''
  }).filter(Boolean).join(' ')
}

export async function runDeployedSmoke(rawUrl, options = {}) {
  const targetUrl = normalizeSmokeUrl(rawUrl)
  const chromeBin = options.chromeBin ?? chrome
  if (!chromeBin) throw new Error('Chrome/Chromium unavailable; set CHROME_BIN to run deployed smoke check')
  const timeoutMs = options.timeoutMs ?? 30000
  const bypassHeaders = resolveSmokeBypassHeaders(options.env ?? process.env)
  const directory = mkdtempSync(join(tmpdir(), 'poe2-smoke-'))
  let browser, exited, ws
  const cleanup = async () => {
    try { ws?.close() } catch {}
    try { browser?.kill() } catch {}
    if (exited) {
      let killTimer
      const settled = await Promise.race([
        exited.then(() => true, () => true),
        new Promise(resolve => { killTimer = setTimeout(() => resolve(false), 3000) }),
      ])
      clearTimeout(killTimer)
      if (!settled) {
        try { browser.kill('SIGKILL') } catch {}
        await exited.catch(() => {})
      }
    }
    try { rmSync(directory, { recursive: true, force: true, maxRetries: 3 }) } catch {}
  }
  try {
    browser = spawn(chromeBin, [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${directory}`,
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    exited = new Promise(resolve => browser.once('exit', resolve).once('error', resolve))

    const wsUrl = await new Promise((resolve, reject) => {
      let stderr = ''
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for Chrome DevTools websocket. stderr:\n${stderr}`)), 15000)
      const onData = chunk => {
        stderr += chunk.toString()
        const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)
        if (match) finish(resolve, match[1])
      }
      const finish = (fn, value) => {
        clearTimeout(timer)
        browser.stderr.off('data', onData)
        browser.stderr.resume()
        fn(value)
      }
      browser.stderr.on('data', onData)
      browser.once('error', err => finish(reject, err))
      browser.once('exit', code => finish(reject, new Error(`Chrome exited before DevTools opened (${code}). stderr:\n${stderr}`)))
    })

    ws = new WebSocket(wsUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', () => reject(new Error('Failed to connect to Chrome DevTools websocket')), { once: true })
    })

    let nextId = 1
    const pending = new Map()
    const sessionEvents = new Map()
    ws.addEventListener('message', event => {
      const message = JSON.parse(String(event.data))
      if (message.id && pending.has(message.id)) {
        const { resolve, reject, timer } = pending.get(message.id)
        pending.delete(message.id)
        clearTimeout(timer)
        if (message.error) reject(new Error(`CDP ${message.error.message}`))
        else resolve(message.result)
        return
      }
      if (message.sessionId && sessionEvents.has(message.sessionId)) {
        sessionEvents.get(message.sessionId)(message.method, message.params)
      }
    })
    ws.addEventListener('close', () => {
      for (const { reject, timer } of pending.values()) {
        clearTimeout(timer)
        reject(new Error('Chrome DevTools websocket closed unexpectedly'))
      }
      pending.clear()
    })

    const send = (method, params = {}, sessionId = undefined) => {
      if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`CDP WebSocket is not open (state=${ws.readyState}) for ${method}`))
      return new Promise((resolve, reject) => {
        const id = nextId++
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`Timed out waiting for CDP ${method}`))
        }, timeoutMs)
        pending.set(id, { resolve, reject, timer })
        try {
          ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }))
        } catch (error) {
          clearTimeout(timer)
          pending.delete(id)
          reject(error)
        }
      })
    }

    const evalValue = async (sessionId, expression) => {
      const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
      if (response.exceptionDetails) {
        const detail = response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? 'Evaluation failed'
        throw new Error(detail)
      }
      return response.result?.value
    }

    const waitUntil = async (sessionId, expression, label, telemetry) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (telemetry?.failedDocuments.length > 0) {
          throw new Error(`Document load failed while waiting for ${label}: ${telemetry.failedDocuments.join(', ')}`)
        }
        if (await evalValue(sessionId, expression)) return
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      throw new Error(`Timed out waiting for ${label}`)
    }

    const openIsolatedPage = async (url, viewport) => {
      const { browserContextId } = await send('Target.createBrowserContext')
      let targetId, sessionId
      const telemetry = {
        consoleErrors: [],
        exceptions: [],
        logErrors: [],
        forbiddenRequests: [],
        failedDocuments: [],
      }
      const close = async () => {
        if (sessionId) sessionEvents.delete(sessionId)
        if (targetId) await send('Target.closeTarget', { targetId }).catch(() => {})
        await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
      }
      try {
        ;({ targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId }))
        ;({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }))
        sessionEvents.set(sessionId, (method, params) => {
          if (method === 'Runtime.consoleAPICalled' && params?.type === 'error') {
            telemetry.consoleErrors.push(formatConsoleArgs(params.args))
          } else if (method === 'Runtime.exceptionThrown') {
            telemetry.exceptions.push(params?.exceptionDetails?.exception?.description ?? params?.exceptionDetails?.text ?? 'Uncaught exception')
          } else if (method === 'Log.entryAdded' && params?.entry?.level === 'error') {
            const entry = params.entry
            telemetry.logErrors.push(`${entry.source ?? 'log'}: ${entry.text ?? ''}${entry.url ? ` (${entry.url})` : ''}`)
          } else if (method === 'Network.requestWillBeSent') {
            const reqUrl = params?.request?.url ?? ''
            if (/\/api\/build(?:[/?#]|$)/i.test(reqUrl)) telemetry.forbiddenRequests.push(reqUrl)
          } else if (method === 'Network.responseReceived' && params?.type === 'Document') {
            if ((params?.response?.status ?? 0) >= 400) {
              telemetry.failedDocuments.push(`${params.response.status} ${params.response.url}`)
            }
          }
        })
        await send('Page.enable', {}, sessionId)
        await send('Runtime.enable', {}, sessionId)
        await send('Log.enable', {}, sessionId)
        await send('Network.enable', {}, sessionId)
        if (bypassHeaders) {
          try {
            await send('Network.setExtraHTTPHeaders', { headers: bypassHeaders }, sessionId)
          } catch {
            throw new Error('Failed to configure deployment protection bypass headers in Chrome')
          }
        }
        await send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: viewport.mobile,
        }, sessionId)
        const nav = await send('Page.navigate', { url }, sessionId)
        if (nav?.errorText) throw new Error(`Navigation to ${url} failed: ${nav.errorText}`)
        await waitUntil(sessionId, `document.readyState === 'complete' && Boolean(document.querySelector('#minion-planning'))`, `${viewport.label} page load (${url})`, telemetry)
        return { sessionId, telemetry, close }
      } catch (error) {
        await close()
        throw error
      }
    }

    const assertCleanTelemetry = (telemetry, phase) => {
      assert.deepEqual(telemetry.failedDocuments, [], `${phase}: document load returned HTTP error`)
      assert.deepEqual(telemetry.forbiddenRequests, [], `${phase}: unexpected /api/build network request`)
      assert.deepEqual(telemetry.consoleErrors, [], `${phase}: unexpected console.error output`)
      assert.deepEqual(telemetry.exceptions, [], `${phase}: unexpected uncaught page exception`)
      assert.deepEqual(telemetry.logErrors, [], `${phase}: unexpected browser log error`)
    }

    const viewportReports = []
    for (const viewport of SMOKE_VIEWPORTS) {
      const initialPage = await openIsolatedPage(targetUrl, viewport)
      let shareUrl
      let initialSummary
      try {
        await waitUntil(
          initialPage.sessionId,
          `document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete' && document.querySelectorAll('#generated-minion-options .army-card').length >= 1`,
          `${viewport.label} default Compare results`,
          initialPage.telemetry,
        )
        initialSummary = await evalValue(initialPage.sessionId, `(() => {
          const badge = document.querySelector('.patch-badge')
          const cards = [...document.querySelectorAll('#generated-minion-options .army-card')]
          const topRank = cards[0]?.querySelector('.army-rank')?.innerText?.trim() ?? ''
          return {
            innerWidth: window.innerWidth,
            patchBadgeVisible: Boolean(badge?.checkVisibility()),
            patchBadgeText: badge?.innerText?.trim() ?? '',
            cardCount: cards.length,
            topRank,
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(initialSummary.innerWidth, viewport.width, `${viewport.label}: expected innerWidth ${viewport.width} (got ${initialSummary.innerWidth})`)
        assert.equal(initialSummary.patchBadgeVisible, true, `${viewport.label}: hero patch badge must be visible`)
        assert.equal(initialSummary.patchBadgeText, EXPECTED_PATCH_BADGE, `${viewport.label}: hero patch badge text mismatch`)
        assert.ok(initialSummary.cardCount >= 1, `${viewport.label}: default Compare must render at least one lineup card`)
        assert.match(initialSummary.topRank, /#0?1/, `${viewport.label}: first lineup card must be ranked #1`)
        assert.equal(initialSummary.overflow, 0, `${viewport.label}: default view must have zero horizontal overflow`)

        const spiritSet = await evalValue(initialPage.sessionId, `(() => {
          const form = document.querySelector('#minion-planning')
          const input = form?.elements?.namedItem('spirit')
          const compareBtn = document.querySelector('button[type="submit"][form="minion-planning"]:not([name])')
          if (!input || !input.checkVisibility() || !compareBtn) return null
          input.value = '150'
          input.dispatchEvent(new Event('input', { bubbles: true }))
          compareBtn.click()
          return true
        })()`)
        assert.equal(spiritSet, true, `${viewport.label}: Total Spirit input and Compare button must be interactive`)

        await waitUntil(
          initialPage.sessionId,
          `(() => {
            const compareBtn = document.querySelector('button[type="submit"][form="minion-planning"]:not([name])')
            const searchDone = document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete'
            const spiritTotal = document.querySelector('#generated-minion-options .army-card .spirit-budget-bar')?.getAttribute('data-spirit-total')
            return new URL(location.href).searchParams.get('spirit') === '150' && Boolean(compareBtn && !compareBtn.disabled) && searchDone && spiritTotal === '150'
          })()`,
          `${viewport.label} Compare after setting Spirit=150`,
          initialPage.telemetry,
        )
        const afterEdit = await evalValue(initialPage.sessionId, `({
          href: location.href,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        })`)
        shareUrl = afterEdit.href
        assert.equal(new URL(shareUrl).searchParams.get('spirit'), '150', `${viewport.label}: Compare must encode spirit=150 into the page URL`)
        assert.equal(afterEdit.overflow, 0, `${viewport.label}: post-Compare view must have zero horizontal overflow`)
        assertCleanTelemetry(initialPage.telemetry, `${viewport.label} initial + Compare`)
      } finally {
        await initialPage.close()
      }

      const sharedPage = await openIsolatedPage(shareUrl, viewport)
      let restoredSummary
      try {
        const storedBefore = await evalValue(sharedPage.sessionId, `localStorage.getItem('path-of-summoner:inputs:v1')`)
        assert.equal(storedBefore, null, `${viewport.label}: fresh share-link context must start with empty localStorage`)
        await waitUntil(
          sharedPage.sessionId,
          `document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete' && document.querySelectorAll('#generated-minion-options .army-card').length >= 1`,
          `${viewport.label} restored share-link results`,
          sharedPage.telemetry,
        )
        restoredSummary = await evalValue(sharedPage.sessionId, `(() => {
          const form = document.querySelector('#minion-planning')
          const cards = [...document.querySelectorAll('#generated-minion-options .army-card')]
          return {
            innerWidth: window.innerWidth,
            spirit: form?.elements?.namedItem('spirit')?.value ?? '',
            shareError: Boolean(document.querySelector('.share-link-error')),
            cardCount: cards.length,
            topRank: cards[0]?.querySelector('.army-rank')?.innerText?.trim() ?? '',
            topSpiritTotal: cards[0]?.querySelector('.spirit-budget-bar')?.getAttribute('data-spirit-total') ?? '',
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(restoredSummary.innerWidth, viewport.width, `${viewport.label} (share): expected innerWidth ${viewport.width} (got ${restoredSummary.innerWidth})`)
        assert.equal(restoredSummary.spirit, '150', `${viewport.label} (share): restored Spirit input must be 150`)
        assert.equal(restoredSummary.shareError, false, `${viewport.label} (share): share link must load without error alert`)
        assert.ok(restoredSummary.cardCount >= 1, `${viewport.label} (share): restored view must render at least one lineup card`)
        assert.match(restoredSummary.topRank, /#0?1/, `${viewport.label} (share): restored first card must be ranked #1`)
        assert.equal(restoredSummary.topSpiritTotal, '150', `${viewport.label} (share): restored #1 card must use 150 Spirit budget`)
        assert.equal(restoredSummary.overflow, 0, `${viewport.label} (share): restored view must have zero horizontal overflow`)
        assertCleanTelemetry(sharedPage.telemetry, `${viewport.label} share round-trip`)
      } finally {
        await sharedPage.close()
      }

      viewportReports.push({
        label: viewport.label,
        width: viewport.width,
        height: viewport.height,
        cardCount: initialSummary.cardCount,
        shareUrl,
        restoredSpirit: restoredSummary.spirit,
        restoredCardCount: restoredSummary.cardCount,
      })
    }

    return { url: targetUrl, viewports: viewportReports }
  } finally {
    await cleanup()
  }
}

if (!hasSmokeUrlFlag) {
  test('parseSmokeUrlArg parses --url and --url= arguments and rejects missing values', () => {
    assert.equal(parseSmokeUrlArg([]), null)
    assert.equal(parseSmokeUrlArg(['--url', 'https://example.com']), 'https://example.com')
    assert.equal(parseSmokeUrlArg(['--url=http://127.0.0.1:4173/']), 'http://127.0.0.1:4173/')
    assert.throws(() => parseSmokeUrlArg(['--url']), /Missing URL after --url/)
    assert.throws(() => parseSmokeUrlArg(['--url=']), /Missing URL after --url=/)
  })

  test('resolveSmokeBypassHeaders reads Vercel protection bypass env vars with fallback and precedence', () => {
    assert.equal(resolveSmokeBypassHeaders({}), null)
    assert.equal(resolveSmokeBypassHeaders({ VERCEL_PROTECTION_BYPASS: '', VERCEL_AUTOMATION_BYPASS_SECRET: '   ' }), null)
    assert.deepEqual(
      resolveSmokeBypassHeaders({ VERCEL_PROTECTION_BYPASS: '  token-primary  ' }),
      { 'x-vercel-protection-bypass': 'token-primary', 'x-vercel-set-bypass-cookie': 'true' },
    )
    assert.deepEqual(
      resolveSmokeBypassHeaders({ VERCEL_AUTOMATION_BYPASS_SECRET: 'token-fallback' }),
      { 'x-vercel-protection-bypass': 'token-fallback', 'x-vercel-set-bypass-cookie': 'true' },
    )
    assert.deepEqual(
      resolveSmokeBypassHeaders({ VERCEL_PROTECTION_BYPASS: '   ', VERCEL_AUTOMATION_BYPASS_SECRET: 'token-fallback' }),
      { 'x-vercel-protection-bypass': 'token-fallback', 'x-vercel-set-bypass-cookie': 'true' },
    )
    assert.deepEqual(
      resolveSmokeBypassHeaders({ VERCEL_PROTECTION_BYPASS: 'token-primary', VERCEL_AUTOMATION_BYPASS_SECRET: 'token-fallback' }),
      { 'x-vercel-protection-bypass': 'token-primary', 'x-vercel-set-bypass-cookie': 'true' },
    )
  })

  test('runDeployedSmoke verifies desktop and phone checks against the built dist server', { timeout: 60000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    let server
    t.after(async () => { await server?.close() })
    server = await serveDist()
    const origin = `${server.origin}/`
    const report = await runDeployedSmoke(origin, { env: {} })
    assert.equal(report.url, origin)
    assert.deepEqual(report.viewports.map(v => v.width), [1280, 390])
    for (const vp of report.viewports) {
      assert.ok(vp.cardCount >= 1)
      assert.equal(vp.restoredSpirit, '150')
      assert.ok(vp.restoredCardCount >= 1)
      assert.equal(new URL(vp.shareUrl).searchParams.get('spirit'), '150')
    }
  })

  test('runDeployedSmoke sends Vercel bypass headers on all pages and fails cleanly without leaking tokens', { timeout: 90000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const expectedToken = 'test-bypass-secret-9f2a7c4e'
    const wrongToken = 'wrong-bypass-secret-0b1c2d3e'
    const seenRequests = []
    let server
    t.after(async () => { await server?.close() })
    server = await serveDist({
      requireBypassToken: expectedToken,
      onRequest: request => {
        seenRequests.push({
          url: request.url,
          bypass: request.headers['x-vercel-protection-bypass'],
          setCookie: request.headers['x-vercel-set-bypass-cookie'],
        })
      },
    })
    const origin = `${server.origin}/`

    const report = await runDeployedSmoke(origin, { env: { VERCEL_PROTECTION_BYPASS: expectedToken } })
    assert.equal(report.url, origin)
    assert.deepEqual(report.viewports.map(v => v.width), [1280, 390])
    for (const vp of report.viewports) {
      assert.ok(vp.cardCount >= 1)
      assert.equal(vp.restoredSpirit, '150')
      assert.ok(vp.restoredCardCount >= 1)
      assert.equal(new URL(vp.shareUrl).searchParams.get('spirit'), '150')
    }
    assert.ok(seenRequests.length >= 4, 'Expected requests across initial loads and share-link round-trips')
    assert.ok(seenRequests.some(req => req.url.includes('spirit=150')), 'Share-link context navigated with encoded spirit=150')
    for (const req of seenRequests) {
      assert.equal(req.bypass, expectedToken, `Every request (${req.url}) must send x-vercel-protection-bypass`)
      assert.equal(req.setCookie, 'true', `Every request (${req.url}) must send x-vercel-set-bypass-cookie: true`)
    }

    await assert.rejects(
      () => runDeployedSmoke(origin, { env: {}, timeoutMs: 10000 }),
      error => {
        assert.match(error.message, /401/)
        assert.ok(!error.message.includes(expectedToken), 'Missing-token error must not leak expected token')
        return true
      },
    )

    await assert.rejects(
      () => runDeployedSmoke(origin, { env: { VERCEL_AUTOMATION_BYPASS_SECRET: wrongToken }, timeoutMs: 10000 }),
      error => {
        assert.match(error.message, /401/)
        assert.ok(!error.message.includes(expectedToken), 'Wrong-token error must not leak expected token')
        assert.ok(!error.message.includes(wrongToken), 'Wrong-token error must not leak supplied token')
        return true
      },
    )
  })

  test('FAQ renders collapsed, anchors open matching items, and masthead and footer links work on desktop and phone', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-faq-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const repoUrl = 'https://github.com/luccahuguet/summoner-of-exile'
    const issuesChooseUrl = `${repoUrl}/issues/new/choose`
    const referencesUrl = `${repoUrl}/blob/main/REFERENCES.md`

    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844, mobile: true }]) {
      const page = await cdp.openPage(`${server.origin}/`, { mobile: false, ...viewport })
      const run = expression => cdp.evaluate(page.sessionId, expression)
      try {
        await cdp.until(page.sessionId, searchSettled, `FAQ page settled at ${viewport.width}px`)
        const state = await run(`(() => {
          const mastheadLink = document.querySelector('.masthead .masthead-source-link')
          const footerLinks = [...document.querySelectorAll('footer a')].map(a => ({
            text: a.innerText.trim(),
            href: a.href,
            target: a.target,
            rel: a.rel,
            visible: Boolean(a.checkVisibility()),
          }))
          const faq = document.querySelector('section.faq-section#faq')
          const results = document.querySelector('.planner-results')
          const items = [...document.querySelectorAll('.faq-item')].map(el => ({
            id: el.id,
            open: el.open,
            question: el.querySelector('summary')?.innerText.trim() ?? '',
          }))
          const externalFaqLinks = [...document.querySelectorAll('.faq-section a[href^="https://"]')].map(a => ({
            text: a.innerText.trim(),
            href: a.href,
            target: a.target,
            rel: a.rel,
          }))
          const faqRect = faq?.getBoundingClientRect()
          const resultsRect = results?.getBoundingClientRect()
          const mastheadRect = document.querySelector('.masthead')?.getBoundingClientRect()
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            masthead: mastheadLink ? {
              text: mastheadLink.innerText.trim(),
              href: mastheadLink.href,
              target: mastheadLink.target,
              rel: mastheadLink.rel,
              ariaLabel: mastheadLink.getAttribute('aria-label'),
              visible: Boolean(mastheadLink.checkVisibility()),
              hasSvg: Boolean(mastheadLink.querySelector('svg')),
            } : null,
            footerLinks,
            faqVisible: Boolean(faq?.checkVisibility()),
            faqBelowResults: Boolean(faqRect && resultsRect && faqRect.top >= resultsRect.bottom - 1),
            faqRightAligned: Boolean(faqRect && mastheadRect && Math.abs(faqRect.right - mastheadRect.right) <= 1),
            items,
            externalFaqLinks,
          }
        })()`)

        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow with FAQ and links`)
        assert.ok(state.masthead?.visible, `${viewport.width}px: masthead Source link visible`)
        assert.equal(state.masthead.text, 'Source')
        assert.equal(state.masthead.href, repoUrl)
        assert.equal(state.masthead.target, '_blank')
        assert.equal(state.masthead.rel, 'noopener noreferrer')
        assert.ok(state.masthead.ariaLabel && state.masthead.ariaLabel.includes('GitHub'), `${viewport.width}px: masthead Source link has descriptive aria-label`)
        assert.equal(state.masthead.hasSvg, true, `${viewport.width}px: masthead Source link includes GitHub icon`)

        const ghFooter = state.footerLinks.find(link => link.text === 'GitHub')
        const reportFooter = state.footerLinks.find(link => link.text === 'Report a problem')
        assert.ok(ghFooter?.visible, `${viewport.width}px: footer GitHub link visible`)
        assert.equal(ghFooter.href, repoUrl)
        assert.equal(ghFooter.target, '_blank')
        assert.equal(ghFooter.rel, 'noopener noreferrer')
        assert.ok(reportFooter?.visible, `${viewport.width}px: footer Report a problem link visible`)
        assert.equal(reportFooter.href, issuesChooseUrl)
        assert.equal(reportFooter.target, '_blank')
        assert.equal(reportFooter.rel, 'noopener noreferrer')

        assert.equal(state.faqVisible, true, `${viewport.width}px: FAQ section renders`)
        assert.equal(state.faqBelowResults, true, `${viewport.width}px: FAQ sits below ranked lineups`)
        assert.equal(state.faqRightAligned, true, `${viewport.width}px: FAQ aligns with masthead main column right edge`)
        assert.equal(state.items.length, 13, `${viewport.width}px: all 13 FAQ items render`)
        assert.ok(state.items.some(item => item.id === 'faq-armour-break'), `${viewport.width}px: Armour Break FAQ item renders`)
        assert.ok(state.items.every(item => item.open === false), `${viewport.width}px: all FAQ items start collapsed`)
        assert.ok(state.items.every(item => item.id.startsWith('faq-')), `${viewport.width}px: every FAQ item has a faq-* anchor id`)
        assert.ok(state.externalFaqLinks.some(link => link.href === referencesUrl), `${viewport.width}px: FAQ links to REFERENCES.md on GitHub`)
        assert.ok(state.externalFaqLinks.some(link => link.href === issuesChooseUrl), `${viewport.width}px: FAQ links to GitHub issue chooser`)
        assert.ok(state.externalFaqLinks.every(link => link.target === '_blank' && link.rel === 'noopener noreferrer'), `${viewport.width}px: external FAQ links open in new tab with rel=noopener noreferrer`)

        // Changing location.hash opens the matching FAQ item dynamically.
        const hashOpen = await run(`(async () => {
          location.hash = '#faq-report'
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const el = document.querySelector('#faq-report')
          return {
            open: Boolean(el?.open),
            answerVisible: Boolean(el?.querySelector('.faq-answer')?.checkVisibility()),
            answerText: el?.querySelector('.faq-answer')?.innerText.trim() ?? '',
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(hashOpen.open, true, `${viewport.width}px: hashchange opens #faq-report`)
        assert.equal(hashOpen.answerVisible, true, `${viewport.width}px: opened FAQ answer is visible`)
        assert.match(hashOpen.answerText, /Report a problem/i, `${viewport.width}px: #faq-report mentions Report a problem link`)
        assert.match(hashOpen.answerText, /free GitHub account/i, `${viewport.width}px: #faq-report mentions free GitHub account requirement`)
        assert.match(hashOpen.answerText, /YouTube/i, `${viewport.width}px: #faq-report mentions YouTube comments no-account route`)
        assert.match(hashOpen.answerText, /share link/i, `${viewport.width}px: #faq-report mentions copied share link for no-account route`)
        assert.equal(hashOpen.pageOverflow, 0, `${viewport.width}px: zero overflow when FAQ item is open`)
      } finally {
        await page.close()
      }
    }

    // Loading the page directly with an anchor hash (#faq-data) opens that exact FAQ item.
    const anchoredPage = await cdp.openPage(`${server.origin}/#faq-data`, { width: 1280, height: 800, mobile: false })
    try {
      await cdp.until(anchoredPage.sessionId, `document.querySelector('#faq-data')?.open === true`, 'initial #faq-data anchor opens item')
      const openedIds = await cdp.evaluate(anchoredPage.sessionId, `[...document.querySelectorAll('.faq-item[open]')].map(el => el.id)`)
      assert.deepEqual(openedIds, ['faq-data'], 'Initial URL hash opens only #faq-data')
    } finally {
      await anchoredPage.close()
    }
  })

  test('Every lineup card shows a visible prefilled Report a problem link across 390px, 1279px, 1280px, and 1607px without opening theorycrafter details', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-card-report-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const defaultIssuesUrl = 'https://github.com/luccahuguet/summoner-of-exile/issues/new'
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]

    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `card report links settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const cards = [...document.querySelectorAll('.generated-card')]
          const openTheorycrafterCount = document.querySelectorAll('.theorycrafter-details[open]').length
          const firstLink = cards[0]?.querySelector('.card-issue-link')
          if (firstLink) {
            firstLink.scrollIntoView({ block: 'center', inline: 'nearest' })
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          }
          const firstRect = firstLink?.getBoundingClientRect()
          const firstHit = firstRect && firstRect.width > 0 && firstRect.height > 0
            ? document.elementFromPoint(firstRect.left + firstRect.width / 2, firstRect.top + firstRect.height / 2)
            : null
          const faqReport = document.querySelector('#faq-report')
          if (faqReport) faqReport.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const faqReportText = faqReport?.querySelector('.faq-answer')?.innerText.trim() ?? ''
          if (faqReport) faqReport.open = false
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            openTheorycrafterCount,
            faqReportText,
            firstReachable: Boolean(firstLink && firstHit && (firstHit === firstLink || firstLink.contains(firstHit))),
            cards: cards.map(card => {
              const link = card.querySelector('.card-issue-link')
              const row = card.querySelector('.card-issue-row')
              return {
                cardOverflow: card.scrollWidth - card.clientWidth,
                linkVisible: Boolean(link?.checkVisibility()),
                linkText: link?.innerText.trim() ?? '',
                rowText: row?.innerText.trim() ?? '',
                href: link?.href ?? '',
                target: link?.target ?? '',
                rel: link?.rel ?? '',
                ariaLabel: link?.getAttribute('aria-label') ?? '',
              }
            }),
          }
        })()`)

        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow`)
        assert.equal(state.openTheorycrafterCount, 0, `${viewport.width}px: Details for theorycrafters remains closed`)
        assert.ok(state.cards.length > 0, `${viewport.width}px: ranked lineup cards rendered`)
        assert.equal(state.firstReachable, true, `${viewport.width}px: first card Report a problem link is unobstructed and clickable`)
        assert.match(state.faqReportText, /free GitHub account/i, `${viewport.width}px: #faq-report mentions free GitHub account`)
        assert.match(state.faqReportText, /YouTube/i, `${viewport.width}px: #faq-report mentions YouTube comments no-account route`)

        state.cards.forEach((card, index) => {
          const rank = index + 1
          assert.ok(card.cardOverflow <= 1, `${viewport.width}px card #${rank}: zero horizontal card overflow (got ${card.cardOverflow})`)
          assert.equal(card.linkVisible, true, `${viewport.width}px card #${rank}: Report a problem link is visible without opening details`)
          assert.equal(card.linkText, 'Report a problem', `${viewport.width}px card #${rank}: concise link label`)
          assert.match(card.rowText, /GitHub/i, `${viewport.width}px card #${rank}: row notes GitHub`)
          assert.match(card.rowText, /free account/i, `${viewport.width}px card #${rank}: row notes free account requirement`)
          assert.equal(card.target, '_blank', `${viewport.width}px card #${rank}: opens in new tab`)
          assert.equal(card.rel, 'noopener noreferrer', `${viewport.width}px card #${rank}: safe rel attribute`)
          assert.ok(card.href.length > 0 && card.href.length <= 8000, `${viewport.width}px card #${rank}: prefilled href fits <= 8000 (${card.href.length})`)
          const parsed = new URL(card.href)
          assert.equal(parsed.origin + parsed.pathname, defaultIssuesUrl, `${viewport.width}px card #${rank}: defaults to REPO_URL/issues/new`)
          assert.equal(parsed.searchParams.get('template'), 'wrong-number.yml', `${viewport.width}px card #${rank}: uses wrong-number.yml template`)
          assert.match(parsed.searchParams.get('lineup') ?? '', new RegExp(`^#${rank} \\(`), `${viewport.width}px card #${rank}: prefills lineup rank and code`)
          assert.ok((parsed.searchParams.get('share-link') ?? '').startsWith(server.origin), `${viewport.width}px card #${rank}: prefills active share-link`)
          assert.ok((parsed.searchParams.get('game-patch') ?? '').length > 0, `${viewport.width}px card #${rank}: prefills game-patch`)
          assert.ok((parsed.searchParams.get('browser') ?? '').includes(`${viewport.width}x${viewport.height}`), `${viewport.width}px card #${rank}: prefills browser and viewport`)
          assert.match(parsed.searchParams.get('calculation-trace') ?? '', new RegExp(`^Lineup #${rank} \\(`), `${viewport.width}px card #${rank}: prefills compact calculation trace`)
        })
      } finally {
        await page.close()
      }
    }
  })

  test('Number looks wrong link renders once in the setup sidebar and stays visible and reachable at 1280px and 390px when VITE_ISSUES_URL is configured', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-issue-link-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    const buildDir = join(directory, 'dist')
    const configuredUrl = 'https://github.com/example/summoner-of-exile/issues/new'
    const viteBin = fileURLToPath(new URL('./node_modules/vite/bin/vite.js', import.meta.url))
    const webDir = fileURLToPath(new URL('.', import.meta.url))
    const built = spawnSync(process.execPath, [viteBin, 'build', '--outDir', buildDir, '--logLevel', 'warn'], {
      cwd: webDir,
      env: { ...process.env, VITE_ISSUES_URL: configuredUrl },
      encoding: 'utf8',
    })
    assert.equal(built.status, 0, `Vite build with VITE_ISSUES_URL failed: ${built.stderr || built.stdout}`)

    server = await serveDist({ dir: buildDir })
    cdp = await openCdpChrome(join(directory, 'chrome'))

    for (const viewport of [{ width: 1280, height: 900, mobile: false }, { width: 390, height: 844, mobile: true }]) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `issue link page settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const toolbarLinks = document.querySelectorAll('.issue-report-link')
          const sidebarLinks = document.querySelectorAll('.setup-sidebar-issue-link')
          const allMatchingAnchors = [...document.querySelectorAll('a')].filter(a => a.innerText.trim() === 'Number looks wrong')
          const link = sidebarLinks[0]
          if (link) {
            link.scrollIntoView({ block: 'center', inline: 'nearest' })
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          }
          const rect = link?.getBoundingClientRect()
          const hit = rect && rect.width > 0 && rect.height > 0
            ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
            : null
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            toolbarLinkCount: toolbarLinks.length,
            sidebarLinkCount: sidebarLinks.length,
            matchingAnchorCount: allMatchingAnchors.length,
            textOccurrences: document.body.innerText.split('Number looks wrong').length - 1,
            visible: Boolean(link?.checkVisibility()),
            inViewport: Boolean(rect && rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= window.innerWidth + 1 && rect.top >= 0 && rect.bottom <= window.innerHeight + 1),
            reachable: Boolean(link && hit && (hit === link || link.contains(hit))),
            href: link?.href ?? '',
            target: link?.target ?? '',
            rel: link?.rel ?? '',
            firstCardIssueHref: document.querySelector('.generated-card .card-issue-link')?.href ?? '',
          }
        })()`)
        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow`)
        assert.equal(state.toolbarLinkCount, 0, `${viewport.width}px: zero .issue-report-link in Step 3 toolbar`)
        assert.equal(state.sidebarLinkCount, 1, `${viewport.width}px: one .setup-sidebar-issue-link renders`)
        assert.equal(state.matchingAnchorCount, 1, `${viewport.width}px: exactly one "Number looks wrong" anchor renders`)
        assert.equal(state.textOccurrences, 1, `${viewport.width}px: "Number looks wrong" appears once on the page`)
        assert.equal(state.visible, true, `${viewport.width}px: sidebar issue link is visible`)
        assert.equal(state.inViewport, true, `${viewport.width}px: sidebar issue link scrolls cleanly into viewport`)
        assert.equal(state.reachable, true, `${viewport.width}px: sidebar issue link is unobstructed and clickable`)
        assert.ok(state.href.startsWith(`${configuredUrl}?template=wrong-number.yml&`), `${viewport.width}px: sidebar issue link carries prefilled template URL`)
        assert.ok(state.firstCardIssueHref.startsWith(`${configuredUrl}?template=wrong-number.yml&`), `${viewport.width}px: card Report a problem link honors VITE_ISSUES_URL override`)
        assert.equal(state.target, '_blank')
        assert.equal(state.rel, 'noopener noreferrer')
      } finally {
        await page.close()
      }
    }
  })

  test('Skill gems by level compact UI, add/clear, sidebar jump, cards, Copy, and skinv share URL work in real Chrome at 1280px and 390px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-skill-gem-inv-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(join(directory, 'chrome'))

    for (const viewport of [{ width: 1280, height: 900, mobile: false }, { width: 390, height: 844, mobile: true }]) {
      const page = await cdp.openPage(`${server.origin}/?v=1&spirit=120&fw=0&skinv=1x1,2x1,3x1`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `skill gem inventory share page settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const fieldset = document.querySelector('#skill-gems-by-level')
          const rows = [...document.querySelectorAll('#skill-gems-by-level [data-skill-level]')].map(el => ({
            level: Number(el.dataset.skillLevel),
            value: el.querySelector('input')?.value ?? '',
            isSet: el.classList.contains('is-set'),
            placeholder: el.querySelector('input')?.placeholder ?? '',
          }))
          const firstCard = document.querySelector('.generated-card')
          const details = firstCard?.querySelector(':scope > details')
          if (details) details.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const skillStat = firstCard?.querySelector('.skill-inventory-stat')
          const skillDetail = firstCard?.querySelector('.skill-inventory-detail')
          const sidebarLink = document.querySelector('button[name="sidebar-open-skill-inventory"]')
          const addBtn = document.querySelector('button[name="skill-level-add"]')
          const clearBtn = document.querySelector('button[name="clear-skill-inventory"]')
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            fieldsetVisible: Boolean(fieldset?.checkVisibility()),
            fieldsetText: fieldset?.innerText ?? '',
            rows,
            cardCount: document.querySelectorAll('.generated-card').length,
            skillStatAttr: skillStat?.dataset?.skillInventory ?? '',
            skillDetailText: skillDetail?.innerText ?? '',
            sidebarText: sidebarLink?.innerText ?? '',
            hasAddBtn: Boolean(addBtn),
            hasClearBtn: Boolean(clearBtn),
            urlSearch: location.search,
          }
        })()`)

        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow with Skill gems by level`)
        assert.equal(state.fieldsetVisible, true, `${viewport.width}px: Skill gems by level fieldset is visible`)
        assert.deepEqual(state.rows, [
          { level: 1, value: '1', isSet: true, placeholder: '—' },
          { level: 2, value: '1', isSet: true, placeholder: '—' },
          { level: 3, value: '1', isSet: true, placeholder: '—' },
          { level: 4, value: '', isSet: false, placeholder: '—' },
          { level: 5, value: '', isSet: false, placeholder: '—' },
        ], `${viewport.width}px: compact control shows Lv 1–5 with Lv 1–3 set and Lv 4–5 blank`)
        assert.match(state.fieldsetText, /one Level 7\+ gem per Spectre species/)
        assert.match(state.fieldsetText, /Wolf Pack, Rhoa Companion \(Spirit gems\), sceptre Warriors, and Infernal Hound do not use these gems/)
        assert.doesNotMatch(state.fieldsetText, /;/)
        assert.ok(state.cardCount > 0, `${viewport.width}px: ranked lineup cards render`)
        assert.match(state.skillStatAttr, /^Lv1 \d\/1 · Lv2 \d\/1 · Lv3 \d\/1$/)
        assert.match(state.skillDetailText, /Skill gems used:/)
        assert.match(state.sidebarText, /Lv1 ×1 · Lv2 ×1 · Lv3 ×1/)
        assert.equal(state.hasAddBtn, true)
        assert.equal(state.hasClearBtn, true)
        assert.match(state.urlSearch, /skinv=1x1,2x1,3x1/)

        // Test adding a level appends Lv 6 and clearing restores the 5 default blank rows and hides sidebar link.
        const afterClear = await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="skill-level-add"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const countAfterAdd = document.querySelectorAll('#skill-gems-by-level [data-skill-level]').length
          const lv6Value = document.querySelector('input[name="skill-level-6"]')?.value ?? ''
          document.querySelector('button[name="clear-skill-inventory"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const clearedRows = [...document.querySelectorAll('#skill-gems-by-level [data-skill-level]')].map(el => ({
            level: Number(el.dataset.skillLevel),
            value: el.querySelector('input')?.value ?? '',
            isSet: el.classList.contains('is-set'),
          }))
          const sidebarAfterClear = Boolean(document.querySelector('button[name="sidebar-open-skill-inventory"]'))
          const clearBtnAfterClear = Boolean(document.querySelector('button[name="clear-skill-inventory"]'))
          return { countAfterAdd, lv6Value, clearedRows, sidebarAfterClear, clearBtnAfterClear, pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }
        })()`)
        assert.equal(afterClear.countAfterAdd, 6, `${viewport.width}px: Add level appends Lv 6`)
        assert.equal(afterClear.lv6Value, '1', `${viewport.width}px: Added Lv 6 defaults to 1`)
        assert.deepEqual(afterClear.clearedRows, [1, 2, 3, 4, 5].map(level => ({ level, value: '', isSet: false })), `${viewport.width}px: Clear restores 5 default blank rows`)
        assert.equal(afterClear.sidebarAfterClear, false, `${viewport.width}px: Clear hides sidebar Skill gems link`)
        assert.equal(afterClear.clearBtnAfterClear, false, `${viewport.width}px: Clear hides itself once defaults are restored`)
        assert.equal(afterClear.pageOverflow, 0, `${viewport.width}px: zero overflow after Clear`)
      } finally {
        await page.close()
      }
    }
  })

  test('Support gems by level Unlimited toggle, usage copy, Clear, and zero overflow across desktop and mobile viewports', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-support-gem-unlim-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(join(directory, 'chrome'))

    for (const viewport of [
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
      { width: 390, height: 844, mobile: true },
    ]) {
      const page = await cdp.openPage(`${server.origin}/?v=1&spirit=120&supinv=1:inf,2:1`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `support gem unlimited share page settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const fieldset = document.querySelector('#support-gems-by-level')
          const rows = [...document.querySelectorAll('#support-gems-by-level [data-support-level]')].map(el => {
            const btn = el.querySelector('button.support-inventory-unlimited')
            const input = el.querySelector('input')
            return {
              level: Number(el.dataset.supportLevel),
              pressed: btn?.getAttribute('aria-pressed') ?? '',
              value: input?.value ?? '',
              placeholder: input?.placeholder ?? '',
              overflow: el.scrollWidth - el.clientWidth,
            }
          })
          const firstCard = document.querySelector('.generated-card')
          const details = firstCard?.querySelector(':scope > details')
          if (details) details.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const stat = firstCard?.querySelector('.support-inventory-stat')
          const detail = firstCard?.querySelector('.support-inventory-detail')
          const sidebarLink = document.querySelector('button[name="sidebar-open-support-inventory"]')
          const maxSup = document.querySelector('input[name="max-support-gems"]')
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            fieldsetOverflow: fieldset ? fieldset.scrollWidth - fieldset.clientWidth : -1,
            fieldsetText: fieldset?.innerText ?? '',
            rows,
            cardCount: document.querySelectorAll('.generated-card').length,
            statAttr: stat?.dataset?.supportInventory ?? '',
            statText: stat?.innerText ?? '',
            detailText: detail?.innerText ?? '',
            sidebarText: sidebarLink?.innerText ?? '',
            maxSupDisabled: Boolean(maxSup?.disabled),
            maxSupValue: maxSup?.value ?? '',
            urlSearch: location.search,
          }
        })()`)

        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow with Support gems by level Unlimited`)
        assert.equal(state.fieldsetOverflow, 0, `${viewport.width}px: Support gems by level fieldset has zero internal overflow`)
        assert.ok(state.rows.every(r => r.overflow === 0), `${viewport.width}px: every support level row has zero horizontal overflow`)
        assert.equal(state.rows[0].pressed, 'true', `${viewport.width}px: Lv1 Unlimited button is pressed`)
        assert.equal(state.rows[0].value, '', `${viewport.width}px: Lv1 numeric input stays empty`)
        assert.equal(state.rows[0].placeholder, '∞', `${viewport.width}px: Lv1 numeric input shows ∞ placeholder`)
        assert.equal(state.rows[1].pressed, 'false')
        assert.equal(state.rows[1].value, '1')
        assert.equal(state.maxSupDisabled, true)
        assert.equal(state.maxSupValue, '', `${viewport.width}px: disabled Support gem limit does not show Infinity`)
        assert.ok(state.cardCount > 0, `${viewport.width}px: ranked lineup cards render`)
        assert.match(state.statAttr, /^Lv1 unlimited \(\d+ used\) · Lv2 [01]\/1$/)
        assert.doesNotMatch(state.statText, /Infinity|\/Infinity/)
        assert.match(state.detailText, /Lv1 unlimited \(\d+ used\) · Lv2 [01]\/1 \(\d+ total\)/)
        assert.doesNotMatch(state.detailText, /Infinity|of \d+ owned/)
        assert.match(state.sidebarText, /Lv1 unlimited · Lv2 ×1/)
        assert.doesNotMatch(state.fieldsetText, /;/)
        assert.match(state.urlSearch, /supinv=1:inf,2:1/)

        // Toggle Lv1 off and Clear all levels with zero overflow.
        const afterClear = await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="support-level-1-unlimited"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const pressedAfterToggle = document.querySelector('button[name="support-level-1-unlimited"]')?.getAttribute('aria-pressed')
          document.querySelector('button[name="support-level-1-unlimited"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          document.querySelector('button[name="clear-support-inventory"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const pressedAfterClear = document.querySelector('button[name="support-level-1-unlimited"]')?.getAttribute('aria-pressed')
          const lv2AfterClear = document.querySelector('input[name="support-level-2"]')?.value ?? ''
          const maxSupDisabledAfterClear = Boolean(document.querySelector('input[name="max-support-gems"]')?.disabled)
          return {
            pressedAfterToggle,
            pressedAfterClear,
            lv2AfterClear,
            maxSupDisabledAfterClear,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(afterClear.pressedAfterToggle, 'false', `${viewport.width}px: clicking Unlimited again clears it`)
        assert.equal(afterClear.pressedAfterClear, 'false', `${viewport.width}px: Clear turns off Unlimited`)
        assert.equal(afterClear.lv2AfterClear, '', `${viewport.width}px: Clear clears finite counts`)
        assert.equal(afterClear.maxSupDisabledAfterClear, false, `${viewport.width}px: Clear re-enables Support gem limit`)
        assert.equal(afterClear.pageOverflow, 0, `${viewport.width}px: zero overflow after Clear`)

        // Open Advanced assumptions -> Target defenses & combat uptime, enable Ice Armour 66.7% preset, and verify zero horizontal overflow.
        const iceLayout = await cdp.evaluate(page.sessionId, `(async () => {
          const step2 = document.getElementById('step-options')
          if (step2) step2.open = true
          const adv = document.querySelector('details.advanced-options')
          if (adv) adv.open = true
          const calib = [...document.querySelectorAll('details.calibration-inputs')].find(el => /Target defenses & combat uptime/.test(el.querySelector('summary')?.textContent ?? ''))
          if (calib) calib.open = true
          document.querySelector('button[name="ice-armour-recast"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const input = document.querySelector('input[name="ice-armour-uptime"]')
          const offBtn = document.querySelector('button[name="ice-armour-off"]')
          const field = input?.closest('.planning-field')
          return {
            value: input?.value ?? '',
            hasOff: Boolean(offBtn),
            fieldOverflow: field ? Math.max(0, Math.ceil(field.scrollWidth - field.clientWidth)) : -1,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(iceLayout.value, '66.7', `${viewport.width}px: Ice Armour recast button sets 66.7%`)
        assert.equal(iceLayout.hasOff, true, `${viewport.width}px: Ice Armour Off button renders`)
        assert.equal(iceLayout.fieldOverflow, 0, `${viewport.width}px: Ice Armour field has zero horizontal overflow`)
        assert.equal(iceLayout.pageOverflow, 0, `${viewport.width}px: zero page overflow with Ice Armour controls open`)
      } finally {
        await page.close()
      }
    }
  })

  test('Sceptre ally mods drawer, smods share URL, card detail, Clear, and zero overflow work in real Chrome at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-smods-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/?v=1&smods=as:7,life:24,phys:2-4`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `smods search settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const drawer = document.querySelector('.sceptre-mods-drawer')
          const summaryBefore = drawer?.querySelector('summary')?.innerText?.trim() ?? ''
          if (drawer) drawer.open = true
          const firstCard = document.querySelector('.generated-card')
          const cardDetails = firstCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const detailText = firstCard?.querySelector('.sceptre-mods-detail')?.innerText?.trim() ?? ''
          const asInput = document.querySelector('input[name="sceptre-ally-attack-speed"]')
          const lifeInput = document.querySelector('input[name="sceptre-minion-life"]')
          const physMin = document.querySelector('input[name="sceptre-added-phys-min"]')
          const physMax = document.querySelector('input[name="sceptre-added-phys-max"]')
          const drawerOverflow = drawer ? drawer.scrollWidth - drawer.clientWidth : -1
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            drawerOverflow,
            summaryBefore,
            detailText,
            asVal: asInput?.value ?? '',
            lifeVal: lifeInput?.value ?? '',
            physMinVal: physMin?.value ?? '',
            physMaxVal: physMax?.value ?? '',
            urlSearch: location.search,
          }
        })()`)
        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow with Sceptre ally mods drawer open`)
        assert.equal(state.drawerOverflow, 0, `${viewport.width}px: zero internal overflow inside Sceptre ally mods drawer`)
        assert.match(state.summaryBefore, /Sceptre ally mods \(optional\) · \+7% AS · \+24% Life · \+2–4 Phys/)
        assert.match(state.detailText, /Sceptre ally mods: \+7% ally Attack Speed · \+24% minion max Life · \+2–4 Attack Physical/)
        assert.equal(state.asVal, '7')
        assert.equal(state.lifeVal, '24')
        assert.equal(state.physMinVal, '2')
        assert.equal(state.physMaxVal, '4')
        assert.match(state.urlSearch, /smods=as:7,life:24,phys:2-4/)

        // Clear sceptre mods button clears all fields with zero overflow.
        const cleared = await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="clear-sceptre-mods"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return {
            asVal: document.querySelector('input[name="sceptre-ally-attack-speed"]')?.value ?? '',
            lifeVal: document.querySelector('input[name="sceptre-minion-life"]')?.value ?? '',
            physMinVal: document.querySelector('input[name="sceptre-added-phys-min"]')?.value ?? '',
            summaryAfter: document.querySelector('.sceptre-mods-drawer summary')?.innerText?.trim() ?? '',
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(cleared.asVal, '')
        assert.equal(cleared.lifeVal, '')
        assert.equal(cleared.physMinVal, '')
        assert.equal(cleared.summaryAfter, 'Sceptre ally mods (optional)')
        assert.equal(cleared.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow after clearing sceptre mods`)
      } finally {
        await page.close()
      }
    }
  })

  test('Area-level kill and hold drawer opens, updates Rare target and area level live, and has zero overflow at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-area-power-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `area-power search settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const firstCard = document.querySelector('.generated-card')
          const cardDetails = firstCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const drawer = firstCard?.querySelector('.area-power-drawer')
          const initiallyClosed = Boolean(drawer && !drawer.open)
          const badgeBefore = drawer?.querySelector('.area-power-badge')?.innerText?.trim() ?? ''
          drawer?.querySelector('.area-power-summary')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const openAfterClick = Boolean(drawer?.open)
          const textInitial = drawer?.innerText ?? ''
          const thresholdInput = drawer?.querySelector('input[name="area-power-threshold"]')
          if (thresholdInput) {
            thresholdInput.value = '12'
            thresholdInput.dispatchEvent(new Event('input', { bubbles: true }))
          }
          const levelSlider = drawer?.querySelector('input[name="area-power-level-slider"]')
          if (levelSlider) {
            levelSlider.value = '35'
            levelSlider.dispatchEvent(new Event('input', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const table = drawer?.querySelector('.area-power-table')
          const tableWrap = drawer?.querySelector('.area-power-table-wrap')
          const cadenceBox = drawer?.querySelector('.area-power-cadence')
          const orderSelect = document.querySelector('#results-order')
          const defaultOrderValue = orderSelect?.value ?? ''
          const defaultOrderIds = [...document.querySelectorAll('#generated-minion-options .generated-card')].map(el => el.getAttribute('data-candidate-id'))
          if (orderSelect) {
            orderSelect.value = 'discreteNormal'
            orderSelect.dispatchEvent(new Event('change', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const normalChipText = document.querySelector('.cadence-order-chip')?.innerText?.trim() ?? ''
          const orderBarText = document.querySelector('.results-order-bar')?.innerText?.trim() ?? ''
          const orderBar = document.querySelector('.results-order-bar')
          const normalPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
          const normalOrderBarOverflow = orderBar ? orderBar.scrollWidth - orderBar.clientWidth : -1
          if (orderSelect) {
            orderSelect.value = 'discreteRare'
            orderSelect.dispatchEvent(new Event('change', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const rareChipText = document.querySelector('.cadence-order-chip')?.innerText?.trim() ?? ''
          if (orderSelect) {
            orderSelect.value = 'score'
            orderSelect.dispatchEvent(new Event('change', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const restoredOrderIds = [...document.querySelectorAll('#generated-minion-options .generated-card')].map(el => el.getAttribute('data-candidate-id'))
          return {
            initiallyClosed,
            badgeBefore,
            openAfterClick,
            textInitial,
            badgeAfter: drawer?.querySelector('.area-power-badge')?.innerText?.trim() ?? '',
            textAfter: drawer?.innerText ?? '',
            cadenceText: cadenceBox?.innerText ?? '',
            defaultOrderValue,
            defaultOrderIds,
            restoredOrderIds,
            normalChipText,
            rareChipText,
            orderBarText,
            normalPageOverflow,
            normalOrderBarOverflow,
            rowCount: drawer?.querySelectorAll('.area-power-table tbody tr').length ?? 0,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            drawerOverflow: drawer ? drawer.scrollWidth - drawer.clientWidth : -1,
            cadenceOverflow: cadenceBox ? cadenceBox.scrollWidth - cadenceBox.clientWidth : -1,
            tableWrapOverflow: tableWrap ? tableWrap.scrollWidth - tableWrap.clientWidth : -1,
            tableOverflow: table ? table.scrollWidth - table.clientWidth : -1,
          }
        })()`)
        assert.equal(state.initiallyClosed, true, `${viewport.width}px: area-power drawer starts collapsed`)
        assert.match(state.badgeBefore, /Rare ≤ 5s up to L\d+ · offence and minion pool only/)
        assert.equal(state.openAfterClick, true, `${viewport.width}px: area-power drawer opens on click`)
        assert.match(state.textInitial, /Offence and minion-pool estimate only — not a survival verdict/)
        assert.match(state.textInitial, /Generic Unique uses the 29× rarity Life multiplier/)
        assert.match(state.badgeAfter, /Rare ≤ 12s up to L\d+ · offence and minion pool only/)
        assert.match(state.textAfter, /Kills a Rare in under 12 s up to area level \d+/)
        assert.match(state.textAfter, /Area level 35/)
        assert.match(state.cadenceText, /Discrete-hit cadence and overkill/)
        assert.match(state.cadenceText, /eff DPS/)
        assert.match(state.cadenceText, /overkill/)
        assert.equal(state.defaultOrderValue, 'score', `${viewport.width}px: Results order defaults to score`)
        assert.match(state.normalChipText, /Discrete Normal #1: .* eff DPS/)
        assert.match(state.rareChipText, /Discrete Rare #1: .* eff DPS/)
        assert.match(state.orderBarText, /Average DPS remains the default ranking basis/)
        assert.deepEqual(state.restoredOrderIds, state.defaultOrderIds, `${viewport.width}px: returning Results order to score restores exact default order`)
        assert.ok(state.rowCount >= 6, `${viewport.width}px: compact area-level table renders surrounding levels`)
        assert.doesNotMatch(state.textAfter, /;|can handle/i, `${viewport.width}px: zero semicolons and no survivability claims`)
        assert.doesNotMatch(state.orderBarText, /;|can handle/i, `${viewport.width}px: zero semicolons in results order bar`)
        assert.equal(state.normalPageOverflow, 0, `${viewport.width}px: zero page overflow with discreteNormal order active`)
        assert.equal(state.normalOrderBarOverflow, 0, `${viewport.width}px: zero overflow inside results-order-bar`)
        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow with area-power drawer open`)
        assert.equal(state.drawerOverflow, 0, `${viewport.width}px: zero internal overflow inside area-power drawer`)
        assert.equal(state.cadenceOverflow, 0, `${viewport.width}px: zero overflow inside discrete-hit cadence block`)
        assert.equal(state.tableWrapOverflow, 0, `${viewport.width}px: zero overflow inside area-power table wrapper`)
        assert.equal(state.tableOverflow, 0, `${viewport.width}px: zero overflow inside area-power table`)
      } finally {
        await page.close()
      }

      // Also verify custom Target armour override (L38, 5,000 Armour) renders active-level & table-Armour notes with zero overflow.
      const customPage = await cdp.openPage(`${server.origin}/?v=1&target=armour:5000,level:38`, viewport)
      try {
        await cdp.until(customPage.sessionId, searchSettled, `custom-armour area-power search settled at ${viewport.width}px`)
        const customState = await cdp.evaluate(customPage.sessionId, `(async () => {
          const firstCard = document.querySelector('.generated-card')
          const cardDetails = firstCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const drawer = firstCard?.querySelector('.area-power-drawer')
          drawer?.querySelector('.area-power-summary')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const activeText = drawer?.innerText ?? ''
          const activePageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
          const activeDrawerOverflow = drawer ? drawer.scrollWidth - drawer.clientWidth : -1
          const levelSlider = drawer?.querySelector('input[name="area-power-level-slider"]')
          if (levelSlider) {
            levelSlider.value = '39'
            levelSlider.dispatchEvent(new Event('input', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const otherText = drawer?.innerText ?? ''
          const otherPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
          const otherDrawerOverflow = drawer ? drawer.scrollWidth - drawer.clientWidth : -1
          const orderSelect = document.querySelector('#results-order')
          if (orderSelect) {
            orderSelect.value = 'discreteRare'
            orderSelect.dispatchEvent(new Event('change', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const orderBar = document.querySelector('.results-order-bar')
          return {
            activeText,
            otherText,
            orderBarText: orderBar?.innerText?.trim() ?? '',
            activePageOverflow,
            activeDrawerOverflow,
            otherPageOverflow,
            otherDrawerOverflow,
            orderBarOverflow: orderBar ? orderBar.scrollWidth - orderBar.clientWidth : -1,
          }
        })()`)
        assert.match(customState.activeText, /Custom Target armour 5,000 \(active level\)/, `${viewport.width}px: active L38 labels custom Target armour`)
        assert.match(customState.otherText, /table Armour for this area level/, `${viewport.width}px: non-active L39 labels table Armour`)
        assert.match(customState.otherText, /applies only to active level L38/, `${viewport.width}px: non-active L39 explains active-level override`)
        assert.match(customState.orderBarText, /area level 38 with custom Target armour 5,000/, `${viewport.width}px: discrete order bar notes custom Target armour`)
        assert.doesNotMatch(customState.activeText, /;/, `${viewport.width}px: zero semicolons in active custom-armour drawer`)
        assert.doesNotMatch(customState.otherText, /;/, `${viewport.width}px: zero semicolons in non-active custom-armour drawer`)
        assert.doesNotMatch(customState.orderBarText, /;/, `${viewport.width}px: zero semicolons in custom-armour order bar`)
        assert.equal(customState.activePageOverflow, 0, `${viewport.width}px: zero page overflow with custom Target armour active`)
        assert.equal(customState.activeDrawerOverflow, 0, `${viewport.width}px: zero drawer overflow with custom Target armour active`)
        assert.equal(customState.otherPageOverflow, 0, `${viewport.width}px: zero page overflow on non-active table-Armour row`)
        assert.equal(customState.otherDrawerOverflow, 0, `${viewport.width}px: zero drawer overflow on non-active table-Armour row`)
        assert.equal(customState.orderBarOverflow, 0, `${viewport.width}px: zero overflow inside results-order-bar with custom Target armour`)
      } finally {
        await customPage.close()
      }
    }
  })

  test('Data-driven minion context tips render in MinionPool and ranked cards with zero overflow at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-context-tips-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const skillById = new Map(research.planning_catalog.skills.map(s => [s.id, s]))
    const expectedFrostTip = skillById.get('frost-mage').context_tip
    const expectedSwarmTip = skillById.get('ravenous-swarm').context_tip
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]

    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `context-tips initial search settled at ${viewport.width}px`)
        await cdp.evaluate(page.sessionId, `(async () => {
          const step1 = document.querySelector('[data-step="step1"]')
          const step2 = document.querySelector('[data-step="step2"]')
          if (step1) step1.open = true
          if (step2) step2.open = true
          const pool = document.querySelector('.minion-pool')
          if (pool) pool.open = true
          const form = document.querySelector('#minion-planning')
          const spirit = form.elements.namedItem('spirit')
          spirit.value = '200'
          spirit.dispatchEvent(new Event('input', { bubbles: true }))
          const swarmToggle = form.elements.namedItem('ravenous-swarm-presence')
          if (swarmToggle && !swarmToggle.checked) swarmToggle.click()
          for (const pinName of ['frost-mage-pin', 'ravenous-swarm-pin', 'arsonist-pin']) {
            const btn = document.querySelector(\`button[name="\${pinName}"]\`)
            if (btn && btn.getAttribute('aria-pressed') !== 'true') btn.click()
          }
          document.querySelector('button[type="submit"][form="minion-planning"]').click()
        })()`)
        await cdp.until(page.sessionId, searchSettled, `context-tips pinned search settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const pool = document.querySelector('.minion-pool')
          const poolFrostTip = pool?.querySelector('.minion-context-tip[data-context-tip="frost-mage"]')
          const poolSwarmTip = pool?.querySelector('.minion-context-tip[data-context-tip="ravenous-swarm"]')
          const arsonistRow = document.querySelector('input[name="arsonist-presence"]')?.closest('.minion-pool-row')
          const poolArsonistTip = arsonistRow?.querySelector('.minion-context-tip') ?? null
          const allPoolTips = [...(pool?.querySelectorAll('.minion-context-tip') ?? [])]

          const firstCard = document.querySelector('.generated-card')
          const cardDetails = firstCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

          const frostChip = firstCard?.querySelector('.minion-type[data-minion="Skeletal Frost Mage"]')
          const swarmChip = firstCard?.querySelector('.minion-type[data-minion="Ravenous Swarm"]')
          const arsonistChip = firstCard?.querySelector('.minion-type[data-minion="Skeletal Arsonist"]')
          const lineupFrostTip = firstCard?.querySelector('.generated-lineup li[data-minion="Skeletal Frost Mage"] .lineup-context-tip')
          const lineupSwarmTip = firstCard?.querySelector('.generated-lineup li[data-minion="Ravenous Swarm"] .lineup-context-tip')
          const lineupArsonistTip = firstCard?.querySelector('.generated-lineup li[data-minion="Skeletal Arsonist"] .lineup-context-tip')
          const allLineupTips = [...(firstCard?.querySelectorAll('.lineup-context-tip') ?? [])]

          const maxOverflow = els => Math.max(0, ...els.map(el => el.scrollWidth - el.clientWidth))
          return {
            poolFrostText: poolFrostTip?.innerText?.trim() ?? '',
            poolFrostVisible: Boolean(poolFrostTip?.checkVisibility()),
            poolSwarmText: poolSwarmTip?.innerText?.trim() ?? '',
            poolSwarmVisible: Boolean(poolSwarmTip?.checkVisibility()),
            hasPoolArsonistTip: Boolean(poolArsonistTip),
            poolTipTexts: allPoolTips.map(el => el.innerText.trim()),
            frostChipTitle: frostChip?.getAttribute('title') ?? null,
            swarmChipTitle: swarmChip?.getAttribute('title') ?? null,
            arsonistChipTitle: arsonistChip?.getAttribute('title') ?? null,
            lineupFrostText: lineupFrostTip?.innerText?.trim() ?? '',
            lineupFrostVisible: Boolean(lineupFrostTip?.checkVisibility()),
            lineupSwarmText: lineupSwarmTip?.innerText?.trim() ?? '',
            lineupSwarmVisible: Boolean(lineupSwarmTip?.checkVisibility()),
            hasLineupArsonistTip: Boolean(lineupArsonistTip),
            lineupTipTexts: allLineupTips.map(el => el.innerText.trim()),
            poolTipMaxOverflow: maxOverflow(allPoolTips),
            lineupTipMaxOverflow: maxOverflow(allLineupTips),
            poolOverflow: pool ? pool.scrollWidth - pool.clientWidth : -1,
            cardOverflow: firstCard ? firstCard.scrollWidth - firstCard.clientWidth : -1,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)

        assert.equal(state.poolFrostVisible, true, `${viewport.width}px: Frost Mage tip visible in MinionPool`)
        assert.equal(state.poolFrostText, expectedFrostTip, `${viewport.width}px: Frost Mage pool tip matches data/minions.yml`)
        assert.equal(state.poolSwarmVisible, true, `${viewport.width}px: Ravenous Swarm tip visible in MinionPool`)
        assert.equal(state.poolSwarmText, expectedSwarmTip, `${viewport.width}px: Ravenous Swarm pool tip matches data/minions.yml`)
        assert.equal(state.hasPoolArsonistTip, false, `${viewport.width}px: Arsonist renders no empty tip node in MinionPool`)
        assert.equal(state.frostChipTitle, expectedFrostTip, `${viewport.width}px: Frost Mage card chip has context tip title`)
        assert.equal(state.swarmChipTitle, expectedSwarmTip, `${viewport.width}px: Ravenous Swarm card chip has context tip title`)
        assert.equal(state.arsonistChipTitle, null, `${viewport.width}px: Arsonist card chip has no title attribute`)
        assert.equal(state.lineupFrostVisible, true, `${viewport.width}px: Frost Mage tip visible in expanded lineup card`)
        assert.equal(state.lineupFrostText, expectedFrostTip, `${viewport.width}px: Frost Mage lineup tip matches data/minions.yml`)
        assert.equal(state.lineupSwarmVisible, true, `${viewport.width}px: Ravenous Swarm tip visible in expanded lineup card`)
        assert.equal(state.lineupSwarmText, expectedSwarmTip, `${viewport.width}px: Ravenous Swarm lineup tip matches data/minions.yml`)
        assert.equal(state.hasLineupArsonistTip, false, `${viewport.width}px: Arsonist renders no empty tip node in expanded lineup card`)
        for (const tipText of [...state.poolTipTexts, ...state.lineupTipTexts]) {
          assert.doesNotMatch(tipText, /;/, `${viewport.width}px: rendered context tip has zero semicolons`)
        }
        assert.equal(state.poolTipMaxOverflow, 0, `${viewport.width}px: zero overflow inside MinionPool context tips`)
        assert.equal(state.lineupTipMaxOverflow, 0, `${viewport.width}px: zero overflow inside lineup context tips`)
        assert.equal(state.poolOverflow, 0, `${viewport.width}px: zero horizontal overflow in MinionPool`)
        assert.equal(state.cardOverflow, 0, `${viewport.width}px: zero horizontal overflow in expanded ranked card`)
        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow with context tips rendered`)
      } finally {
        await page.close()
      }
    }
  })

  test('Skill gems by level compact row geometry, Unlimited toggle, usage copy, and zero overflow across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-skill-gem-unlim-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(join(directory, 'chrome'))

    for (const viewport of [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]) {
      const page = await cdp.openPage(`${server.origin}/?v=1&spirit=160&fw=0&skinv=6xinf,10x1`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `skill gem unlimited page settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const skillFieldset = document.querySelector('#skill-gems-by-level')
          const skillFieldsetWidth = skillFieldset ? skillFieldset.getBoundingClientRect().width : 0
          const supportRowWidth = document.querySelector('#support-gems-by-level [data-support-level]')?.getBoundingClientRect().width ?? 0
          const rows = [...document.querySelectorAll('#skill-gems-by-level [data-skill-level]')].map(el => {
            const btn = el.querySelector('button.support-inventory-unlimited')
            const input = el.querySelector('input')
            const stepper = el.querySelector('.support-inventory-stepper')
            return {
              level: Number(el.dataset.skillLevel),
              pressed: btn?.getAttribute('aria-pressed') ?? '',
              value: input?.value ?? '',
              placeholder: input?.placeholder ?? '',
              rowWidth: el.getBoundingClientRect().width,
              stepperWidth: stepper ? stepper.getBoundingClientRect().width : 0,
              overflow: el.scrollWidth - el.clientWidth,
            }
          })
          const firstCard = document.querySelector('.generated-card')
          const details = firstCard?.querySelector(':scope > details')
          if (details) details.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const stat = firstCard?.querySelector('.skill-inventory-stat')
          const detail = firstCard?.querySelector('.skill-inventory-detail')
          const sidebarLink = document.querySelector('button[name="sidebar-open-skill-inventory"]')
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            fieldsetOverflow: skillFieldset ? skillFieldset.scrollWidth - skillFieldset.clientWidth : -1,
            fieldsetText: skillFieldset?.innerText ?? '',
            skillFieldsetWidth,
            supportRowWidth,
            rows,
            cardCount: document.querySelectorAll('.generated-card').length,
            statAttr: stat?.dataset?.skillInventory ?? '',
            statText: stat?.innerText ?? '',
            detailText: detail?.innerText ?? '',
            sidebarText: sidebarLink?.innerText ?? '',
            urlSearch: location.search,
          }
        })()`)

        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow with Skill gems by level Unlimited`)
        assert.equal(state.fieldsetOverflow, 0, `${viewport.width}px: Skill gems by level fieldset has zero internal overflow`)
        assert.deepEqual(state.rows.map(r => r.level), [1, 2, 3, 4, 5, 6, 10], `${viewport.width}px: renders default Lv 1–5 plus Lv6 and Lv10 compact rows`)
        assert.ok(state.rows.every(r => r.overflow === 0), `${viewport.width}px: every skill level row has zero horizontal overflow`)
        for (const blankRow of state.rows.slice(0, 5)) {
          assert.equal(blankRow.pressed, 'false')
          assert.equal(blankRow.value, '')
          assert.equal(blankRow.placeholder, '—')
        }
        const lv6Row = state.rows.find(r => r.level === 6)
        const lv10Row = state.rows.find(r => r.level === 10)
        assert.equal(lv6Row.pressed, 'true', `${viewport.width}px: Lv6 Unlimited button is pressed`)
        assert.equal(lv6Row.value, '')
        assert.equal(lv6Row.placeholder, '∞')
        assert.equal(lv10Row.pressed, 'false')
        assert.equal(lv10Row.value, '1')
        const maxRatio = viewport.mobile ? 0.52 : 0.45
        assert.ok(lv6Row.stepperWidth < state.skillFieldsetWidth * maxRatio, `${viewport.width}px: Skill gem stepper stays compact (${Math.round(lv6Row.stepperWidth)}px inside ${Math.round(state.skillFieldsetWidth)}px fieldset)`)
        assert.match(state.fieldsetText, /One skill gem summons one minion type/)
        assert.doesNotMatch(state.fieldsetText, /Infinity|;/)
        assert.ok(state.cardCount > 0, `${viewport.width}px: ranked lineup cards render`)
        assert.match(state.statAttr, /Lv6 unlimited \(\d+ used\) · Lv10 [01]\/1/)
        assert.doesNotMatch(state.statText, /Infinity|\/Infinity/)
        assert.match(state.detailText, /Lv6 unlimited \(\d+ used\) · Lv10 [01]\/1 \(\d+ total\)/)
        assert.doesNotMatch(state.detailText, /Infinity|of \d+ owned/)
        assert.match(state.sidebarText, /Lv6 unlimited · Lv10 ×1/)
        assert.match(state.urlSearch, /skinv=6xinf,10x1/)

        // Remove Lv1–5 and Lv10 leaving ONLY ONE row (Lv6) and verify it STILL stays compact (does not stretch full width!),
        // and verify Unlimited toggles cleanly finite <-> unlimited live!
        const singleRowAndToggle = await cdp.evaluate(page.sessionId, `(async () => {
          for (const lvl of [1, 2, 3, 4, 5, 10]) {
            document.querySelector(\`button[name="skill-level-\${lvl}-remove"]\`)?.click()
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const fieldsetWidth = document.querySelector('#skill-gems-by-level')?.getBoundingClientRect().width ?? 0
          const onlyRow = document.querySelector('#skill-gems-by-level [data-skill-level="6"]')
          const singleRowWidth = onlyRow ? onlyRow.getBoundingClientRect().width : 0
          const singleStepperWidth = onlyRow?.querySelector('.support-inventory-stepper')?.getBoundingClientRect().width ?? 0
          document.querySelector('button[name="skill-level-6-unlimited"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const pressedAfterOff = document.querySelector('button[name="skill-level-6-unlimited"]')?.getAttribute('aria-pressed')
          const valueAfterOff = document.querySelector('input[name="skill-level-6"]')?.value ?? ''
          document.querySelector('button[name="skill-level-6-unlimited"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const pressedAfterOn = document.querySelector('button[name="skill-level-6-unlimited"]')?.getAttribute('aria-pressed')
          const placeholderAfterOn = document.querySelector('input[name="skill-level-6"]')?.placeholder ?? ''
          return {
            rowCount: document.querySelectorAll('#skill-gems-by-level [data-skill-level]').length,
            fieldsetWidth,
            singleRowWidth,
            singleStepperWidth,
            pressedAfterOff,
            valueAfterOff,
            pressedAfterOn,
            placeholderAfterOn,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(singleRowAndToggle.rowCount, 1, `${viewport.width}px: removing Lv10 leaves 1 compact row`)
        const singleMaxRatio = viewport.mobile ? 0.52 : 0.45
        assert.ok(singleRowAndToggle.singleRowWidth < singleRowAndToggle.fieldsetWidth * singleMaxRatio, `${viewport.width}px: single skill gem row stays compact (${Math.round(singleRowAndToggle.singleRowWidth)}px inside ${Math.round(singleRowAndToggle.fieldsetWidth)}px fieldset)`)
        assert.ok(singleRowAndToggle.singleStepperWidth < singleRowAndToggle.fieldsetWidth * singleMaxRatio, `${viewport.width}px: single skill gem stepper does not stretch across container`)
        assert.equal(singleRowAndToggle.pressedAfterOff, 'false', `${viewport.width}px: Unlimited toggle turns off cleanly`)
        assert.equal(singleRowAndToggle.valueAfterOff, '1', `${viewport.width}px: Unlimited off switches cleanly to finite 1`)
        assert.equal(singleRowAndToggle.pressedAfterOn, 'true', `${viewport.width}px: Unlimited toggle turns back on cleanly`)
        assert.equal(singleRowAndToggle.placeholderAfterOn, '∞', `${viewport.width}px: Unlimited on shows ∞ placeholder`)
        assert.equal(singleRowAndToggle.pageOverflow, 0, `${viewport.width}px: zero overflow after single-row toggle`)
      } finally {
        await page.close()
      }
    }
  })

  test('skull brand icon renders once from canonical /favicon.svg in hero only without navbar mark or alignment regressions', { timeout: 120000 }, async t => {
    const faviconSvg = readFileSync(fileURLToPath(new URL('./public/favicon.svg', import.meta.url)), 'utf8')
    const skullPaths = [...faviconSvg.matchAll(/\bd="([^"]+)"/g)].map(match => match[1])
    assert.ok(skullPaths.length >= 3, 'canonical web/public/favicon.svg contains skull SVG paths')
    const srcDir = fileURLToPath(new URL('./src/', import.meta.url))
    const walkSrc = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const full = join(dir, entry.name)
      return entry.isDirectory() ? walkSrc(full) : entry.isFile() ? [full] : []
    })
    for (const filePath of walkSrc(srcDir)) {
      const content = readFileSync(filePath, 'utf8')
      for (const pathData of skullPaths) {
        assert.ok(!content.includes(pathData), `${filePath} must not duplicate skull SVG path data from web/public/favicon.svg`)
      }
    }

    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-brand-mark-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 1607, height: 900, mobile: false },
      { width: 1280, height: 800, mobile: false },
      { width: 1279, height: 800, mobile: false },
      { width: 720, height: 900, mobile: false },
      { width: 390, height: 844, mobile: true },
    ]
    const expectedFaviconUrl = `${server.origin}/favicon.svg`
    const measurements = new Map()

    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(
          page.sessionId,
          `(() => {
            const hero = document.querySelector('.minion-options > .intro .hero-brand-mark')
            return Boolean(hero?.complete && hero.naturalWidth > 0)
          })()`,
          `hero brand mark image loaded at ${viewport.width}px`,
        )
        const state = await cdp.evaluate(page.sessionId, `(() => {
          const toRect = el => {
            if (!el) return null
            const r = el.getBoundingClientRect()
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
          }
          const visibilityOptions = { visibilityProperty: true, opacityProperty: true }
          const inspectImg = el => {
            if (!el) return null
            const style = getComputedStyle(el)
            return {
              tagName: el.tagName,
              visible: Boolean(el.checkVisibility(visibilityOptions)),
              complete: Boolean(el.complete),
              naturalWidth: el.naturalWidth ?? 0,
              naturalHeight: el.naturalHeight ?? 0,
              src: el.src ?? '',
              alt: el.getAttribute('alt'),
              ariaHidden: el.getAttribute('aria-hidden'),
              rect: toRect(el),
              borders: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
            }
          }
          const iconLink = document.querySelector('link[rel="icon"]')
          const masthead = document.querySelector('.masthead')
          const intro = document.querySelector('.minion-options > .intro')
          const skullImgs = [...document.querySelectorAll('img[src*="favicon.svg"]')]
          const sectionOverflows = ['.masthead', '.minion-options > .intro', '.assumptions-panel', '.minion-research', '.page > footer', '#minion-planning', '.planner-results']
            .map(selector => [selector, document.querySelector(selector)])
            .filter(([, el]) => Boolean(el?.checkVisibility()) && (el.scrollWidth - el.clientWidth > 0))
            .map(([selector, el]) => ({ selector, overflow: el.scrollWidth - el.clientWidth }))
          return {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            faviconHref: iconLink ? new URL(iconLink.getAttribute('href'), location.href).href : null,
            navMark: inspectImg(document.querySelector('.masthead .brand-mark')),
            mastheadBrandGraphicCount: document.querySelectorAll('.masthead .brand img, .masthead .brand svg').length,
            totalSkullMarks: skullImgs.length,
            visibleSkullMarks: skullImgs.filter(el => el.checkVisibility(visibilityOptions)).map(el => el.className),
            heroMark: inspectImg(document.querySelector('.minion-options > .intro .hero-brand-mark')),
            mastheadText: masthead?.innerText ?? '',
            brandRect: toRect(document.querySelector('.masthead .brand')),
            brandNameRect: toRect(document.querySelector('.masthead .brand .brand-name')),
            brandSubtitleRect: toRect(document.querySelector('.masthead .brand .brand-subtitle')),
            sourceLinkRect: toRect(document.querySelector('.masthead .masthead-source-link')),
            mastheadRect: toRect(masthead),
            introRect: toRect(intro),
            heroCopyRect: toRect(document.querySelector('.minion-options > .intro .hero-copy')),
            planningRect: toRect(document.querySelector('#minion-planning')),
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            mastheadOverflow: masthead ? masthead.scrollWidth - masthead.clientWidth : -1,
            introOverflow: intro ? intro.scrollWidth - intro.clientWidth : -1,
            sectionOverflows,
          }
        })()`)

        measurements.set(viewport.width, state)
        const wide = viewport.width >= 1280

        assert.equal(state.faviconHref, expectedFaviconUrl, `${viewport.width}px: <link rel="icon"> resolves to /favicon.svg`)
        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow`)
        assert.equal(state.mastheadOverflow, 0, `${viewport.width}px: zero horizontal masthead overflow`)
        assert.equal(state.introOverflow, 0, `${viewport.width}px: zero horizontal hero intro overflow`)
        assert.deepEqual(state.sectionOverflows, [], `${viewport.width}px: zero horizontal section overflow`)

        assert.equal(state.navMark, null, `${viewport.width}px: navbar .brand-mark does not exist`)
        assert.equal(state.mastheadBrandGraphicCount, 0, `${viewport.width}px: .masthead .brand contains no icon graphic`)
        assert.equal(state.totalSkullMarks, 1, `${viewport.width}px: page renders exactly 1 favicon.svg skull img`)
        assert.deepEqual(state.visibleSkullMarks, ['hero-brand-mark'], `${viewport.width}px: the only visible skull mark is .hero-brand-mark`)
        assert.match(state.mastheadText, /SUMMONER OF EXILE/i, `${viewport.width}px: masthead shows Summoner of Exile title`)
        assert.match(state.mastheadText, /PoE2 Minion Calculator/, `${viewport.width}px: masthead shows PoE2 Minion Calculator subtitle`)
        assert.doesNotMatch(state.mastheadText, /\bII\b/, `${viewport.width}px: old II text mark is removed from masthead`)
        assert.ok(state.brandNameRect && state.brandNameRect.height > 0, `${viewport.width}px: .brand-name renders`)
        assert.ok(state.brandSubtitleRect && state.brandSubtitleRect.height > 0, `${viewport.width}px: .brand-subtitle renders`)
        assert.ok(state.brandNameRect.bottom <= state.brandSubtitleRect.top + 1, `${viewport.width}px: .brand-name sits cleanly above .brand-subtitle`)
        assert.ok(Math.abs(state.brandRect.left - state.mastheadRect.left) <= 1, `${viewport.width}px: .brand aligns cleanly with .masthead left edge`)
        assert.ok(state.brandRect.right <= state.sourceLinkRect.left + 1, `${viewport.width}px: .brand does not overlap .masthead-source-link`)
        const brandCenterY = (state.brandRect.top + state.brandRect.bottom) / 2
        const brandTextCenterY = (state.brandNameRect.top + state.brandSubtitleRect.bottom) / 2
        const sourceLinkCenterY = (state.sourceLinkRect.top + state.sourceLinkRect.bottom) / 2
        assert.ok(Math.abs(brandCenterY - sourceLinkCenterY) <= 2, `${viewport.width}px: .masthead .brand vertically centers with Source link`)
        assert.ok(Math.abs(brandTextCenterY - sourceLinkCenterY) <= 2, `${viewport.width}px: brand title/subtitle vertically centers with Source link`)

        assert.ok(state.heroMark, `${viewport.width}px: hero .hero-brand-mark exists`)
        assert.equal(state.heroMark.tagName, 'IMG', `${viewport.width}px: hero .hero-brand-mark is an <img>`)
        assert.equal(state.heroMark.visible, true, `${viewport.width}px: hero .hero-brand-mark is visible`)
        assert.equal(state.heroMark.complete, true, `${viewport.width}px: hero .hero-brand-mark finished loading`)
        assert.ok(state.heroMark.naturalWidth > 0 && state.heroMark.naturalHeight > 0, `${viewport.width}px: hero .hero-brand-mark loaded non-empty artwork`)
        assert.equal(state.heroMark.src, state.faviconHref, `${viewport.width}px: hero .hero-brand-mark shares exact /favicon.svg URL`)
        assert.equal(state.heroMark.alt, '', `${viewport.width}px: hero .hero-brand-mark has decorative empty alt`)
        assert.equal(state.heroMark.ariaHidden, 'true', `${viewport.width}px: hero .hero-brand-mark is aria-hidden`)
        assert.deepEqual(state.heroMark.borders, ['0px', '0px', '0px', '0px'], `${viewport.width}px: hero .hero-brand-mark has no duplicate CSS border`)
        assert.ok(Math.abs(state.heroMark.rect.width - state.heroMark.rect.height) <= 1, `${viewport.width}px: hero .hero-brand-mark stays square`)
        assert.ok(
          state.heroMark.rect.left >= state.introRect.left - 1
          && state.heroMark.rect.right <= state.introRect.right + 1
          && state.heroMark.rect.top >= state.introRect.top - 1
          && state.heroMark.rect.bottom <= state.introRect.bottom + 1,
          `${viewport.width}px: hero .hero-brand-mark stays inside .minion-options > .intro`,
        )
        assert.ok(
          state.heroMark.rect.left >= 0
          && state.heroMark.rect.right <= state.viewportWidth
          && state.heroMark.rect.top >= 0
          && state.heroMark.rect.bottom <= state.viewportHeight,
          `${viewport.width}px: hero .hero-brand-mark stays within the initial viewport (${state.viewportWidth}x${state.viewportHeight})`,
        )

        const stackedHero = viewport.width <= 720
        if (stackedHero) {
          assert.ok(state.heroMark.rect.width >= 64 && state.heroMark.rect.width <= 88, `${viewport.width}px: stacked hero mark in [64, 88]px (got ${state.heroMark.rect.width})`)
          assert.ok(state.heroMark.rect.bottom <= state.heroCopyRect.top + 1, `${viewport.width}px: stacked hero mark sits cleanly above hero copy`)
        } else {
          assert.ok(state.heroMark.rect.width >= 120 && state.heroMark.rect.width <= 144, `${viewport.width}px: desktop hero mark in [120, 144]px (got ${state.heroMark.rect.width})`)
          assert.ok(state.heroMark.rect.right <= state.heroCopyRect.left + 1, `${viewport.width}px: desktop hero mark sits beside hero copy without overlapping`)
        }

        if (wide) {
          assert.ok(Math.abs(state.introRect.right - state.planningRect.right) <= 1, `${viewport.width}px: .minion-options > .intro right edge aligns with #minion-planning`)
          assert.ok(Math.abs(state.mastheadRect.right - state.planningRect.right) <= 1, `${viewport.width}px: .masthead right edge aligns with #minion-planning`)
        }
      } finally {
        await page.close()
      }
    }

    assert.ok(
      measurements.get(720).heroMark.rect.width < measurements.get(1280).heroMark.rect.width,
      `720px stacked hero mark (${measurements.get(720).heroMark.rect.width}px) is strictly smaller than desktop (${measurements.get(1280).heroMark.rect.width}px)`,
    )
    assert.ok(
      measurements.get(390).heroMark.rect.width < measurements.get(1280).heroMark.rect.width,
      `mobile hero mark (${measurements.get(390).heroMark.rect.width}px) is strictly smaller than desktop (${measurements.get(1280).heroMark.rect.width}px)`,
    )
  })

  test('Absolute Power headline, limiter, relative Score label, live threshold edits, Highest Power sort, and confidence link have zero overflow at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-power-headline-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      // Load Stoic (fw=0) so L7 100sp shows both damage-limited and holding-limited cards and Power sort re-orders vs Score.
      const page = await cdp.openPage(`${server.origin}/?v=1&fw=0`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `power-headline search settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const cards = [...document.querySelectorAll('#generated-minion-options .generated-card')]
          const defaultIds = cards.map(el => el.getAttribute('data-candidate-id'))
          const firstCard = cards[0]
          const powerBar = firstCard?.querySelector('.power-headline-bar')
          const scoreRelative = firstCard?.querySelector('.army-score-relative')?.innerText?.trim() ?? ''
          const initialPowerText = powerBar?.innerText?.trim() ?? ''
          const initialTooltip = powerBar?.getAttribute('title') ?? ''
          const limiters = [...document.querySelectorAll('#generated-minion-options .power-headline-bar')].map(el => el.getAttribute('data-power-limiter'))
          const initialPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
          const powerBarOverflow = powerBar ? powerBar.scrollWidth - powerBar.clientWidth : -1

          // Switch Results order to Highest Power level.
          const orderSelect = document.querySelector('#results-order')
          if (orderSelect) {
            orderSelect.value = 'power'
            orderSelect.dispatchEvent(new Event('change', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const powerOrderCards = [...document.querySelectorAll('#generated-minion-options .generated-card')]
          const powerOrderIds = powerOrderCards.map(el => el.getAttribute('data-candidate-id'))
          const topPowerRankBadge = powerOrderCards[0]?.querySelector('.army-rank')?.innerText?.trim() ?? ''
          const orderBar = document.querySelector('.results-order-bar')
          const orderBarText = orderBar?.innerText?.trim() ?? ''
          const orderBarOverflow = orderBar ? orderBar.scrollWidth - orderBar.clientWidth : -1

          // Edit Rare and Hold thresholds in toolbar and verify card + opened AreaPowerDrawer stay synced.
          const rareInput = document.querySelector('input[name="power-rare-threshold"]')
          const holdInput = document.querySelector('input[name="power-hold-threshold"]')
          if (rareInput) {
            rareInput.value = '15'
            rareInput.dispatchEvent(new Event('input', { bubbles: true }))
          }
          if (holdInput) {
            holdInput.value = '60'
            holdInput.dispatchEvent(new Event('input', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const updatedTopCard = document.querySelector('#generated-minion-options .generated-card')
          const updatedPowerBar = updatedTopCard?.querySelector('.power-headline-bar')
          const updatedPowerText = updatedPowerBar?.innerText?.trim() ?? ''
          const updatedTooltip = updatedPowerBar?.getAttribute('title') ?? ''
          const cardDetails = updatedTopCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const drawer = updatedTopCard?.querySelector('.area-power-drawer')
          drawer?.querySelector('.area-power-summary')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const drawerText = drawer?.innerText ?? ''
          const drawerOverflow = drawer ? drawer.scrollWidth - drawer.clientWidth : -1
          const afterEditPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth

          // Click the low-medium confidence link and confirm #faq-area-power opens visibly with the monster DPS explanation.
          const confidenceLink = updatedPowerBar?.querySelector('.power-confidence-link')
          const confidenceHref = confidenceLink?.getAttribute('href') ?? ''
          confidenceLink?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const faqItem = document.getElementById('faq-area-power')
          const faqOpen = Boolean(faqItem?.open)
          const faqText = faqItem?.innerText ?? ''
          const afterLinkPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth

          return {
            cardCount: cards.length,
            defaultIds,
            powerOrderIds,
            topPowerRankBadge,
            scoreRelative,
            initialPowerText,
            initialTooltip,
            limiters,
            orderBarText,
            updatedPowerText,
            updatedTooltip,
            drawerText,
            confidenceHref,
            faqOpen,
            faqText,
            initialPageOverflow,
            powerBarOverflow,
            orderBarOverflow,
            drawerOverflow,
            afterEditPageOverflow,
            afterLinkPageOverflow,
          }
        })()`)

        assert.ok(state.cardCount >= 5, `${viewport.width}px: rendered ranked lineup cards`)
        assert.equal(state.scoreRelative, 'vs the best option for these inputs', `${viewport.width}px: Score carries relative subtitle`)
        assert.match(state.initialPowerText, /Power: area level \d+\+?/, `${viewport.width}px: Power headline visible on card`)
        assert.match(state.initialPowerText, /limited by (?:damage|holding|damage and holding)/, `${viewport.width}px: limiter visible on card`)
        assert.match(state.initialTooltip, /Rare ≤ 5s, default 5s/)
        assert.match(state.initialTooltip, /hold ≥ 30s, default 30s/)
        assert.match(state.initialTooltip, /Low-medium confidence: monster DPS assumption/)
        assert.ok(state.limiters.includes('damage') && state.limiters.includes('holding'), `${viewport.width}px: shows both damage-limited and holding-limited cards`)
        assert.notDeepEqual(state.powerOrderIds, state.defaultIds, `${viewport.width}px: Highest Power level genuinely re-orders Stoic L7 cards`)
        assert.match(state.topPowerRankBadge, /^#\d{2}/, `${viewport.width}px: preserves Score rank badge when Power-sorted`)
        assert.match(state.orderBarText, /Re-orders these top \d+ lineups by highest Power level/)
        assert.match(state.updatedTooltip, /Rare ≤ 15s, default 5s/)
        assert.match(state.updatedTooltip, /hold ≥ 60s, default 30s/)
        assert.match(state.drawerText, /Kills a Rare in under 15 s up to area level/)
        assert.match(state.drawerText, /Holds at least 60 s up to area level/)
        assert.equal(state.confidenceHref, '#faq-area-power', `${viewport.width}px: confidence link targets #faq-area-power`)
        assert.equal(state.faqOpen, true, `${viewport.width}px: clicking confidence link opens #faq-area-power`)
        assert.match(state.faqText, /Low-medium confidence monster DPS assumption/, `${viewport.width}px: #faq-area-power explains monster DPS assumption`)
        assert.doesNotMatch(state.initialPowerText, /;|can handle/i)
        assert.doesNotMatch(state.updatedPowerText, /;|can handle/i)
        assert.doesNotMatch(state.orderBarText, /;|can handle/i)
        assert.doesNotMatch(state.faqText, /;|can handle/i)
        assert.equal(state.initialPageOverflow, 0, `${viewport.width}px: zero initial horizontal page overflow`)
        assert.equal(state.powerBarOverflow, 0, `${viewport.width}px: zero overflow inside power-headline-bar`)
        assert.equal(state.orderBarOverflow, 0, `${viewport.width}px: zero overflow inside results-order-bar`)
        assert.equal(state.drawerOverflow, 0, `${viewport.width}px: zero overflow inside area-power-drawer`)
        assert.equal(state.afterEditPageOverflow, 0, `${viewport.width}px: zero horizontal page overflow after threshold edits`)
        assert.equal(state.afterLinkPageOverflow, 0, `${viewport.width}px: zero horizontal page overflow after jumping to #faq-area-power`)
      } finally {
        await page.close()
      }
    }
  })

  test('Infernalist ascendancy drawer, live re-rank, scored/unscored card display, asc share URL round-trip, and zero overflow work in real Chrome at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-asc-inf-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `initial default search settled at ${viewport.width}px`)
        const beforeDps = await cdp.evaluate(page.sessionId, `(() => {
          const val = document.querySelector('.generated-card .generated-stats dd strong')?.innerText?.trim() ?? ''
          return Number(val.replace(/,/g, '')) || 0
        })()`)
        assert.ok(beforeDps > 0, `${viewport.width}px: read initial Avg DPS`)

        // Choose Infernalist in Step 0, toggle Minion Damage, Minion Life, and Vassal of K'Tash, and Compare.
        await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="ascendancy-quick-infernalist"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const drawer = document.querySelector('.ascendancy-drawer')
          if (drawer) drawer.open = true
          document.querySelector('input[name="ascendancy-minion-damage"]')?.click()
          document.querySelector('input[name="ascendancy-minion-life"]')?.click()
          document.querySelector('input[name="ascendancy-vassal-of-ktash"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const compareBtn = Array.from(document.querySelectorAll('button[type="submit"]')).find(b => /Compare/i.test(b.innerText))
          compareBtn?.click()
        })()`)

        await cdp.until(page.sessionId, `location.search.includes('asc=inf.dmg.life.ktash') && (${searchSettled})`, `Infernalist re-rank settled at ${viewport.width}px`)

        const afterState = await cdp.evaluate(page.sessionId, `(async () => {
          const drawer = document.querySelector('.ascendancy-drawer')
          const firstCard = document.querySelector('.generated-card')
          const cardDetails = firstCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const val = firstCard?.querySelector('.generated-stats dd strong')?.innerText?.trim() ?? ''
          return {
            avgDps: Number(val.replace(/,/g, '')) || 0,
            summaryText: drawer?.querySelector('summary')?.innerText?.trim() ?? '',
            scoredText: firstCard?.querySelector('.ascendancy-detail')?.innerText?.trim() ?? '',
            unscoredText: firstCard?.querySelector('.ascendancy-unscored-detail')?.innerText?.trim() ?? '',
            urlSearch: location.search,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            drawerOverflow: drawer ? drawer.scrollWidth - drawer.clientWidth : -1,
          }
        })()`)

        assert.ok(afterState.avgDps > beforeDps, `${viewport.width}px: Infernalist +15% Minion Damage raises Avg DPS (${afterState.avgDps} > ${beforeDps})`)
        assert.match(afterState.summaryText, /Infernalist nodes · \+15% Dmg · \+12% Life · 1 unscored/)
        assert.match(afterState.scoredText, /Ascendancy: Infernalist: \+15% increased Minion Damage · \+12% increased Minion max Life/)
        assert.match(afterState.unscoredText, /Unscored Infernalist nodes: Vassal of K'Tash \(Demon Magus\)/)
        assert.match(afterState.urlSearch, /asc=inf\.dmg\.life\.ktash/)
        assert.equal(afterState.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow with Infernalist drawer open`)
        assert.equal(afterState.drawerOverflow, 0, `${viewport.width}px: zero internal overflow inside Infernalist drawer`)

        // Share URL round-trip on a fresh page restores Infernalist cleanly.
        const sharedPage = await cdp.openPage(`${server.origin}/${afterState.urlSearch}`, viewport)
        try {
          await cdp.until(sharedPage.sessionId, searchSettled, `shared asc URL settled at ${viewport.width}px`)
          const sharedState = await cdp.evaluate(sharedPage.sessionId, `(async () => {
            const drawer = document.querySelector('.ascendancy-drawer')
            if (drawer) drawer.open = true
            const firstCard = document.querySelector('.generated-card')
            const cardDetails = firstCard?.querySelector(':scope > details')
            if (cardDetails) cardDetails.open = true
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            return {
              ascValue: document.querySelector('select[name="ascendancy-class"]')?.value ?? '',
              dmgChecked: Boolean(document.querySelector('input[name="ascendancy-minion-damage"]')?.checked),
              lifeChecked: Boolean(document.querySelector('input[name="ascendancy-minion-life"]')?.checked),
              ktashChecked: Boolean(document.querySelector('input[name="ascendancy-vassal-of-ktash"]')?.checked),
              scoredText: firstCard?.querySelector('.ascendancy-detail')?.innerText?.trim() ?? '',
              unscoredText: firstCard?.querySelector('.ascendancy-unscored-detail')?.innerText?.trim() ?? '',
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.equal(sharedState.ascValue, 'infernalist')
          assert.equal(sharedState.dmgChecked, true)
          assert.equal(sharedState.lifeChecked, true)
          assert.equal(sharedState.ktashChecked, true)
          assert.match(sharedState.scoredText, /Infernalist: \+15% increased Minion Damage · \+12% increased Minion max Life/)
          assert.match(sharedState.unscoredText, /Vassal of K'Tash/)
          assert.equal(sharedState.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow on shared asc URL`)
        } finally {
          await sharedPage.close()
        }
      } finally {
        await page.close()
      }
    }
  })

  test('Lich ascendancy drawer, explicit uptime presets, Blackened Heart Max Mana, live re-rank, asc share URL round-trip, and zero overflow work in real Chrome at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-asc-lich-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `initial default search settled at ${viewport.width}px`)
        const beforeDps = await cdp.evaluate(page.sessionId, `(() => {
          const val = document.querySelector('.generated-card .generated-stats dd strong')?.innerText?.trim() ?? ''
          return Number(val.replace(/,/g, '')) || 0
        })()`)
        assert.ok(beforeDps > 0, `${viewport.width}px: read initial Avg DPS`)

        // Choose Lich in Step 0, toggle Necromantic Conduit (75% preset), Blackened Heart (1234 non-multiple-of-100 Mana), and Rupture the Soul, then Compare.
        const submitCheck = await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="ascendancy-quick-lich"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const drawer = document.querySelector('.ascendancy-drawer')
          if (drawer) drawer.open = true
          document.querySelector('input[name="ascendancy-necromantic-conduit"]')?.click()
          document.querySelector('input[name="ascendancy-blackened-heart"]')?.click()
          document.querySelector('input[name="ascendancy-rupture-the-soul"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          document.querySelector('button[name="ascendancy-nc-uptime-75"]')?.click()
          const manaInput = document.querySelector('input[name="ascendancy-max-mana"]')
          if (manaInput) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
            setter.call(manaInput, '1234')
            manaInput.dispatchEvent(new Event('input', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const form = document.querySelector('#minion-planning')
          let submitFired = false
          form?.addEventListener('submit', () => { submitFired = true }, { once: true })
          const manaValid = Boolean(manaInput?.checkValidity())
          const formValid = Boolean(form?.checkValidity())
          const compareBtn = Array.from(document.querySelectorAll('button[type="submit"]')).find(b => /Compare/i.test(b.innerText))
          compareBtn?.click()
          return { manaValid, formValid, submitFired }
        })()`)
        assert.equal(submitCheck.manaValid, true, `${viewport.width}px: 1234 Max Mana passes native input validity`)
        assert.equal(submitCheck.formValid, true, `${viewport.width}px: form passes native validity with 1234 Max Mana`)
        assert.equal(submitCheck.submitFired, true, `${viewport.width}px: clicking Compare fires native form submit with 1234 Max Mana`)

        await cdp.until(page.sessionId, `location.search.includes('asc=lich.nc.u75.bh.m1234.rts') && (${searchSettled})`, `Lich re-rank settled at ${viewport.width}px`)

        const afterState = await cdp.evaluate(page.sessionId, `(async () => {
          const drawer = document.querySelector('.ascendancy-drawer')
          const firstCard = document.querySelector('.generated-card')
          const cardDetails = firstCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const val = firstCard?.querySelector('.generated-stats dd strong')?.innerText?.trim() ?? ''
          return {
            avgDps: Number(val.replace(/,/g, '')) || 0,
            summaryText: drawer?.querySelector('summary')?.innerText?.trim() ?? '',
            readoutText: drawer?.querySelector('.ascendancy-readout')?.innerText?.trim() ?? '',
            scoredText: firstCard?.querySelector('.ascendancy-detail')?.innerText?.trim() ?? '',
            unscoredText: firstCard?.querySelector('.ascendancy-unscored-detail')?.innerText?.trim() ?? '',
            urlSearch: location.search,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            drawerOverflow: drawer ? drawer.scrollWidth - drawer.clientWidth : -1,
          }
        })()`)

        assert.ok(afterState.avgDps > beforeDps, `${viewport.width}px: Lich Unholy Might raises Avg DPS (${afterState.avgDps} > ${beforeDps})`)
        assert.match(afterState.summaryText, /Lich nodes · \+33\.3% Chaos \(75%\) · 1 unscored/)
        assert.match(afterState.readoutText, /\+48% magnitude → \+44\.4% Extra Chaos at 100% uptime/)
        assert.match(afterState.scoredText, /Ascendancy: Lich · Unholy Might \+33\.3% Extra Chaos \(75% uptime/)
        assert.match(afterState.unscoredText, /Unscored Lich nodes: Rupture the Soul/)
        assert.match(afterState.urlSearch, /asc=lich\.nc\.u75\.bh\.m1234\.rts/)
        assert.equal(afterState.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow with Lich drawer open`)
        assert.equal(afterState.drawerOverflow, 0, `${viewport.width}px: zero internal overflow inside Lich drawer`)

        // Share URL round-trip on a fresh page restores Lich cleanly.
        const sharedPage = await cdp.openPage(`${server.origin}/${afterState.urlSearch}`, viewport)
        try {
          await cdp.until(sharedPage.sessionId, searchSettled, `shared Lich asc URL settled at ${viewport.width}px`)
          const sharedState = await cdp.evaluate(sharedPage.sessionId, `(async () => {
            const drawer = document.querySelector('.ascendancy-drawer')
            if (drawer) drawer.open = true
            const firstCard = document.querySelector('.generated-card')
            const cardDetails = firstCard?.querySelector(':scope > details')
            if (cardDetails) cardDetails.open = true
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            return {
              ascValue: document.querySelector('select[name="ascendancy-class"]')?.value ?? '',
              ncChecked: Boolean(document.querySelector('input[name="ascendancy-necromantic-conduit"]')?.checked),
              bhChecked: Boolean(document.querySelector('input[name="ascendancy-blackened-heart"]')?.checked),
              rtsChecked: Boolean(document.querySelector('input[name="ascendancy-rupture-the-soul"]')?.checked),
              uptimeVal: document.querySelector('input[name="ascendancy-necromantic-conduit-uptime"]')?.value ?? '',
              manaVal: document.querySelector('input[name="ascendancy-max-mana"]')?.value ?? '',
              scoredText: firstCard?.querySelector('.ascendancy-detail')?.innerText?.trim() ?? '',
              unscoredText: firstCard?.querySelector('.ascendancy-unscored-detail')?.innerText?.trim() ?? '',
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.equal(sharedState.ascValue, 'lich')
          assert.equal(sharedState.ncChecked, true)
          assert.equal(sharedState.bhChecked, true)
          assert.equal(sharedState.rtsChecked, true)
          assert.equal(sharedState.uptimeVal, '75')
          assert.equal(sharedState.manaVal, '1234')
          assert.match(sharedState.scoredText, /Lich · Unholy Might \+33\.3% Extra Chaos \(75% uptime/)
          assert.match(sharedState.unscoredText, /Rupture the Soul/)
          assert.equal(sharedState.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow on shared Lich asc URL`)
        } finally {
          await sharedPage.close()
        }
      } finally {
        await page.close()
      }
    }
  })

  test('Support pool Exclude all, bare-lineup note, 2-support pick, nosup=all share URL round-trip, and zero overflow work in real Chrome at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-support-exclude-all-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `initial default search settled at ${viewport.width}px`)

        // Open Step 2 and Support pool, click Exclude all, and Compare.
        const excludeClickState = await cdp.evaluate(page.sessionId, `(async () => {
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          const pool = document.querySelector('.support-pool')
          if (pool) pool.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const selectAll = document.querySelector('button[name="support-pool-select-all"]')
          const excludeAll = document.querySelector('button[name="support-pool-exclude-all"]')
          const beforeDisabled = { selectAll: Boolean(selectAll?.disabled), excludeAll: Boolean(excludeAll?.disabled) }
          excludeAll?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const checkboxes = [...(pool?.querySelectorAll('input[type="checkbox"]') ?? [])]
          const afterDisabled = { selectAll: Boolean(selectAll?.disabled), excludeAll: Boolean(excludeAll?.disabled) }
          const compareBtn = Array.from(document.querySelectorAll('button[type="submit"]')).find(b => /Compare/i.test(b.innerText))
          compareBtn?.click()
          return {
            hasExcludeAll: Boolean(excludeAll),
            beforeDisabled,
            afterDisabled,
            totalBoxes: checkboxes.length,
            checkedBoxes: checkboxes.filter(cb => cb.checked).length,
            summaryText: pool?.querySelector('summary')?.innerText?.trim() ?? '',
            poolOverflow: pool ? pool.scrollWidth - pool.clientWidth : -1,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(excludeClickState.hasExcludeAll, true, `${viewport.width}px: Exclude all button renders`)
        assert.deepEqual(excludeClickState.beforeDisabled, { selectAll: true, excludeAll: false })
        assert.deepEqual(excludeClickState.afterDisabled, { selectAll: false, excludeAll: true })
        assert.equal(excludeClickState.totalBoxes, 42)
        assert.equal(excludeClickState.checkedBoxes, 0)
        assert.match(excludeClickState.summaryText, /0 of 42 supports · all excluded/)
        assert.equal(excludeClickState.poolOverflow, 0, `${viewport.width}px: zero overflow inside Support pool`)
        assert.equal(excludeClickState.pageOverflow, 0, `${viewport.width}px: zero page overflow after Exclude all`)

        await cdp.until(page.sessionId, `location.search === '?v=4&nosup=all' && (${searchSettled})`, `bare-lineup search settled at ${viewport.width}px`)

        const bareState = await cdp.evaluate(page.sessionId, `(() => {
          const cards = [...document.querySelectorAll('.generated-card')]
          const bareNote = [...document.querySelectorAll('.generated-limit')].map(el => el.innerText.trim()).find(t => t.includes('All supports are excluded.')) ?? ''
          const filledSupports = [...document.querySelectorAll('.generated-card .generated-supports li:not(.empty-support)')]
          return {
            cardCount: cards.length,
            bareNote,
            filledSupportCount: filledSupports.length,
            urlSearch: location.search,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.ok(bareState.cardCount > 0, `${viewport.width}px: bare search produces ranked cards`)
        assert.equal(bareState.bareNote, 'All supports are excluded. Lineups are ranked bare with no support gems.')
        assert.equal(bareState.filledSupportCount, 0, `${viewport.width}px: bare lineups have 0 filled support slots`)
        assert.equal(bareState.urlSearch, '?v=4&nosup=all')
        assert.equal(bareState.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow on bare results`)

        // Tick 2 supports and re-rank: Exclude all re-enables and bare note disappears.
        await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('input[name="support-cold-attunement"]')?.click()
          document.querySelector('input[name="support-rapid-casting-i"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const compareBtn = Array.from(document.querySelectorAll('button[type="submit"]')).find(b => /Compare/i.test(b.innerText))
          compareBtn?.click()
        })()`)
        await cdp.until(page.sessionId, `location.search.includes('nosup=') && !location.search.includes('nosup=all') && (${searchSettled})`, `2-support search settled at ${viewport.width}px`)

        const twoState = await cdp.evaluate(page.sessionId, `(() => {
          const pool = document.querySelector('.support-pool')
          const excludeAll = document.querySelector('button[name="support-pool-exclude-all"]')
          const bareNote = [...document.querySelectorAll('.generated-limit')].some(el => el.innerText.includes('All supports are excluded.'))
          const filledSupportNames = [...document.querySelectorAll('.generated-card .generated-supports li:not(.empty-support)')].map(el => el.textContent.trim())
          return {
            excludeAllDisabled: Boolean(excludeAll?.disabled),
            summaryText: pool?.querySelector('summary')?.innerText?.trim() ?? '',
            cardCount: document.querySelectorAll('.generated-card').length,
            bareNote,
            filledSupportNames,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(twoState.excludeAllDisabled, false)
        assert.match(twoState.summaryText, /2 of 42 supports · 40 excluded/)
        assert.ok(twoState.cardCount > 0)
        assert.equal(twoState.bareNote, false)
        assert.ok(twoState.filledSupportNames.length > 0, `${viewport.width}px: ticked supports appear in ranked cards`)
        assert.ok(twoState.filledSupportNames.every(name => name === 'Cold Attunement' || name === 'Rapid Casting I'), `${viewport.width}px: only ticked supports appear (${twoState.filledSupportNames.join(', ')})`)
        assert.equal(twoState.pageOverflow, 0)

        // Fresh page loaded with ?v=1&nosup=all restores all-excluded state cleanly and Select all restores all 35.
        const sharedPage = await cdp.openPage(`${server.origin}/?v=1&nosup=all`, viewport)
        try {
          await cdp.until(sharedPage.sessionId, searchSettled, `shared nosup=all URL settled at ${viewport.width}px`)
          const sharedState = await cdp.evaluate(sharedPage.sessionId, `(async () => {
            const step2 = document.querySelector('details[data-step="step2"]')
            if (step2) step2.open = true
            const pool = document.querySelector('.support-pool')
            if (pool) pool.open = true
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const checkboxes = [...(pool?.querySelectorAll('input[type="checkbox"]') ?? [])]
            const checkedBefore = checkboxes.filter(cb => cb.checked).length
            const excludeAllDisabled = Boolean(document.querySelector('button[name="support-pool-exclude-all"]')?.disabled)
            const bareNote = [...document.querySelectorAll('.generated-limit')].map(el => el.innerText.trim()).find(t => t.includes('All supports are excluded.')) ?? ''
            const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
            document.querySelector('button[name="support-pool-select-all"]')?.click()
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const afterSelectAllChecked = [...(pool?.querySelectorAll('input[type="checkbox"]') ?? [])].filter(cb => cb.checked).length
            return {
              checkedBefore,
              excludeAllDisabled,
              bareNote,
              overflow,
              afterSelectAllChecked,
            }
          })()`)
          assert.equal(sharedState.checkedBefore, 0)
          assert.equal(sharedState.excludeAllDisabled, true)
          assert.equal(sharedState.bareNote, 'All supports are excluded. Lineups are ranked bare with no support gems.')
          assert.equal(sharedState.overflow, 0, `${viewport.width}px: zero overflow on shared nosup=all URL`)
          assert.equal(sharedState.afterSelectAllChecked, 42)
        } finally {
          await sharedPage.close()
        }
      } finally {
        await page.close()
      }
    }
  })

  test('Card bar Priority chips, metric-aligned Sandbox First Freeze, and Sandbox Armour Break render with zero overflow across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-pos-2tcc-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `initial compare settled at ${viewport.width}px`)

        // Check Priority chip alignment across all 4 Priorities + zero overflow.
        for (const [objective, expectDur, expectCtrl] of [
          ['balanced', true, true],
          ['dps', false, false],
          ['dpsControl', false, true],
          ['defensive', true, true],
        ]) {
          await cdp.evaluate(page.sessionId, `(() => {
            const sel = document.querySelector('#army-objective')
            sel.value = ${JSON.stringify(objective)}
            sel.dispatchEvent(new Event('change', { bubbles: true }))
          })()`)
          const expectedObjParam = objective === 'balanced' ? null : objective
          await cdp.until(page.sessionId, `new URL(location.href).searchParams.get('obj') === ${JSON.stringify(expectedObjParam)} && (${searchSettled})`, `${objective} settled at ${viewport.width}px`)
          const state = await cdp.evaluate(page.sessionId, `(async () => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const card = document.querySelector('.generated-card')
            const cardRect = card.getBoundingClientRect()
            const chips = [...card.querySelectorAll('.generated-stats > div')].map(el => {
              const r = el.getBoundingClientRect()
              return {
                text: (el.querySelector('dd')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
                overflow: el.scrollWidth - el.clientWidth,
                insideCard: r.left >= cardRect.left - 1 && r.right <= cardRect.right + 1,
              }
            })
            return {
              chips,
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              cardOverflow: card.scrollWidth - card.clientWidth,
            }
          })()`)
          assert.equal(state.pageOverflow, 0, `${viewport.width}px ${objective}: zero horizontal page overflow`)
          assert.equal(state.cardOverflow, 0, `${viewport.width}px ${objective}: zero card overflow`)
          for (const chip of state.chips) {
            assert.equal(chip.overflow, 0, `${viewport.width}px ${objective}: chip "${chip.text}" has zero overflow`)
            assert.equal(chip.insideCard, true, `${viewport.width}px ${objective}: chip "${chip.text}" fits inside card`)
            assert.doesNotMatch(chip.text, /Safety|Protection|;/)
          }
          const chipTexts = state.chips.map(c => c.text)
          assert.equal(chipTexts.some(t => /\/100 Durability$/.test(t)), expectDur, `${viewport.width}px ${objective}: Durability chip presence`)
          assert.equal(chipTexts.some(t => /\/100 Control$/.test(t)), expectCtrl, `${viewport.width}px ${objective}: Control chip presence`)
        }

        // Check metric-aligned Sandbox First Freeze under Pack (multipleMobs), Boss (singleTarget), and Average (averageDps).
        for (const [metric, expectBoss, expectPack] of [
          ['multipleMobs', false, true],
          ['singleTarget', true, false],
          ['averageDps', true, true],
        ]) {
          await cdp.evaluate(page.sessionId, `(() => {
            const sel = document.querySelector('#army-ranking')
            sel.value = ${JSON.stringify(metric)}
            sel.dispatchEvent(new Event('change', { bubbles: true }))
          })()`)
          const expectedMetricParam = metric === 'averageDps' ? null : metric
          await cdp.until(page.sessionId, `new URL(location.href).searchParams.get('metric') === ${JSON.stringify(expectedMetricParam)} && (${searchSettled})`, `${metric} settled at ${viewport.width}px`)
          const sb = await cdp.evaluate(page.sessionId, `(async () => {
            document.querySelector('.generated-card button[name="load-into-sandbox"]')?.click()
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const box = document.querySelector('.custom-army-sandbox')
            return {
              bossText: box?.querySelector('.sandbox-first-freeze-boss')?.innerText?.replace(/\\s+/g, ' ').trim() ?? null,
              packText: box?.querySelector('.sandbox-first-freeze-pack')?.innerText?.replace(/\\s+/g, ' ').trim() ?? null,
              abPresent: Boolean(box?.querySelector('.sandbox-armour-break')),
              overflow: box ? box.scrollWidth - box.clientWidth : -1,
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.equal(Boolean(sb.bossText), expectBoss, `${viewport.width}px ${metric}: Boss First Freeze tile presence`)
          assert.equal(Boolean(sb.packText), expectPack, `${viewport.width}px ${metric}: Pack First Freeze tile presence`)
          if (expectBoss) assert.match(sb.bossText, /^Boss First Freeze ~[\d.]+s Same as #1$/)
          if (expectPack) assert.match(sb.packText, /^Pack First Freeze ~[\d.]+s Same as #1$/)
          assert.equal(sb.abPresent, false, `${viewport.width}px ${metric}: Armour Break omitted when absent`)
          assert.equal(sb.overflow, 0, `${viewport.width}px ${metric}: zero sandbox overflow`)
          assert.equal(sb.pageOverflow, 0, `${viewport.width}px ${metric}: zero page overflow with sandbox open`)
        }
      } finally {
        await page.close()
      }

      // Verify Sandbox Armour Break renders cleanly with zero overflow when Ravenous Swarm is loaded.
      const abPage = await cdp.openPage(`${server.origin}/?v=1&spirit=100&fw=0&lvl=9&sock=2&on=ravenous-swarm&pin=ravenous-swarm&obj=dps`, viewport)
      try {
        await cdp.until(abPage.sessionId, searchSettled, `Armour Break page settled at ${viewport.width}px`)
        const abState = await cdp.evaluate(abPage.sessionId, `(async () => {
          const cards = [...document.querySelectorAll('.generated-card')]
          const swarmCard = cards.find(c => c.innerText.includes('Ravenous Swarm')) ?? cards[0]
          swarmCard?.querySelector('button[name="load-into-sandbox"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const box = document.querySelector('.custom-army-sandbox')
          return {
            tileText: box?.querySelector('.sandbox-armour-break')?.innerText?.replace(/\\s+/g, ' ').trim() ?? '',
            detailText: box?.querySelector('.sandbox-armour-break-detail')?.innerText?.replace(/\\s+/g, ' ').trim() ?? '',
            overflow: box ? box.scrollWidth - box.clientWidth : -1,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.match(abState.tileText, /^Armour Break [\d.]+\/s/)
        assert.match(abState.detailText, /^Armour Break: [\d.]+\/s \(breaks \d+ Armour in [\d.]+ s\) · Rare\/Unique 1x rate · /)
        assert.doesNotMatch(abState.tileText, /;/)
        assert.doesNotMatch(abState.detailText, /;/)
        assert.equal(abState.overflow, 0, `${viewport.width}px: zero sandbox overflow with Armour Break`)
        assert.equal(abState.pageOverflow, 0, `${viewport.width}px: zero page overflow with Armour Break`)
      } finally {
        await abPage.close()
      }
    }
  })

  test('Super copy exports full Markdown reasoning alongside short Copy with zero overflow across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-pos-5s5p5-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]

    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `cards settled at ${viewport.width}px`)
        const report = await cdp.evaluate(page.sessionId, `(async () => {
          const writes = []
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async text => { writes.push(text) } },
          })
          const cards = [...document.querySelectorAll('.generated-card')]
          const first = cards[0]
          const actions = first.querySelector('.combination-actions')
          const copyBtn = first.querySelector('button[name="copy-combination"]')
          const superBtn = first.querySelector('button[name="super-copy-combination"]')
          const measureAllCards = () => cards.map((card, idx) => {
            const cRect = card.getBoundingClientRect()
            const act = card.querySelector('.combination-actions')
            const buttons = [...act.querySelectorAll('button')].map(btn => {
              const r = btn.getBoundingClientRect()
              return {
                name: btn.getAttribute('name'),
                insideCard: r.left >= cRect.left - 1 && r.right <= cRect.right + 1,
                width: r.width,
                height: r.height,
              }
            })
            return {
              idx,
              cardOverflow: card.scrollWidth - card.clientWidth,
              actionsOverflow: act.scrollWidth - act.clientWidth,
              buttons,
            }
          })
          const beforeCards = measureAllCards()
          const renderedScore = first.querySelector('.army-score strong')?.textContent?.trim() ?? ''
          const renderedDps = first.querySelector('.generated-stats strong')?.textContent?.trim() ?? ''
          const renderedPower = first.querySelector('.power-headline-main strong')?.textContent?.trim() ?? ''
          superBtn.click()
          await new Promise(resolve => setTimeout(resolve, 30))
          const superText = writes[writes.length - 1] ?? ''
          const superLabelAfter = superBtn.querySelector('.copy-label')?.textContent ?? ''
          const afterSuperCards = measureAllCards()
          const afterSuperPageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
          copyBtn.click()
          await new Promise(resolve => setTimeout(resolve, 30))
          const shortText = writes[writes.length - 1] ?? ''
          const afterCopyCards = measureAllCards()
          return {
            cardCount: cards.length,
            allCardsHaveBoth: cards.every(c => Boolean(c.querySelector('button[name="copy-combination"]')) && Boolean(c.querySelector('button[name="super-copy-combination"]'))),
            superAriaLabel: superBtn.getAttribute('aria-label'),
            superTitle: superBtn.getAttribute('title'),
            superLabelAfter,
            renderedScore,
            renderedDps,
            renderedPower,
            superText,
            shortText,
            beforeCards,
            afterSuperCards,
            afterCopyCards,
            afterSuperPageOverflow,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)

        assert.equal(report.allCardsHaveBoth, true, `${viewport.width}px: every card renders both Copy and Super copy`)
        assert.equal(report.superAriaLabel, 'Super copy full reasoning for combination 1')
        assert.match(report.superTitle, /Markdown.*inputs.*formulas.*assumptions.*sources/i)
        assert.equal(report.superLabelAfter, 'Super copied')
        assert.equal(report.afterSuperPageOverflow, 0, `${viewport.width}px: zero page overflow after Super copied feedback`)
        assert.equal(report.pageOverflow, 0, `${viewport.width}px: zero page horizontal overflow`)
        for (const [phase, list] of [['before', report.beforeCards], ['afterSuper', report.afterSuperCards], ['afterCopy', report.afterCopyCards]]) {
          for (const c of list) {
            assert.equal(c.cardOverflow, 0, `${viewport.width}px ${phase} card ${c.idx + 1}: zero card overflow`)
            assert.equal(c.actionsOverflow, 0, `${viewport.width}px ${phase} card ${c.idx + 1}: zero combination-actions overflow`)
            for (const btn of c.buttons) {
              assert.equal(btn.insideCard, true, `${viewport.width}px ${phase} card ${c.idx + 1}: button ${btn.name} fits inside card`)
            }
          }
        }
        assert.ok(report.renderedScore && report.superText.includes(`**Relative Score**: ${report.renderedScore} / 100`), `${viewport.width}px: Super copy matches rendered Score (${report.renderedScore})`)
        assert.ok(report.renderedDps && report.superText.includes(`Active DPS (Average DPS (Boss/pack average))**: ${report.renderedDps}`), `${viewport.width}px: Super copy matches rendered Avg DPS (${report.renderedDps})`)
        assert.ok(report.renderedPower && report.superText.includes(`**Absolute Power level**: ${report.renderedPower}`), `${viewport.width}px: Super copy matches rendered Power headline (${report.renderedPower})`)
        assert.match(report.superText, /^# Summoner of Exile — Lineup #1 \(/)
        assert.ok(report.superText.includes('## 1. Header & Inputs'))
        assert.ok(report.superText.includes('## 2. Result Summary'))
        assert.ok(report.superText.includes('## 3. Why It Beat Lineup #2'))
        assert.ok(report.superText.includes('## 4. Formulas With Numbers Filled In'))
        assert.ok(report.superText.includes('## 5. Assumptions, Evidence & Sources'))
        assert.match(report.superText, /site commit `[0-9a-zA-Z_-]+`/)
        assert.ok(report.superText.includes('pinned game patch `1.0.0.1`'))
        assert.ok(report.superText.includes('REFERENCES.md'))
        assert.doesNotMatch(report.superText, /;/, `${viewport.width}px: Super copy Markdown has zero semicolons`)
        assert.match(report.shortText, /^PoE2 minion combination #1 \(/, `${viewport.width}px: existing short Copy still works`)
      } finally {
        await page.close()
      }
    }
  })

  test('near-tie pills and preset rank stability badges render cleanly with zero overflow across 390/1279/1280/1607 px viewports (pos-5s5p.9)', async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-pos-5s5p9-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    const stabilitySettled = `(() => {
      const cards = document.querySelectorAll('.generated-card')
      const badges = document.querySelectorAll('.generated-card .stability-badge')
      return cards.length > 0 && badges.length === cards.length
    })()`

    for (const scenario of [
      { label: 'S1 L7/100', path: '/?v=3', expectNearTieOnSecond: false, expectTopBadge: 'Holds #1 across 5/5 presets', expectSecondBadge: null, expectNearTieTitle: null },
      { label: 'S2 mid L10/180 (Tier 4 campaign)', path: '/?v=1&spirit=180&lvl=10&supinv=4:inf', expectNearTieOnSecond: true, expectTopBadge: 'Holds #1 across 5/5 presets', expectSecondBadge: /^Rank depends on assumptions \(#6 under Level 7 Spectres · no Shock/, expectNearTieTitle: /Within .* pts of #1/ },
    ]) {
      for (const viewport of viewports) {
        const page = await cdp.openPage(`${server.origin}${scenario.path}`, viewport)
        try {
          await cdp.until(page.sessionId, searchSettled, `${scenario.label} cards settled at ${viewport.width}px`)
          await cdp.until(page.sessionId, stabilitySettled, `${scenario.label} stability badges settled at ${viewport.width}px`)
          const report = await cdp.evaluate(page.sessionId, `(async () => {
            const writes = []
            Object.defineProperty(navigator, 'clipboard', {
              configurable: true,
              value: { writeText: async text => { writes.push(text) } },
            })
            const cards = [...document.querySelectorAll('.generated-card')]
            // Expand #1 and #2 to inspect per-preset stability breakdown and zero overflow when expanded
            for (const card of cards.slice(0, 2)) {
              const details = card.querySelector(':scope > details')
              if (details && !details.open) details.open = true
            }
            const first = cards[0]
            const second = cards[1]
            const third = cards[2]
            const secondSuperBtn = second.querySelector('button[name="super-copy-combination"]')
            secondSuperBtn.click()
            await new Promise(resolve => setTimeout(resolve, 30))
            const superText = writes[writes.length - 1] ?? ''
            const cardChecks = cards.map((card, idx) => {
              const identity = card.querySelector('.army-identity')
              const breakdown = card.querySelector('.ranking-stability-detail')
              return {
                idx,
                cardOverflow: card.scrollWidth - card.clientWidth,
                identityOverflow: identity ? identity.scrollWidth - identity.clientWidth : 0,
                breakdownOverflow: breakdown ? breakdown.scrollWidth - breakdown.clientWidth : 0,
              }
            })
            return {
              cardCount: cards.length,
              topBadge: first.querySelector('.stability-badge')?.textContent?.trim() ?? '',
              topTitle: first.querySelector('.stability-badge')?.getAttribute('title') ?? '',
              secondBadge: second.querySelector('.stability-badge')?.textContent?.trim() ?? '',
              secondNearTie: second.querySelector('.near-tie-badge')?.textContent?.trim() ?? '',
              secondNearTieTitle: second.querySelector('.near-tie-badge')?.getAttribute('title') ?? '',
              thirdNearTie: third?.querySelector('.near-tie-badge')?.textContent?.trim() ?? '',
              firstBreakdownText: first.querySelector('.ranking-stability-detail')?.textContent?.trim() ?? '',
              firstPresetRows: first.querySelectorAll('.ranking-stability-presets li').length,
              faqScoreText: document.querySelector('#faq-score')?.textContent ?? '',
              superText,
              cardChecks,
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)

          assert.equal(report.pageOverflow, 0, `${scenario.label} ${viewport.width}px: zero page overflow`)
          assert.equal(report.topBadge, scenario.expectTopBadge, `${scenario.label} ${viewport.width}px: top badge`)
          assert.match(report.topTitle, /not a probability of survival or in-game accuracy/)
          assert.doesNotMatch(report.topTitle, /;/)
          assert.equal(report.firstPresetRows, 5, `${scenario.label} ${viewport.width}px: 5 distinct presets listed`)
          assert.match(report.firstBreakdownText, /Near-tie band for this search:/)
          assert.match(report.firstBreakdownText, /not a probability of survival or in-game accuracy/)
          assert.match(report.faqScoreText, /About as good as #1/)
          assert.match(report.faqScoreText, /derived near-tie band/)
          assert.ok(report.superText.includes('**Preset rank stability**:'), `${scenario.label} ${viewport.width}px: Super copy includes preset stability`)
          assert.doesNotMatch(report.superText, /;/, `${scenario.label} ${viewport.width}px: Super copy has zero semicolons`)
          if (scenario.expectNearTieOnSecond) {
            assert.equal(report.secondNearTie, 'About as good as #1', `${scenario.label} ${viewport.width}px: #2 shows near-tie pill`)
            assert.match(report.secondNearTieTitle, scenario.expectNearTieTitle)
            if (scenario.expectSecondBadge) assert.match(report.secondBadge, scenario.expectSecondBadge, `${scenario.label} ${viewport.width}px: #2 shows Rank depends on assumptions badge`)
            assert.equal(report.thirdNearTie, '', `${scenario.label} ${viewport.width}px: #3 has no near-tie pill`)
            assert.ok(report.superText.includes('**Near-tie verdict**: About as good as #1'))
          } else {
            assert.equal(report.secondNearTie, '', `${scenario.label} ${viewport.width}px: #2 has no near-tie pill`)
          }
          for (const check of report.cardChecks) {
            assert.equal(check.cardOverflow, 0, `${scenario.label} ${viewport.width}px card ${check.idx + 1}: zero card overflow`)
            assert.equal(check.identityOverflow, 0, `${scenario.label} ${viewport.width}px card ${check.idx + 1}: zero army-identity overflow`)
            assert.equal(check.breakdownOverflow, 0, `${scenario.label} ${viewport.width}px card ${check.idx + 1}: zero breakdown overflow`)
          }
        } finally {
          await page.close()
        }
      }
    }
  })

  test('Map modifiers drawer, T4 presets, mmods share URL, AreaPowerDrawer multipliers, Clear, and zero overflow work in real Chrome at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-mmods-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/?v=1&mmods=ele:40,life:30,ail:79,crit:30,dmg:24,spd:15,extra:24`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `mmods search settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const drawer = document.querySelector('.map-mods-drawer')
          const summaryBefore = drawer?.querySelector('summary')?.innerText?.trim() ?? ''
          if (drawer) drawer.open = true
          const firstCard = document.querySelector('.generated-card')
          const cardDetails = firstCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          const areaDrawer = firstCard?.querySelector('.area-power-drawer')
          const areaSummary = areaDrawer?.querySelector('summary')?.innerText?.trim() ?? ''
          if (areaDrawer) areaDrawer.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const detailText = firstCard?.querySelector('.map-mods-detail')?.innerText?.trim() ?? ''
          const areaBanner = firstCard?.querySelector('.area-power-map-banner')?.innerText?.trim() ?? ''
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            drawerOverflow: drawer ? drawer.scrollWidth - drawer.clientWidth : -1,
            areaOverflow: areaDrawer ? areaDrawer.scrollWidth - areaDrawer.clientWidth : -1,
            summaryBefore,
            detailText,
            areaSummary,
            areaBanner,
            eleVal: document.querySelector('input[name="map-mod-ele-res"]')?.value ?? '',
            lifeVal: document.querySelector('input[name="map-mod-life"]')?.value ?? '',
            ailVal: document.querySelector('input[name="map-mod-ailment"]')?.value ?? '',
            critVal: document.querySelector('input[name="map-mod-crit-red"]')?.value ?? '',
            dmgVal: document.querySelector('input[name="map-mod-dmg"]')?.value ?? '',
            spdVal: document.querySelector('input[name="map-mod-speed"]')?.value ?? '',
            extraVal: document.querySelector('input[name="map-mod-extra-dmg"]')?.value ?? '',
            urlSearch: location.search,
          }
        })()`)
        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow with Map modifiers and Area Power drawers open`)
        assert.equal(state.drawerOverflow, 0, `${viewport.width}px: zero internal overflow inside Map modifiers drawer`)
        assert.equal(state.areaOverflow, 0, `${viewport.width}px: zero internal overflow inside AreaPowerDrawer`)
        assert.match(state.summaryBefore, /Map modifiers \(optional\) · 7 active · \+40% Ele Res/)
        assert.match(state.detailText, /Map modifiers: \+40% Ele Res · \+30% Life · \+79% Ailment Threshold · 30% less Extra Crit/)
        assert.match(state.areaSummary, /Map mods: Life ×1\.3 · Incoming DPS ×1\.8/)
        assert.match(state.areaBanner, /Active map modifiers: \+40% Ele Res/)
        assert.equal(state.eleVal, '40')
        assert.equal(state.lifeVal, '30')
        assert.equal(state.ailVal, '79')
        assert.equal(state.critVal, '30')
        assert.equal(state.dmgVal, '24')
        assert.equal(state.spdVal, '15')
        assert.equal(state.extraVal, '24')
        assert.match(state.urlSearch, /mmods=ele:40,life:30,ail:79,crit:30,dmg:24,spd:15,extra:24/)

        // Clear map mods, click a preset, and confirm zero overflow throughout.
        const cleared = await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="clear-map-mods"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const afterClearSummary = document.querySelector('.map-mods-drawer summary')?.innerText?.trim() ?? ''
          const afterClearEle = document.querySelector('input[name="map-mod-ele-res"]')?.value ?? ''
          document.querySelector('button[name="map-mod-preset-rippy-t15"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return {
            afterClearSummary,
            afterClearEle,
            rippyDmg: document.querySelector('input[name="map-mod-dmg"]')?.value ?? '',
            rippySpd: document.querySelector('input[name="map-mod-speed"]')?.value ?? '',
            rippyExtra: document.querySelector('input[name="map-mod-extra-dmg"]')?.value ?? '',
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(cleared.afterClearSummary, 'Map modifiers (optional)')
        assert.equal(cleared.afterClearEle, '')
        assert.equal(cleared.rippyDmg, '24')
        assert.equal(cleared.rippySpd, '15')
        assert.equal(cleared.rippyExtra, '24')
        assert.equal(cleared.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow after Clear and Rippy T15 preset`)
      } finally {
        await page.close()
      }
    }
  })

  test('Endgame boss preset drawer, boss share URL, BossEncounterBar, AreaPowerDrawer boss panel, Clear, and zero overflow work in real Chrome at 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-boss-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/?v=1&boss=arbiter-of-ash&mmods=ele:40,life:30`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `boss preset search settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(async () => {
          const drawer = document.querySelector('.boss-preset-drawer')
          const summaryBefore = drawer?.querySelector('summary')?.innerText?.trim() ?? ''
          if (drawer) drawer.open = true
          const firstCard = document.querySelector('.generated-card')
          const cardDetails = firstCard?.querySelector(':scope > details')
          if (cardDetails) cardDetails.open = true
          const areaDrawer = firstCard?.querySelector('.area-power-drawer')
          const areaSummary = areaDrawer?.querySelector('summary')?.innerText?.trim() ?? ''
          if (areaDrawer) areaDrawer.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const bossBar = firstCard?.querySelector('.boss-encounter-bar')?.innerText?.trim() ?? ''
          const bossPanel = firstCard?.querySelector('.area-power-boss-panel')?.innerText?.trim() ?? ''
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            drawerOverflow: drawer ? drawer.scrollWidth - drawer.clientWidth : -1,
            areaOverflow: areaDrawer ? areaDrawer.scrollWidth - areaDrawer.clientWidth : -1,
            summaryBefore,
            selectVal: document.querySelector('select[name="boss-preset"]')?.value ?? '',
            bossBar,
            areaSummary,
            bossPanel,
            urlSearch: location.search,
          }
        })()`)
        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal page overflow with Endgame boss preset and Area Power drawers open`)
        assert.equal(state.drawerOverflow, 0, `${viewport.width}px: zero internal overflow inside Endgame boss preset drawer`)
        assert.equal(state.areaOverflow, 0, `${viewport.width}px: zero internal overflow inside AreaPowerDrawer with boss panel`)
        assert.match(state.summaryBefore, /Endgame boss preset \(optional\) · Arbiter of Ash · L82/)
        assert.equal(state.selectVal, 'arbiter-of-ash')
        assert.match(state.bossBar, /The Arbiter of Ash \(L82\)/)
        assert.match(state.bossBar, /Boss hold /)
        assert.match(state.areaSummary, /Arbiter of Ash · L82/)
        assert.match(state.bossPanel, /Endgame boss encounter: The Arbiter of Ash \(L82\)/)
        assert.match(state.urlSearch, /boss=arbiter-of-ash/)

        // Clear boss preset, select Olroth, and confirm zero overflow throughout.
        const switched = await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="clear-boss-preset"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const afterClearSummary = document.querySelector('.boss-preset-drawer summary')?.innerText?.trim() ?? ''
          const select = document.querySelector('select[name="boss-preset"]')
          if (select) {
            select.value = 'olroth'
            select.dispatchEvent(new Event('change', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return {
            afterClearSummary,
            olrothSummary: document.querySelector('.boss-preset-drawer summary')?.innerText?.trim() ?? '',
            olrothPreview: document.querySelector('[data-boss-preset-preview="olroth"]')?.innerText?.trim() ?? '',
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(switched.afterClearSummary, 'Endgame boss preset (optional)')
        assert.match(switched.olrothSummary, /Olroth · L82/)
        assert.match(switched.olrothPreview, /9,675/)
        assert.equal(switched.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow after Clear and Olroth selection`)
      } finally {
        await page.close()
      }
    }
  })

  test('High effective gem levels (Lv 26 and Lv 40) render Spirit drops, 7-Swarm cap, and zero overflow across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-high-gem-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    const scenarios = [
      {
        label: 'Lv 26 (20 + 6)',
        query: '?v=1&spirit=300&lvl=20&bonus=6&wfollow=0&wsceptre=20',
        expectedMageLevel: 'Lv 26 auto',
        expectedMageSpirit: /37 Spirit/,
        expectedWarriorText: 'Sceptre Lv 20',
        expectedWarriorEff: '26',
      },
      {
        label: 'Lv 40 (20 + 20)',
        query: '?v=1&spirit=300&lvl=20&bonus=20&on=ravenous-swarm',
        expectedMageLevel: 'Lv 40 auto',
        expectedMageSpirit: /35 Spirit/,
        expectedSwarmLevel: 'Lv 40 auto',
      },
    ]
    for (const scenario of scenarios) {
      for (const viewport of viewports) {
        const page = await cdp.openPage(`${server.origin}/${scenario.query}`, viewport)
        try {
          await cdp.until(page.sessionId, searchSettled, `${scenario.label} search settled at ${viewport.width}px`)
          const state = await cdp.evaluate(page.sessionId, `(async () => {
            const step2 = document.querySelector('#step-options')?.closest('details')
            if (step2) step2.open = true
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const mageReadout = document.querySelector('[data-level-control="frost-mage"] .minion-level-readout')
            const warriorReadout = document.querySelector('[data-level-control="warrior"] .minion-level-readout')
            const swarmReadout = document.querySelector('[data-level-control="ravenous-swarm"] .minion-level-readout')
            const mageRow = document.querySelector('input[name="frost-mage-presence"]')?.closest('.minion-pool-row')
            const swarmRow = document.querySelector('input[name="ravenous-swarm-presence"]')?.closest('.minion-pool-row')
            return {
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              cardCount: document.querySelectorAll('.generated-card').length,
              gemMaxAttr: document.querySelector('input[name="effective-level"]')?.getAttribute('max') ?? '',
              mageLevel: mageReadout?.innerText?.replace(/\\s+/g, ' ').trim() ?? '',
              mageRowText: mageRow?.innerText?.trim() ?? '',
              warriorText: warriorReadout?.innerText?.replace(/\\s+/g, ' ').trim() ?? '',
              warriorEff: warriorReadout?.dataset?.level ?? '',
              swarmLevel: swarmReadout?.innerText?.replace(/\\s+/g, ' ').trim() ?? '',
              swarmRowText: swarmRow?.innerText?.trim() ?? '',
            }
          })()`)
          assert.equal(state.pageOverflow, 0, `${scenario.label} @ ${viewport.width}px: zero horizontal overflow`)
          assert.ok(state.cardCount > 0, `${scenario.label} @ ${viewport.width}px: renders ranked cards`)
          assert.equal(state.gemMaxAttr, '20', `${scenario.label} @ ${viewport.width}px: common engraving max stays 20`)
          assert.equal(state.mageLevel, scenario.expectedMageLevel)
          assert.match(state.mageRowText, scenario.expectedMageSpirit)
          if (scenario.expectedWarriorText) {
            assert.equal(state.warriorText, scenario.expectedWarriorText)
            assert.equal(state.warriorEff, scenario.expectedWarriorEff)
          }
          if (scenario.expectedSwarmLevel) {
            assert.equal(state.swarmLevel, scenario.expectedSwarmLevel)
            assert.match(state.swarmRowText, /7 swarms/)
          }
        } finally {
          await page.close()
        }
      }
    }
  })

  test('Skill gems by level pre-shows blank Lv 1-5 rows by default without changing results or share URL, supports remove/Add level/Clear, and has zero overflow across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-skill-gem-default-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(join(directory, 'chrome'))

    for (const viewport of [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `default skill gem pre-shown page settled at ${viewport.width}px`)
        const initial = await cdp.evaluate(page.sessionId, `(async () => {
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const fieldset = document.querySelector('#skill-gems-by-level')
          const readCards = () => [...document.querySelectorAll('.generated-card')].map(card => ({
            id: card.dataset.candidateId ?? '',
            score: card.dataset.score ?? '',
            title: card.querySelector('h4.army-mix')?.innerText?.trim() ?? '',
          }))
          const rows = [...document.querySelectorAll('#skill-gems-by-level [data-skill-level]')].map(el => {
            const input = el.querySelector('input')
            const dec = el.querySelector('button[name$="-decrease"]')
            const inc = el.querySelector('button[name$="-increase"]')
            const unlim = el.querySelector('button.support-inventory-unlimited')
            const label = el.querySelector('.support-inventory-label')
            const actions = el.querySelector('.skill-inventory-row-actions')
            const rect = el.getBoundingClientRect()
            const labelRect = label?.getBoundingClientRect()
            const actionsRect = actions?.getBoundingClientRect()
            return {
              level: Number(el.dataset.skillLevel),
              value: input?.value ?? '',
              placeholder: input?.placeholder ?? '',
              isSet: el.classList.contains('is-set'),
              isUnlimited: el.classList.contains('is-unlimited'),
              decDisabled: Boolean(dec?.disabled),
              incDisabled: Boolean(inc?.disabled),
              unlimPressed: unlim?.getAttribute('aria-pressed') ?? '',
              width: Math.round(rect.width),
              height: Math.round(rect.height),
              overflow: el.scrollWidth - el.clientWidth,
              headOverlap: Boolean(labelRect && actionsRect && labelRect.right > actionsRect.left + 1),
            }
          })
          const firstSkillRow = document.querySelector('#skill-gems-by-level [data-skill-level="1"]')
          const firstSupportRow = document.querySelector('#support-gems-by-level [data-support-level="1"]')
          const supportRect = firstSupportRow?.getBoundingClientRect()
          const styleProbe = row => {
            if (!row) return null
            const label = row.querySelector('.support-inventory-label')
            const stepper = row.querySelector('.support-inventory-stepper')
            const unlim = row.querySelector('.support-inventory-unlimited')
            const rowStyle = getComputedStyle(row)
            const labelStyle = label ? getComputedStyle(label) : null
            const stepperStyle = stepper ? getComputedStyle(stepper) : null
            const unlimStyle = unlim ? getComputedStyle(unlim) : null
            return {
              rowBg: rowStyle.backgroundColor,
              rowBorder: rowStyle.borderTopColor,
              labelFontSize: labelStyle?.fontSize ?? '',
              labelFontWeight: labelStyle?.fontWeight ?? '',
              stepperRadius: stepperStyle?.borderRadius ?? '',
              stepperBorder: stepperStyle?.borderTopColor ?? '',
              unlimFontSize: unlimStyle?.fontSize ?? '',
              unlimRadius: unlimStyle?.borderRadius ?? '',
            }
          }
          const addSelect = document.querySelector('select[name="skill-level-add-select"]')
          const addOptions = addSelect ? [...addSelect.options].map(o => Number(o.value)) : []
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            fieldsetOverflow: fieldset ? fieldset.scrollWidth - fieldset.clientWidth : -1,
            fieldsetText: fieldset?.innerText ?? '',
            rows,
            skillCardStyle: styleProbe(firstSkillRow),
            supportCardStyle: styleProbe(firstSupportRow),
            supportCardSize: supportRect ? { width: Math.round(supportRect.width), height: Math.round(supportRect.height) } : { width: 0, height: 0 },
            addValue: addSelect?.value ?? '',
            addOptions,
            hasClearBtn: Boolean(document.querySelector('button[name="clear-skill-inventory"]')),
            hasSidebarLink: Boolean(document.querySelector('button[name="sidebar-open-skill-inventory"]')),
            urlSearch: location.search,
            cards: readCards(),
          }
        })()`)

        assert.equal(initial.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow on default page with Lv 1–5 pre-shown`)
        assert.equal(initial.fieldsetOverflow, 0, `${viewport.width}px: zero fieldset overflow on default page`)
        assert.deepEqual(initial.rows.map(r => r.level), [1, 2, 3, 4, 5], `${viewport.width}px: Lv 1–5 pre-shown by default`)
        assert.ok(initial.cards.length > 0, `${viewport.width}px: default comparison renders nonempty ranked cards`)
        for (const card of initial.cards) {
          assert.ok(card.id.length > 0, `${viewport.width}px: card has nonempty candidateId`)
          assert.ok(card.score.length > 0 && Number.isFinite(Number(card.score)), `${viewport.width}px: card has numeric score`)
          assert.ok(card.title.length > 0, `${viewport.width}px: card has nonempty h4.army-mix title`)
        }
        assert.ok(initial.supportCardSize.width > 0 && initial.supportCardSize.height > 0, `${viewport.width}px: Support card has measurable visible box (${initial.supportCardSize.width}x${initial.supportCardSize.height})`)
        assert.deepEqual(initial.skillCardStyle, initial.supportCardStyle, `${viewport.width}px: blank Skill card shares label, stepper, Unlimited, and surface styling with blank Support card`)
        for (const row of initial.rows) {
          assert.equal(row.value, '', `${viewport.width}px: Lv ${row.level} starts blank`)
          assert.equal(row.placeholder, '—', `${viewport.width}px: Lv ${row.level} uses em-dash placeholder`)
          assert.equal(row.isSet, false, `${viewport.width}px: blank Lv ${row.level} has no is-set class`)
          assert.equal(row.isUnlimited, false, `${viewport.width}px: blank Lv ${row.level} has no is-unlimited class`)
          assert.equal(row.decDisabled, true, `${viewport.width}px: blank Lv ${row.level} decrease is disabled`)
          assert.equal(row.incDisabled, false, `${viewport.width}px: blank Lv ${row.level} increase is enabled`)
          assert.equal(row.unlimPressed, 'false', `${viewport.width}px: blank Lv ${row.level} Unlimited is unpressed`)
          assert.ok(row.width > 0 && row.height > 0, `${viewport.width}px: blank Lv ${row.level} has measurable visible box (${row.width}x${row.height})`)
          assert.equal(row.overflow, 0, `${viewport.width}px: blank Lv ${row.level} has zero overflow`)
          assert.equal(row.headOverlap, false, `${viewport.width}px: blank Lv ${row.level} header has no label/actions overlap`)
        }
        assert.equal(initial.addValue, '6', `${viewport.width}px: Add level defaults to Lv 6`)
        assert.deepEqual(initial.addOptions, [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
        assert.equal(initial.hasClearBtn, false, `${viewport.width}px: Clear button hidden while all defaults are blank`)
        assert.equal(initial.hasSidebarLink, false, `${viewport.width}px: sidebar Skill gems link hidden while blank`)
        assert.equal(initial.urlSearch, '', `${viewport.width}px: share URL omits skinv while blank`)
        assert.match(initial.fieldsetText, /Optional uncut skill gems you own \(Lv 1–Lv 20\)\. Blank uses Gem level above\./)
        assert.doesNotMatch(initial.fieldsetText, /Using owned skill gems|;/)

        // Interactive checks: set Lv 3 via +, remove Lv 1 (focus shifts to Lv 2 remove), add Lv 6, Compare -> skinv, then Clear + Compare -> defaults restored & skinv stripped.
        const interaction = await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="skill-level-3-increase"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const lv3Set = document.querySelector('#skill-gems-by-level [data-skill-level="3"]')?.classList.contains('is-set') ?? false
          const lv3Val = document.querySelector('input[name="skill-level-3"]')?.value ?? ''
          document.querySelector('button[name="skill-level-1-remove"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const focusedAfterRemove = document.activeElement?.getAttribute?.('name') ?? ''
          const addOptionsAfterRemove = [...document.querySelector('select[name="skill-level-add-select"]').options].map(o => Number(o.value))
          document.querySelector('button[name="skill-level-add"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const levelsAfterAdd = [...document.querySelectorAll('#skill-gems-by-level [data-skill-level]')].map(el => Number(el.dataset.skillLevel))
          const overflowWithExtra = document.documentElement.scrollWidth - document.documentElement.clientWidth
          document.querySelector('button[type="submit"][form="minion-planning"]:not([name])')?.click()
          return { lv3Set, lv3Val, focusedAfterRemove, addOptionsAfterRemove, levelsAfterAdd, overflowWithExtra }
        })()`)
        await cdp.until(page.sessionId, `location.search.includes('skinv=3x1,6x1') && (${searchSettled})`, `skill gem active compare settled at ${viewport.width}px`)
        const activeState = await cdp.evaluate(page.sessionId, `({
          urlSearch: location.search,
          cards: [...document.querySelectorAll('.generated-card')].map(card => ({
            id: card.dataset.candidateId ?? '',
            score: card.dataset.score ?? '',
            title: card.querySelector('h4.army-mix')?.innerText?.trim() ?? '',
          })),
        })`)

        assert.equal(interaction.lv3Set, true, `${viewport.width}px: clicking + marks Lv 3 is-set`)
        assert.equal(interaction.lv3Val, '1', `${viewport.width}px: clicking + sets Lv 3 to 1`)
        assert.equal(interaction.focusedAfterRemove, 'skill-level-2-remove', `${viewport.width}px: removing Lv 1 moves focus to Lv 2 remove button`)
        assert.equal(interaction.addOptionsAfterRemove[0], 1, `${viewport.width}px: removed Lv 1 returns to Add level dropdown`)
        assert.deepEqual(interaction.levelsAfterAdd, [2, 3, 4, 5, 6], `${viewport.width}px: Add level adds Lv 6 alongside remaining defaults`)
        assert.equal(interaction.overflowWithExtra, 0, `${viewport.width}px: zero horizontal overflow after adding Lv 6`)
        assert.match(activeState.urlSearch, /skinv=3x1,6x1/, `${viewport.width}px: Compare writes skinv=3x1,6x1`)
        assert.ok(activeState.cards.length > 0, `${viewport.width}px: active skinv comparison renders nonempty cards`)
        for (const card of activeState.cards) {
          assert.ok(card.id.length > 0, `${viewport.width}px: active card has nonempty candidateId`)
          assert.ok(card.score.length > 0 && Number.isFinite(Number(card.score)), `${viewport.width}px: active card has numeric score`)
          assert.ok(card.title.length > 0, `${viewport.width}px: active card has nonempty h4.army-mix title`)
        }
        assert.notDeepEqual(activeState.cards, initial.cards, `${viewport.width}px: activating skinv=3x1,6x1 genuinely changes ranked cards from blank default`)

        await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="clear-skill-inventory"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          document.querySelector('button[type="submit"][form="minion-planning"]:not([name])')?.click()
        })()`)
        await cdp.until(page.sessionId, `location.search === '' && (${searchSettled})`, `skill gem clear compare settled at ${viewport.width}px`)
        const cleared = await cdp.evaluate(page.sessionId, `(() => {
          const rows = [...document.querySelectorAll('#skill-gems-by-level [data-skill-level]')].map(el => ({
            level: Number(el.dataset.skillLevel),
            value: el.querySelector('input')?.value ?? '',
            isSet: el.classList.contains('is-set'),
          }))
          return {
            rows,
            addValue: document.querySelector('select[name="skill-level-add-select"]')?.value ?? '',
            hasClearBtn: Boolean(document.querySelector('button[name="clear-skill-inventory"]')),
            urlSearch: location.search,
            cards: [...document.querySelectorAll('.generated-card')].map(card => ({
              id: card.dataset.candidateId ?? '',
              score: card.dataset.score ?? '',
              title: card.querySelector('h4.army-mix')?.innerText?.trim() ?? '',
            })),
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.deepEqual(cleared.rows, [1, 2, 3, 4, 5].map(level => ({ level, value: '', isSet: false })), `${viewport.width}px: Clear restores default Lv 1–5 blank rows`)
        assert.equal(cleared.addValue, '6', `${viewport.width}px: Clear resets Add level dropdown to Lv 6`)
        assert.equal(cleared.hasClearBtn, false, `${viewport.width}px: Clear button hides after restoring defaults`)
        assert.equal(cleared.urlSearch, '', `${viewport.width}px: Clear + Compare strips skinv from share URL`)
        assert.deepEqual(cleared.cards, initial.cards, `${viewport.width}px: Cleared blank rows reproduce identical ranked candidate IDs, scores, and h4.army-mix titles`)
        assert.equal(cleared.pageOverflow, 0, `${viewport.width}px: zero overflow after Clear`)
      } finally {
        await page.close()
      }
    }
  })

  test('Step 2 shows eight available Spectre bind locations without overflow or errors at 390, 1279, 1280 and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-spectre-bind-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(directory)
    const labels = research.planning_catalog.skills.filter(skill => skill.species !== null && !skill.disabled_reason)
      .map(skill => [skill.id, formatSpectreBindLocation(skill.bind_location)])
    assert.equal(labels.length, 8)

    for (const width of [390, 1279, 1280, 1607]) {
      const page = await cdp.openPage(`${server.origin}/`, { width, height: 900, mobile: width === 390 }, { trackErrors: true })
      try {
        await cdp.until(page.sessionId, searchSettled, `initial search at ${width}px`)
        const report = await cdp.evaluate(page.sessionId, `(async () => {
          const step = document.querySelector('[data-step="step2"]')
          step.open = true
          const pool = step.querySelector('.minion-pool')
          pool.open = true
          const legend = pool.querySelector('.spectre-legend')
          await document.fonts.ready
          const headingHeight = step.querySelector('.step-heading').offsetHeight
          window.scrollBy({ top: legend.getBoundingClientRect().top - headingHeight - 12, behavior: 'instant' })
          const fieldset = legend.closest('fieldset')
          const labels = [...document.querySelectorAll('.spectre-bind-location')]
          const overflow = element => element.scrollWidth - element.clientWidth
          return {
            labels: labels.map(label => [label.dataset.bindLocation, label.innerText]),
            hiddenRow: pool.querySelector('[name="powered-zealot-presence"]') !== null,
            stepNotice: step.innerText.includes('Powered Zealot is hidden while we fix its Spark damage model.'),
            assumptionsNotice: document.querySelector('.assumptions-panel').innerText.includes('Powered Zealot is hidden while we fix its Spark damage model.'),
            layout: labels.map(label => {
              const badge = label.previousElementSibling
              const row = label.closest('.minion-pool-row')
              return label.checkVisibility() && fieldset.contains(row) && badge?.matches('.minion-cost-badge')
                && label.getBoundingClientRect().top >= badge.getBoundingClientRect().bottom
                && overflow(label) === 0 && overflow(row) === 0
            }),
            overflow: [document.documentElement, pool, fieldset].map(overflow),
            query: location.search,
            top: Math.floor(legend.getBoundingClientRect().top + scrollY - 6),
            bottom: Math.ceil(labels.at(-1).closest('.minion-pool-row').getBoundingClientRect().bottom + scrollY + 6),
          }
        })()`)
        assert.equal(report.hiddenRow, false, `${width}px: Powered Zealot has no pool row`)
        assert.ok(report.stepNotice && report.assumptionsNotice, `${width}px: Step 2 and Assumptions explain the omission`)
        assert.deepEqual(report.labels, labels, `${width}px: sourced labels, in catalog order`)
        assert.ok(report.layout.every(Boolean), `${width}px: labels are visible and fit below their Spirit badges`)
        assert.deepEqual(report.overflow, [0, 0, 0], `${width}px: page, Minion pool, and Spectre fieldset fit`)
        assert.equal(report.query, '', `${width}px: default URL`)
        assert.deepEqual(page.consoleErrors, [], `${width}px: no console errors`)
        assert.deepEqual(page.pageErrors, [], `${width}px: no page exceptions`)
        const screenshotDir = process.env.SPECTRE_BIND_SCREENSHOT_DIR
        if (screenshotDir && (width === 390 || width === 1280)) {
          const top = report.top - (width === 1280 ? 24 : 0)
          const { data } = await cdp.send('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: true,
            clip: { x: 0, y: top, width, height: report.bottom - top, scale: 1 },
          }, page.sessionId)
          writeFileSync(join(screenshotDir, width === 390 ? 'pos-6wbl-mobile-390.png' : 'pos-6wbl-desktop-1280.png'), Buffer.from(data, 'base64'))
        }
      } finally {
        await page.close()
      }
    }

    const shared = await cdp.openPage(`${server.origin}/?v=3&on=powered-zealot&pin=powered-zealot`, { width: 390, height: 900, mobile: true }, { trackErrors: true })
    try {
      await cdp.until(shared.sessionId, searchSettled, 'legacy Powered Zealot link settles')
      const restored = await cdp.evaluate(shared.sessionId, `({
        notice: [...document.querySelectorAll('[role="status"]')].find(node => node.innerText.includes('Powered Zealot was omitted from this link'))?.innerText,
        error: Boolean(document.querySelector('.share-link-error')),
        pin: Boolean(document.querySelector('[name="powered-zealot-presence"]')),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      })`)
      assert.deepEqual(restored, {
        notice: 'Powered Zealot was omitted from this link because it is currently hidden in the calculator.',
        error: false, pin: false, overflow: 0,
      })
      assert.deepEqual(shared.consoleErrors, [])
      assert.deepEqual(shared.pageErrors, [])
    } finally {
      await shared.close()
    }
  })

  test('Per-minion support sockets control sets mixed 2–4 allocation, restores via Share URL, and has zero overflow across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-per-minion-sockets-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(directory)

    for (const viewport of [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `per-minion sockets initial page settled at ${viewport.width}px`)
        const setup = await cdp.evaluate(page.sessionId, `(async () => {
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          const pool = document.querySelector('.minion-pool')
          if (pool) pool.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          // Enable Rattling Sceptre so the top lineup includes both Frost Mage (4 sockets) and a defaulted Warrior row (2 sockets).
          document.querySelector('input[name="sceptre-type"][value="rattling"]')?.click()
          const globalSockets = document.querySelector('select[name="support-sockets"]')
          globalSockets.value = '2'
          globalSockets.dispatchEvent(new Event('change', { bubbles: true }))
          const frostSelect = document.querySelector('select[name="frost-mage-support-sockets"]')
          frostSelect.value = '4'
          frostSelect.dispatchEvent(new Event('change', { bubbles: true }))
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const poolRect = pool.getBoundingClientRect()
          const selects = [...pool.querySelectorAll('select.minion-sockets-select')].map(sel => {
            const r = sel.getBoundingClientRect()
            return {
              name: sel.name,
              value: sel.value,
              defaultLabel: sel.options[0]?.textContent?.trim() ?? '',
              isCustom: sel.classList.contains('is-custom'),
              insidePool: r.left >= poolRect.left - 1 && r.right <= poolRect.right + 1,
              height: r.height,
            }
          })
          const rowGeometry = [...pool.querySelectorAll('.minion-pool-row')].map(row => {
            const rr = row.getBoundingClientRect()
            const controls = [...row.querySelectorAll('.minion-pool-controls > *')].map(el => {
              const r = el.getBoundingClientRect()
              return { cls: el.className, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
            })
            let overlaps = 0
            for (let i = 0; i < controls.length; i++) {
              for (let j = i + 1; j < controls.length; j++) {
                const a = controls[i], b = controls[j]
                if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps++
              }
            }
            const outOfRow = controls.some(c => c.width <= 0 || c.height <= 0 || c.left < rr.left - 1 || c.right > rr.right + 1 || c.top < rr.top - 1 || c.bottom > rr.bottom + 1)
            return { overflow: row.scrollWidth - row.clientWidth, overlaps, outOfRow }
          })
          const maxRowOverflow = Math.max(0, ...rowGeometry.map(g => g.overflow))
          const totalControlOverlaps = rowGeometry.reduce((sum, g) => sum + g.overlaps, 0)
          const anyOutOfRow = rowGeometry.some(g => g.outOfRow)
          const step2Summary = step2?.querySelector('.step-collapsed-summary')?.innerText ?? ''
          const sidebarText = document.querySelector('.setup-sidebar')?.innerText ?? ''
          document.querySelector('button[type="submit"][form="minion-planning"]:not([name])')?.click()
          return {
            selects,
            maxRowOverflow,
            totalControlOverlaps,
            anyOutOfRow,
            poolOverflow: pool.scrollWidth - pool.clientWidth,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            step2Summary,
            sidebarText,
          }
        })()`)

        assert.ok(setup.selects.some(s => s.name === 'frost-mage-support-sockets' && s.value === '4' && s.isCustom), `${viewport.width}px: Frost Mage select is set to 4 with is-custom`)
        assert.ok(setup.selects.some(s => s.name === 'sniper-support-sockets' && s.value === '' && s.defaultLabel === 'Default (2)' && !s.isCustom), `${viewport.width}px: Sniper stays on Default (2)`)
        assert.ok(setup.selects.some(s => s.name === 'frost-wraith-support-sockets' && s.value === '' && s.defaultLabel === 'Default (2)' && !s.isCustom), `${viewport.width}px: Bind Spectre row renders per-minion socket select`)
        for (const sel of setup.selects) {
          assert.equal(sel.insidePool, true, `${viewport.width}px: ${sel.name} stays inside Minion pool`)
          assert.ok(sel.height >= 43.5, `${viewport.width}px: ${sel.name} keeps 44px touch target (${sel.height}px)`)
        }
        assert.equal(setup.maxRowOverflow, 0, `${viewport.width}px: zero .minion-pool-row horizontal overflow`)
        assert.equal(setup.totalControlOverlaps, 0, `${viewport.width}px: zero control overlaps inside .minion-pool-row`)
        assert.equal(setup.anyOutOfRow, false, `${viewport.width}px: all .minion-pool-controls stay within row bounds`)
        assert.equal(setup.poolOverflow, 0, `${viewport.width}px: zero .minion-pool horizontal overflow`)
        assert.equal(setup.pageOverflow, 0, `${viewport.width}px: zero page horizontal overflow after setting override`)
        assert.match(setup.step2Summary, /2–4 sockets/, `${viewport.width}px: Step 2 summary reflects mixed 2–4 sockets`)
        assert.match(setup.sidebarText, /2–4 sockets/, `${viewport.width}px: setup sidebar reflects mixed 2–4 sockets`)

        await cdp.until(page.sessionId, `location.search.includes('sock=2') && location.search.includes('groups=') && (${searchSettled})`, `per-minion sockets compare settled at ${viewport.width}px`)
        const compared = await cdp.evaluate(page.sessionId, `(async () => {
          const drawer = document.querySelector('.results-coverage-drawer')
          if (drawer) drawer.open = true
          const firstCardDetails = document.querySelector('.generated-card > details')
          if (firstCardDetails) firstCardDetails.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const drawerText = drawer?.innerText ?? ''
          const card = document.querySelector('.generated-card')
          const cardText = card?.innerText ?? ''
          const frostRow = card?.querySelector('li[data-minion="Skeletal Frost Mage"]')
          const frostFilledSlots = frostRow?.querySelectorAll('.generated-supports li:not(.empty-support)').length ?? 0
          const frostRowText = frostRow?.innerText ?? ''
          const defaultedRows = [...(card?.querySelectorAll('li[data-minion]:not([data-minion="Skeletal Frost Mage"])') ?? [])].map(row => ({
            minion: row.getAttribute('data-minion'),
            text: row.innerText,
            totalSlots: row.querySelectorAll('.generated-supports li').length,
            filledSlots: row.querySelectorAll('.generated-supports li:not(.empty-support)').length,
          }))
          return {
            shareHref: location.href,
            shareSearch: location.search,
            drawerText,
            cardText,
            frostRowText,
            frostFilledSlots,
            defaultedRows,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)

        assert.match(compared.drawerText, /2–4 support sockets per active skill \(per-skill overrides\)/, `${viewport.width}px: Results drawer shows mixed socket range`)
        assert.match(compared.frostRowText, /Skeletal Frost Mage/, `${viewport.width}px: top lineup includes Skeletal Frost Mage row`)
        assert.match(compared.frostRowText, /4 planned sockets/, `${viewport.width}px: Frost Mage row shows 4 planned sockets`)
        assert.equal(compared.frostFilledSlots, 4, `${viewport.width}px: Frost Mage receives 4 filled support slots`)
        assert.ok(compared.defaultedRows.length >= 1, `${viewport.width}px: top card includes a defaulted non-Frost-Mage row`)
        for (const row of compared.defaultedRows) {
          assert.match(row.text, /2 planned sockets/, `${viewport.width}px: defaulted row ${row.minion} stays at 2 planned sockets`)
          assert.ok(row.totalSlots <= 2 && row.filledSlots <= 2, `${viewport.width}px: defaulted row ${row.minion} stays at <= 2 support slots (total=${row.totalSlots}, filled=${row.filledSlots})`)
        }
        assert.equal(compared.pageOverflow, 0, `${viewport.width}px: zero page horizontal overflow on results`)

        // Reload directly from Share URL and confirm per-minion select restoration and zero overflow.
        const reloadedPage = await cdp.openPage(compared.shareHref, viewport)
        try {
          await cdp.until(reloadedPage.sessionId, searchSettled, `per-minion sockets share reload settled at ${viewport.width}px`)
          const reloaded = await cdp.evaluate(reloadedPage.sessionId, `(async () => {
            const step2 = document.querySelector('details[data-step="step2"]')
            if (step2) step2.open = true
            const pool = document.querySelector('.minion-pool')
            if (pool) pool.open = true
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const globalSelect = document.querySelector('select[name="support-sockets"]')
            const frostSelect = document.querySelector('select[name="frost-mage-support-sockets"]')
            const sniperSelect = document.querySelector('select[name="sniper-support-sockets"]')
            const wraithSelect = document.querySelector('select[name="frost-wraith-support-sockets"]')
            const maxRowOverflow = Math.max(0, ...[...pool.querySelectorAll('.minion-pool-row')].map(row => row.scrollWidth - row.clientWidth))
            return {
              globalValue: globalSelect?.value ?? '',
              frostValue: frostSelect?.value ?? '',
              frostCustom: frostSelect?.classList.contains('is-custom') ?? false,
              sniperValue: sniperSelect?.value ?? '',
              sniperDefaultLabel: sniperSelect?.options[0]?.textContent?.trim() ?? '',
              wraithValue: wraithSelect?.value ?? '',
              poolOverflow: pool.scrollWidth - pool.clientWidth,
              maxRowOverflow,
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.equal(reloaded.globalValue, '2', `${viewport.width}px: Share reload restores global support sockets=2`)
          assert.equal(reloaded.frostValue, '4', `${viewport.width}px: Share reload restores Frost Mage=4`)
          assert.equal(reloaded.frostCustom, true, `${viewport.width}px: Share reload marks Frost Mage is-custom`)
          assert.equal(reloaded.sniperValue, '', `${viewport.width}px: Share reload leaves Sniper on Default`)
          assert.equal(reloaded.sniperDefaultLabel, 'Default (2)', `${viewport.width}px: Share reload shows Default (2) on Sniper`)
          assert.equal(reloaded.wraithValue, '', `${viewport.width}px: Share reload leaves Bind Spectre on Default`)
          assert.equal(reloaded.maxRowOverflow, 0, `${viewport.width}px: zero .minion-pool-row overflow after share reload`)
          assert.equal(reloaded.poolOverflow, 0, `${viewport.width}px: zero .minion-pool overflow after share reload`)
          assert.equal(reloaded.pageOverflow, 0, `${viewport.width}px: zero page overflow after share reload`)
        } finally {
          await reloadedPage.close()
        }
      } finally {
        await page.close()
      }
    }
  })

  test('Step 1 Bones of Ullr & gear reservation drawer groups all 8 verified 1.0.0 reservation passives, round-trips Share URL, and has zero overflow across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-reservation-passives-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(directory)

    for (const viewport of [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `reservation passives initial page settled at ${viewport.width}px`)
        const toggled = await cdp.evaluate(page.sessionId, `(async () => {
          const drawer = document.querySelector('details.gear-reservation')
          const initiallyClosed = Boolean(drawer && !drawer.open)
          drawer.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const legends = [...drawer.querySelectorAll('fieldset.reservation-passive-group > legend')].map(el => el.textContent.trim())
          const presets = [...drawer.querySelectorAll('input[name^="reservation-passive-"]')].map(el => el.name)
          const targetIds = [41753, 2745, 46171, 49107, 54562, 44699]
          for (const id of targetIds) {
            const box = drawer.querySelector('input[name="reservation-passive-' + id + '"]')
            box.click()
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const toggleOverflows = [...drawer.querySelectorAll('.planning-toggle')].map(el => el.scrollWidth - el.clientWidth)
          const drawerOverflow = drawer.scrollWidth - drawer.clientWidth
          const pageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
          const summaryText = drawer.querySelector(':scope > summary')?.innerText?.trim() ?? ''
          const hasClearBtn = Boolean(drawer.querySelector('button[name="clear-reservation-passives"]'))
          document.querySelector('button[type="submit"][form="minion-planning"]:not([name])')?.click()
          return {
            initiallyClosed,
            legends,
            presets,
            summaryText,
            hasClearBtn,
            maxToggleOverflow: Math.max(0, ...toggleOverflows),
            drawerOverflow,
            pageOverflow,
          }
        })()`)

        assert.equal(toggled.initiallyClosed, true, `${viewport.width}px: Step 1 gear-reservation drawer starts collapsed`)
        assert.deepEqual(toggled.legends, ['Passive tree notables', 'Passive tree small nodes'], `${viewport.width}px: Step 1 drawer groups Notables and Small nodes`)
        assert.deepEqual(toggled.presets, [
          'reservation-passive-33240',
          'reservation-passive-10315',
          'reservation-passive-41753',
          'reservation-passive-2745',
          'reservation-passive-46171',
          'reservation-passive-49107',
          'reservation-passive-54562',
          'reservation-passive-44699',
        ], `${viewport.width}px: All 8 verified 1.0.0 reservation passives render inside Step 1 drawer`)
        assert.match(toggled.summaryText, /6 passives/, `${viewport.width}px: Drawer summary badge updates to 6 passives`)
        assert.equal(toggled.hasClearBtn, true, `${viewport.width}px: Clear passives button appears when presets are checked`)
        assert.equal(toggled.maxToggleOverflow, 0, `${viewport.width}px: zero horizontal overflow inside passive toggle labels`)
        assert.equal(toggled.drawerOverflow, 0, `${viewport.width}px: zero horizontal overflow inside Step 1 gear-reservation drawer`)
        assert.equal(toggled.pageOverflow, 0, `${viewport.width}px: zero page horizontal overflow with Step 1 drawer open`)

        await cdp.until(page.sessionId, `location.search.includes('passives=2745,41753,44699,46171,49107,54562') && (${searchSettled})`, `reservation passives compare settled at ${viewport.width}px`)
        const shareHref = await cdp.evaluate(page.sessionId, `location.href`)

        const reloadedPage = await cdp.openPage(shareHref, viewport)
        try {
          await cdp.until(reloadedPage.sessionId, searchSettled, `reservation passives share reload settled at ${viewport.width}px`)
          const beforeClear = await cdp.evaluate(reloadedPage.sessionId, `(async () => {
            const drawer = document.querySelector('details.gear-reservation')
            drawer.open = true
            const adv = document.querySelector('details.calibration-details')
            if (adv) adv.open = true
            const ullrInput = drawer.querySelector('input[name="bones-of-ullr-efficiency"]')
            ullrInput.value = '25'
            ullrInput.dispatchEvent(new Event('input', { bubbles: true }))
            document.querySelector('button[name="add-reservation-modifier"]')?.click()
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const checkedIds = [...drawer.querySelectorAll('input[name^="reservation-passive-"]:checked')].map(el => el.name)
            const clearBtn = drawer.querySelector('button[name="clear-reservation-passives"]')
            clearBtn.focus()
            return {
              checkedIds,
              focusedClear: document.activeElement === clearBtn,
              customRowsBefore: document.querySelectorAll('.reservation-row').length,
            }
          })()`)
          assert.deepEqual(beforeClear.checkedIds, [
            'reservation-passive-41753',
            'reservation-passive-2745',
            'reservation-passive-46171',
            'reservation-passive-49107',
            'reservation-passive-54562',
            'reservation-passive-44699',
          ], `${viewport.width}px: Share reload restores all 6 new 1.0.0 reservation passives`)
          assert.equal(beforeClear.focusedClear, true, `${viewport.width}px: Clear passives button receives keyboard focus`)
          assert.equal(beforeClear.customRowsBefore, 1, `${viewport.width}px: Custom reservation row added before Clear passives`)

          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, reloadedPage.sessionId)
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, reloadedPage.sessionId)

          const reloaded = await cdp.evaluate(reloadedPage.sessionId, `(async () => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const drawer = document.querySelector('details.gear-reservation')
            const afterClear = [...drawer.querySelectorAll('input[name^="reservation-passive-"]:checked')].length
            const active = document.activeElement
            return {
              afterClear,
              clearRemoved: drawer.querySelector('button[name="clear-reservation-passives"]') === null,
              focusInsideDrawer: Boolean(active && active !== document.body && drawer.contains(active)),
              activeName: active?.getAttribute?.('name') ?? active?.tagName ?? '',
              ullrValue: drawer.querySelector('input[name="bones-of-ullr-efficiency"]')?.value ?? '',
              customRowsAfter: document.querySelectorAll('.reservation-row').length,
              drawerOverflow: drawer.scrollWidth - drawer.clientWidth,
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.equal(reloaded.afterClear, 0, `${viewport.width}px: Keyboard Enter on Clear passives unchecks all presets`)
          assert.equal(reloaded.clearRemoved, true, `${viewport.width}px: Clear passives unmounts once cleared`)
          assert.equal(reloaded.focusInsideDrawer, true, `${viewport.width}px: Focus returns to a stable control inside gear-reservation drawer (active=${reloaded.activeName})`)
          assert.equal(reloaded.ullrValue, '25', `${viewport.width}px: Clear passives retains Bones of Ullr roll (25)`)
          assert.equal(reloaded.customRowsAfter, 1, `${viewport.width}px: Clear passives retains custom reservation modifier row`)
          assert.equal(reloaded.drawerOverflow, 0, `${viewport.width}px: zero drawer overflow after share reload`)
          assert.equal(reloaded.pageOverflow, 0, `${viewport.width}px: zero page overflow after share reload`)
        } finally {
          await reloadedPage.close()
        }
      } finally {
        await page.close()
      }
    }
  })

  test('Fight horizon & Rage mode selector work end-to-end across 390/1279/1280/1607 px with zero horizontal overflow', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-rage-mode-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(directory)
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `initial compare settled at ${viewport.width}px`)
        const toggled = await cdp.evaluate(page.sessionId, `(async () => {
          const adv = document.querySelector('details.calibration-details')
          if (adv) adv.open = true
          const inner = [...document.querySelectorAll('details.calibration-inputs')].find(d => d.querySelector('select[name="rage-mode"]'))
          if (inner) inner.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const horizon = document.querySelector('input[name="armour-break-horizon"]')
          const rageMode = document.querySelector('select[name="rage-mode"]')
          const initialRage = rageMode?.value ?? ''
          const horizonLabel = horizon?.closest('label')?.textContent ?? ''
          rageMode.value = 'steady'
          rageMode.dispatchEvent(new Event('change', { bubbles: true }))
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const pageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
          const sectionOverflow = inner ? inner.scrollWidth - inner.clientWidth : 0
          document.querySelector('button[type="submit"][form="minion-planning"]:not([name])')?.click()
          return { initialRage, horizonLabel, pageOverflow, sectionOverflow }
        })()`)
        assert.equal(toggled.initialRage, 'ramped', `${viewport.width}px: Rage mode defaults to ramped`)
        assert.match(toggled.horizonLabel, /Fight horizon \(Armour Break & Rage\)/, `${viewport.width}px: Horizon label names both Armour Break & Rage`)
        assert.equal(toggled.pageOverflow, 0, `${viewport.width}px: zero page horizontal overflow with Rage mode control open`)
        assert.equal(toggled.sectionOverflow, 0, `${viewport.width}px: zero section horizontal overflow with Rage mode control open`)

        await cdp.until(page.sessionId, `location.search.includes('rmode=steady') && (${searchSettled})`, `steady Rage compare settled at ${viewport.width}px`)
        const shareHref = await cdp.evaluate(page.sessionId, `location.href`)
        const reloaded = await cdp.openPage(shareHref, viewport)
        try {
          await cdp.until(reloaded.sessionId, searchSettled, `rmode=steady share reload settled at ${viewport.width}px`)
          const restored = await cdp.evaluate(reloaded.sessionId, `(() => {
            const adv = document.querySelector('details.calibration-details')
            if (adv) adv.open = true
            const inner = [...document.querySelectorAll('details.calibration-inputs')].find(d => d.querySelector('select[name="rage-mode"]'))
            if (inner) inner.open = true
            return {
              rageMode: document.querySelector('select[name="rage-mode"]')?.value ?? '',
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.equal(restored.rageMode, 'steady', `${viewport.width}px: rmode=steady share link restores steady mode`)
          assert.equal(restored.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow after rmode=steady reload`)
        } finally {
          await reloaded.close()
        }

        // Verify Rage II (Tier 4, +5 Str) in Support pool, winning in ramped melee search, and Tier 1-3 lockout falling back to Rage I.
        const rageIIPage = await cdp.openPage(`${server.origin}/?v=1&spirit=100&lvl=7&sock=5&supinv=4:inf&off=arsonist,frost-mage,frost-wraith,lightning-wraith,sniper&combat=armour_break_horizon_seconds:30&obj=dps`, viewport)
        try {
          await cdp.until(rageIIPage.sessionId, searchSettled, `Rage II melee compare settled at ${viewport.width}px`)
          const rageIIReport = await cdp.evaluate(rageIIPage.sessionId, `(async () => {
            const step2 = document.querySelector('details[data-step="step2"]')
            if (step2) step2.open = true
            const pool = document.querySelector('.support-pool')
            if (pool) pool.open = true
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const rageIILabel = document.querySelector('input[name="support-rage-ii"]')?.closest('label')?.textContent?.trim() ?? ''
            const topSupports = [...document.querySelectorAll('.generated-card:first-of-type .generated-supports li')].map(li => li.textContent.trim())
            const topIconSrc = [...document.querySelectorAll('.generated-card:first-of-type .generated-supports li')].find(li => li.textContent.includes('Rage II'))?.querySelector('img')?.getAttribute('src') ?? ''
            return {
              rageIILabel,
              topSupports,
              topIconSrc,
              poolOverflow: pool ? pool.scrollWidth - pool.clientWidth : 0,
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.match(rageIIReport.rageIILabel, /Rage II.*Tier 4 · \+5 Str/, `${viewport.width}px: Support pool displays Rage II as Tier 4 · +5 Str`)
          assert.ok(rageIIReport.topSupports.includes('Rage II'), `${viewport.width}px: Rage II ranked in melee Pure DPS lineup (${rageIIReport.topSupports.join(', ')})`)
          assert.match(rageIIReport.topIconSrc, /rage-i\.webp$/, `${viewport.width}px: Rage II renders bundled rage-i.webp icon`)
          assert.equal(rageIIReport.poolOverflow, 0, `${viewport.width}px: zero Support pool overflow with Rage II`)
          assert.equal(rageIIReport.pageOverflow, 0, `${viewport.width}px: zero page overflow on Rage II lineup`)
        } finally {
          await rageIIPage.close()
        }

        const tier3LockoutPage = await cdp.openPage(`${server.origin}/?v=1&spirit=100&lvl=7&sock=5&supinv=3:inf&off=arsonist,frost-mage,frost-wraith,lightning-wraith,sniper&combat=armour_break_horizon_seconds:30&obj=dps`, viewport)
        try {
          await cdp.until(tier3LockoutPage.sessionId, searchSettled, `Tier 3 Rage lockout compare settled at ${viewport.width}px`)
          const lockoutReport = await cdp.evaluate(tier3LockoutPage.sessionId, `(() => ({
            topSupports: [...document.querySelectorAll('.generated-card:first-of-type .generated-supports li')].map(li => li.textContent.trim()),
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }))()`)
          assert.ok(!lockoutReport.topSupports.includes('Rage II'), `${viewport.width}px: Tier 4 Rage II locked out with Level 3 uncut gems`)
          assert.ok(lockoutReport.topSupports.includes('Rage I'), `${viewport.width}px: falls back cleanly to Tier 1 Rage I (${lockoutReport.topSupports.join(', ')})`)
          assert.equal(lockoutReport.pageOverflow, 0, `${viewport.width}px: zero page overflow on Tier 3 fallback`)
        } finally {
          await tier3LockoutPage.close()
        }

        // Verify all 5 poison-scaling supports (Escalating Poison, Deadly Poison I/II, Swift Affliction I/II)
        // render cleanly in Support pool and on ranked Ravenous Swarm cards with bundled icons and zero overflow.
        const poisonSwarmPage = await cdp.openPage(`${server.origin}/?v=1&spirit=40&fw=0&lvl=10&attr=str:0,int:0&wfollow=0&on=ravenous-swarm&off=arsonist,brute,cleric,faridun-impaler,frost-mage,frost-wraith,gargantuan-wasp,hound,lightning-wraith,plague-harvester,powered-zealot,reaver,rhoa-companion,sniper,storm-mage,unearthed-runecaster,vaal-guard,warrior,wolf-pack&obj=dps`, viewport)
        try {
          await cdp.until(poisonSwarmPage.sessionId, searchSettled, `Ravenous Swarm poison supports compare settled at ${viewport.width}px`)
          const poisonReport = await cdp.evaluate(poisonSwarmPage.sessionId, `(async () => {
            const step2 = document.querySelector('details[data-step="step2"]')
            if (step2) step2.open = true
            const pool = document.querySelector('.support-pool')
            if (pool) pool.open = true
            const cardDetails = document.querySelector('.generated-card:first-of-type > details')
            if (cardDetails) cardDetails.open = true
            const theorycrafterDetails = document.querySelector('.generated-card:first-of-type details.theorycrafter-details')
            if (theorycrafterDetails) theorycrafterDetails.open = true
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const labelFor = name => document.querySelector(\`input[name="support-\${name}"]\`)?.closest('label')?.textContent?.trim() ?? ''
            const topItems = [...document.querySelectorAll('.generated-card:first-of-type .generated-supports li')]
            const topSupports = topItems.map(li => li.textContent.trim())
            const iconFor = text => topItems.find(li => li.textContent.includes(text))?.querySelector('img')?.getAttribute('src') ?? ''
            return {
              labels: {
                esc: labelFor('escalating-poison'),
                dp1: labelFor('deadly-poison-i'),
                dp2: labelFor('deadly-poison-ii'),
                sa1: labelFor('swift-affliction-i'),
                sa2: labelFor('swift-affliction-ii'),
              },
              topSupports,
              escIcon: iconFor('Escalating Poison'),
              sa1Icon: iconFor('Swift Affliction I'),
              detailsText: theorycrafterDetails?.innerText ?? '',
              poolOverflow: pool ? pool.scrollWidth - pool.clientWidth : 0,
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.match(poisonReport.labels.esc, /Escalating Poison.*Tier 1 · \+5 Dex/, `${viewport.width}px: Support pool shows Escalating Poison`)
          assert.match(poisonReport.labels.dp1, /Deadly Poison I.*Tier 2 · \+5 Dex/, `${viewport.width}px: Support pool shows Deadly Poison I`)
          assert.match(poisonReport.labels.dp2, /Deadly Poison II.*Tier 4 · \+5 Dex/, `${viewport.width}px: Support pool shows Deadly Poison II`)
          assert.match(poisonReport.labels.sa1, /Swift Affliction I.*Tier 1 · \+5 Dex/, `${viewport.width}px: Support pool shows Swift Affliction I`)
          assert.match(poisonReport.labels.sa2, /Swift Affliction II.*Tier 3 · \+5 Dex/, `${viewport.width}px: Support pool shows Swift Affliction II`)
          assert.ok(poisonReport.topSupports.includes('Escalating Poison'), `${viewport.width}px: Ravenous Swarm ranks Escalating Poison (${poisonReport.topSupports.join(', ')})`)
          assert.ok(poisonReport.topSupports.includes('Swift Affliction I'), `${viewport.width}px: Ravenous Swarm ranks Swift Affliction I (${poisonReport.topSupports.join(', ')})`)
          assert.match(poisonReport.escIcon, /escalating-poison\.webp$/, `${viewport.width}px: Escalating Poison renders bundled icon`)
          assert.match(poisonReport.sa1Icon, /swift-affliction-i\.webp$/, `${viewport.width}px: Swift Affliction I renders bundled icon`)
          assert.match(poisonReport.detailsText, /max 2 stacks/, `${viewport.width}px: Expanded card shows max 2 stacks Poison detail`)
          assert.equal(poisonReport.poolOverflow, 0, `${viewport.width}px: zero Support pool overflow with 42 supports`)
          assert.equal(poisonReport.pageOverflow, 0, `${viewport.width}px: zero page overflow on Ravenous Swarm poison lineup`)
        } finally {
          await poisonSwarmPage.close()
        }
      } finally {
        await page.close()
      }
    }
  })

  test('Static wiki hub, minions index, supports index, and sample minion/support pages render cleanly across 390/1279/1280/1607 px with zero console errors and zero horizontal overflow', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-wiki-minions-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(directory)
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    const wikiRoutes = [
      { path: '/wiki/', expectedH1: 'Summoner of Exile Wiki' },
      { path: '/wiki/minions/', expectedH1: 'Minions, Companions and Spectres', checkMinionsIndex: true },
      { path: '/wiki/minions/frost-mage/', expectedH1: 'Skeletal Frost Mage', expectedHeroUndead: 'Undead' },
      { path: '/wiki/minions/vaal-guard/', expectedH1: 'Vaal Guard', expectedHeroUndead: 'Undead' },
      { path: '/wiki/minions/forgotten-stag/', expectedH1: 'Forgotten Stag', expectedHeroUndead: 'Undead' },
      { path: '/wiki/minions/ravenous-swarm/', expectedH1: 'Ravenous Swarm', expectedHeroUndead: 'Not Undead' },
      { path: '/wiki/supports/', expectedH1: 'Support Gems' },
      { path: '/wiki/supports/multishot-ii/', expectedH1: 'Multishot II' },
      { path: '/wiki/supports/corrosion/', expectedH1: 'Corrosion' },
      { path: '/wiki/supports/minion-mastery/', expectedH1: 'Minion Mastery' },
      { path: '/wiki/supports/magnified-area-ii/', expectedH1: 'Magnified Area II' },
    ]
    for (const viewport of viewports) {
      // Check main calculator header & footer Wiki links without disturbing calculator layout.
      const calcPage = await cdp.openPage(`${server.origin}/`, viewport, { trackErrors: true })
      try {
        const calcLinks = await cdp.evaluate(calcPage.sessionId, `(() => {
          const mastheadWiki = document.querySelector('.masthead .masthead-wiki-link')
          const mastheadGuide = document.querySelector('.masthead .masthead-guide-link')
          const footerWiki = [...document.querySelectorAll('footer a')].find(a => a.textContent.trim() === 'Wiki')
          const footerGuide = [...document.querySelectorAll('footer a')].find(a => a.textContent.trim() === 'Guide')
          return {
            mastheadVisible: Boolean(mastheadWiki?.checkVisibility()),
            mastheadHref: mastheadWiki?.getAttribute('href') ?? '',
            mastheadGuideVisible: Boolean(mastheadGuide?.checkVisibility()),
            mastheadGuideHref: mastheadGuide?.getAttribute('href') ?? '',
            footerVisible: Boolean(footerWiki?.checkVisibility()),
            footerHref: footerWiki?.getAttribute('href') ?? '',
            footerGuideVisible: Boolean(footerGuide?.checkVisibility()),
            footerGuideHref: footerGuide?.getAttribute('href') ?? '',
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(calcLinks.mastheadVisible, true, `${viewport.width}px: calculator masthead Wiki link visible`)
        assert.equal(calcLinks.mastheadHref, '/wiki/', `${viewport.width}px: calculator masthead Wiki link points to /wiki/`)
        assert.equal(calcLinks.mastheadGuideVisible, true, `${viewport.width}px: calculator masthead Guide link visible`)
        assert.equal(calcLinks.mastheadGuideHref, '/wiki/guide/', `${viewport.width}px: calculator masthead Guide link points to /wiki/guide/`)
        assert.equal(calcLinks.footerVisible, true, `${viewport.width}px: calculator footer Wiki link visible`)
        assert.equal(calcLinks.footerHref, '/wiki/', `${viewport.width}px: calculator footer Wiki link points to /wiki/`)
        assert.equal(calcLinks.footerGuideVisible, true, `${viewport.width}px: calculator footer Guide link visible`)
        assert.equal(calcLinks.footerGuideHref, '/wiki/guide/', `${viewport.width}px: calculator footer Guide link points to /wiki/guide/`)
        assert.equal(calcLinks.pageOverflow, 0, `${viewport.width}px: zero calculator horizontal overflow with Wiki and Guide links`)
        assert.deepEqual(calcPage.consoleErrors, [], `${viewport.width}px: zero console errors on calculator`)
        assert.deepEqual(calcPage.pageErrors, [], `${viewport.width}px: zero page errors on calculator`)
      } finally {
        await calcPage.close()
      }

      for (const route of wikiRoutes) {
        const wikiPage = await cdp.openPage(`${server.origin}${route.path}`, viewport, { readySelector: 'main.wiki-main h1', trackErrors: true })
        try {
          const report = await cdp.evaluate(wikiPage.sessionId, `(async () => {
            for (const img of document.querySelectorAll('img')) {
              if (img.loading === 'lazy') img.loading = 'eager'
            }
            await Promise.all([...document.querySelectorAll('img')].map(img => img.complete
              ? Promise.resolve()
              : new Promise(resolve => {
                  const timer = setTimeout(resolve, 5000)
                  const done = () => { clearTimeout(timer); resolve() }
                  img.addEventListener('load', done, { once: true })
                  img.addEventListener('error', done, { once: true })
                })))
            const firstDetails = document.querySelector('details.wiki-details')
            if (firstDetails) firstDetails.open = true
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const h1 = document.querySelector('main h1')?.textContent?.trim() ?? ''
            const h2Count = document.querySelectorAll('main h2').length
            const navGuideVisible = Boolean(document.querySelector('.wiki-nav a[href="/wiki/guide/"]')?.checkVisibility())
            const footerGuideVisible = Boolean(document.querySelector('.wiki-footer a[href="/wiki/guide/"]')?.checkVisibility())
            const brokenImages = [...document.querySelectorAll('img')].filter(img => !img.complete || img.naturalWidth === 0).map(img => img.getAttribute('src'))
            const bodyBg = getComputedStyle(document.body).backgroundColor
            const pageOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
            const scriptCount = document.querySelectorAll('script').length
            const legend = document.querySelector('[data-muster-legend]')
            const legendCheck = legend ? {
              visible: Boolean(legend.checkVisibility()),
              text: legend.innerText.replace(/\\s+/g, ' ').trim(),
              hasMusterLink: Boolean(legend.querySelector('a[href="/wiki/supports/muster/"]')),
              overflow: legend.scrollWidth - legend.clientWidth,
            } : null
            const minionCards = [...document.querySelectorAll('[data-minion-card]')].map(card => {
              const badge = card.querySelector('[data-undead]')
              const cardRect = card.getBoundingClientRect()
              const badgeRect = badge?.getBoundingClientRect()
              return {
                id: card.getAttribute('data-minion-card'),
                visible: Boolean(badge?.checkVisibility()),
                flag: badge?.getAttribute('data-undead') ?? '',
                text: badge?.textContent?.trim() ?? '',
                insideCard: Boolean(badgeRect && badgeRect.left >= cardRect.left - 1 && badgeRect.right <= cardRect.right + 1),
                overflow: badge ? badge.scrollWidth - badge.clientWidth : -1,
              }
            })
            const detailHero = document.querySelector('.wiki-detail-hero')
            const heroUndeadBadge = detailHero?.querySelector('[data-undead]')
            const heroRect = detailHero?.getBoundingClientRect()
            const heroBadgeRect = heroUndeadBadge?.getBoundingClientRect()
            const heroUndeadCheck = heroUndeadBadge ? {
              visible: Boolean(heroUndeadBadge.checkVisibility()),
              text: heroUndeadBadge.textContent?.trim() ?? '',
              insideHero: Boolean(heroRect && heroBadgeRect && heroBadgeRect.left >= heroRect.left - 1 && heroBadgeRect.right <= heroRect.right + 1),
              overflow: heroUndeadBadge.scrollWidth - heroUndeadBadge.clientWidth,
            } : null
            return { h1, h2Count, navGuideVisible, footerGuideVisible, brokenImages, bodyBg, pageOverflow, scriptCount, legendCheck, minionCards, heroUndeadCheck }
          })()`)
          assert.equal(report.h1, route.expectedH1, `${viewport.width}px ${route.path}: expected <h1> "${route.expectedH1}"`)
          assert.ok(report.h2Count >= 1, `${viewport.width}px ${route.path}: expected at least one <h2>`)
          assert.equal(report.navGuideVisible, true, `${viewport.width}px ${route.path}: wiki header nav Guide link visible`)
          assert.equal(report.footerGuideVisible, true, `${viewport.width}px ${route.path}: wiki footer Guide link visible`)
          assert.deepEqual(report.brokenImages, [], `${viewport.width}px ${route.path}: all images loaded cleanly`)
          assert.equal(report.bodyBg, 'rgb(11, 13, 14)', `${viewport.width}px ${route.path}: dark theme wiki stylesheet applied`)
          assert.equal(report.scriptCount, 0, `${viewport.width}px ${route.path}: zero scripts on static wiki page`)
          assert.equal(report.pageOverflow, 0, `${viewport.width}px ${route.path}: zero horizontal overflow (including expanded Lv 1-40 details)`)
          if (route.checkMinionsIndex) {
            assert.ok(report.legendCheck?.visible, `${viewport.width}px ${route.path}: Muster legend visible`)
            assert.ok(report.legendCheck.text.includes('Muster supports Undead minions only'), `${viewport.width}px ${route.path}: Muster legend text present`)
            assert.equal(report.legendCheck.hasMusterLink, true, `${viewport.width}px ${route.path}: Muster legend links to /wiki/supports/muster/`)
            assert.equal(report.legendCheck.overflow, 0, `${viewport.width}px ${route.path}: Muster legend has zero horizontal overflow`)
            assert.equal(report.minionCards.length, 21, `${viewport.width}px ${route.path}: all 21 minion cards rendered`)
            for (const card of report.minionCards) {
              assert.equal(card.visible, true, `${viewport.width}px ${route.path}: Undead badge visible on ${card.id}`)
              assert.equal(card.text, card.flag === 'true' ? 'Undead' : 'Not Undead', `${viewport.width}px ${route.path}: Undead badge text matches flag on ${card.id}`)
              assert.equal(card.insideCard, true, `${viewport.width}px ${route.path}: Undead badge fits inside card on ${card.id}`)
              assert.equal(card.overflow, 0, `${viewport.width}px ${route.path}: Undead badge has zero overflow on ${card.id}`)
            }
          }
          if (route.expectedHeroUndead) {
            assert.ok(report.heroUndeadCheck?.visible, `${viewport.width}px ${route.path}: hero Undead badge visible`)
            assert.equal(report.heroUndeadCheck.text, route.expectedHeroUndead, `${viewport.width}px ${route.path}: hero Undead badge text matches`)
            assert.equal(report.heroUndeadCheck.insideHero, true, `${viewport.width}px ${route.path}: hero Undead badge fits inside detail hero`)
            assert.equal(report.heroUndeadCheck.overflow, 0, `${viewport.width}px ${route.path}: hero Undead badge has zero overflow`)
          }
          assert.deepEqual(wikiPage.consoleErrors, [], `${viewport.width}px ${route.path}: zero console errors`)
          assert.deepEqual(wikiPage.pageErrors, [], `${viewport.width}px ${route.path}: zero uncaught page errors`)
        } finally {
          await wikiPage.close()
        }
      }
    }
  })

  test('Front door use case, example line, neutral defaults, and Step 1 above-the-fold layout hold in real Chrome at 390, 1279, 1280, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-front-door-'))
    let server, cdp
    t.after(async () => { await cdp?.close(); await server?.close(); rmSync(directory, { recursive: true, force: true }) })
    server = await serveDist()
    cdp = await openCdpChrome(directory)

    for (const viewport of [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 800, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `front-door initial settled at ${viewport.width}px`)
        const state = await cdp.evaluate(page.sessionId, `(() => {
          const lede = document.querySelector('.minion-options > .intro .lede')
          const example = document.querySelector('.minion-options > .intro .lede-example')
          const step1 = document.querySelector('details[data-step="step1"]')
          const defaultsHint = step1?.querySelector('[data-defaults-hint="early-campaign"]')
          const spiritInput = document.querySelector('#minion-planning input[name="spirit"]')
          const otherRadio = document.querySelector('input[name="sceptre-type"][value="other"]')
          const rattlingRadio = document.querySelector('input[name="sceptre-type"][value="rattling"]')
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          const levelInput = document.querySelector('#minion-planning input[name="effective-level"]')
          const houndBefore = document.querySelector('input[name="hound-presence"]')
          return {
            ledeText: lede?.innerText?.trim() ?? '',
            exampleText: example?.innerText?.trim() ?? '',
            defaultsHintText: defaultsHint?.innerText?.trim() ?? '',
            ledeTop: lede?.getBoundingClientRect()?.top ?? -1,
            exampleTop: example?.getBoundingClientRect()?.top ?? -1,
            step1Top: step1?.getBoundingClientRect()?.top ?? -1,
            spiritTop: spiritInput?.getBoundingClientRect()?.top ?? -1,
            spiritValue: spiritInput?.value ?? '',
            levelValue: levelInput?.value ?? '',
            otherChecked: Boolean(otherRadio?.checked),
            rattlingChecked: Boolean(rattlingRadio?.checked),
            houndLockedByDefault: houndBefore === null,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            viewportHeight: window.innerHeight,
          }
        })()`)
        assert.match(state.ledeText, /Enter your Spirit and the minion gems you have/, `${viewport.width}px: front-door use case line renders`)
        assert.doesNotMatch(state.ledeText, /;/, `${viewport.width}px: front-door use case has zero semicolons`)
        assert.match(state.exampleText, /Example: with 220 Spirit at gem level 7/, `${viewport.width}px: front-door example line renders`)
        assert.doesNotMatch(state.exampleText, /;/, `${viewport.width}px: front-door example has zero semicolons`)
        assert.ok(state.ledeTop < state.exampleTop && state.exampleTop < state.step1Top, `${viewport.width}px: front-door use case and example sit directly above Step 1`)
        assert.match(state.defaultsHintText, /Early campaign starting assumptions/, `${viewport.width}px: Step 1 labels early campaign defaults`)
        assert.doesNotMatch(state.defaultsHintText, /;/, `${viewport.width}px: defaults hint has zero semicolons`)
        assert.equal(state.spiritValue, '220', `${viewport.width}px: Spirit starts at 220`)
        assert.equal(state.levelValue, '7', `${viewport.width}px: Gem level starts at 7`)
        assert.equal(state.otherChecked, false, `${viewport.width}px: Other / no sceptre is not checked by default`)
        assert.equal(state.rattlingChecked, true, `${viewport.width}px: Rattling Sceptre (2 free Warriors) is checked by default`)
        assert.equal(state.houndLockedByDefault, true, `${viewport.width}px: Infernal Hound starts locked`)
        assert.equal(state.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow`)
        if (viewport.width >= 1280) {
          assert.ok(state.step1Top < state.viewportHeight && state.spiritTop < state.viewportHeight, `${viewport.width}px: Step 1 and Spirit input stay cleanly above the fold (step1Top=${state.step1Top}, spiritTop=${state.spiritTop}, height=${state.viewportHeight})`)
        }

        // Verify manual Infernal Hound unlock via Show unavailable in Step 2 on desktop 1280px.
        if (viewport.width === 1280) {
          const unlockState = await cdp.evaluate(page.sessionId, `(async () => {
            const showUnavail = document.querySelector('input[name="show-unavailable-minions"]')
            showUnavail?.click()
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const houndBox = document.querySelector('input[name="hound-presence"]')
            const reqText = document.querySelector('#hound-requirements')?.innerText?.trim() ?? ''
            const disabledBefore = Boolean(houndBox?.disabled)
            houndBox?.click()
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const checkedAfter = Boolean(document.querySelector('input[name="hound-presence"]')?.checked)
            const loyalPackVisible = Boolean(document.querySelector('input[name="loyal-pack"]'))
            return { found: Boolean(houndBox), reqText, disabledBefore, checkedAfter, loyalPackVisible }
          })()`)
          assert.equal(unlockState.found, true, 'Show unavailable reveals Infernal Hound')
          assert.match(unlockState.reqText, /Infernalist ascendancy/)
          assert.equal(unlockState.disabledBefore, false, 'Infernal Hound checkbox is manually unlockable in Step 2')
          assert.equal(unlockState.checkedAfter, true, 'Clicking Infernal Hound unlocks and enables it')
          assert.equal(unlockState.loyalPackVisible, true, 'Loyal Pack sub-option appears once Infernal Hound is unlocked and enabled')
          await cdp.until(page.sessionId, `location.search === '?v=4&on=hound' && (${searchSettled})`, 'manual Hound unlock syncs ?v=4&on=hound')
        }

        assert.deepEqual(page.consoleErrors, [], `${viewport.width}px: zero console errors`)
        assert.deepEqual(page.pageErrors, [], `${viewport.width}px: zero uncaught page errors`)
      } finally {
        await page.close()
      }
    }
  })

  test('Step 0 ascendancy picker covers all 27 ascendancies, Infernal Hound unlock/re-lock, unmodeled notices with zero numeric change, Save/Restore/Reset, share URL, and zero overflow across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-step0-asc-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => { await cdp.close(); await server.close(); rmSync(directory, { recursive: true, force: true }) })

    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `Step 0 initial search settled at ${viewport.width}px`)
        const initial = await cdp.evaluate(page.sessionId, `(() => {
          const step0 = document.querySelector('section[data-step="step0"]')
          const step1 = document.querySelector('details[data-step="step1"]')
          const select = document.querySelector('select[name="ascendancy-class"]')
          const optgroups = Array.from(select?.querySelectorAll('optgroup') ?? []).map(g => g.label)
          const options = Array.from(select?.querySelectorAll('optgroup option') ?? []).map(o => o.value)
          const firstCard = document.querySelector('.generated-card')
          const avgDps = Number((firstCard?.querySelector('.generated-stats dd strong')?.innerText?.trim() ?? '').replace(/,/g, '')) || 0
          return {
            hasStep0: Boolean(step0),
            step0BeforeStep1: Boolean(step0 && step1 && step0.getBoundingClientRect().top < step1.getBoundingClientRect().top),
            step0Height: Math.round(step0?.getBoundingClientRect().height ?? 0),
            selectValue: select?.value ?? null,
            badgeText: step0?.querySelector('[data-ascendancy-badge]')?.innerText?.trim() ?? '',
            optgroupsCount: optgroups.length,
            optionsCount: options.length,
            avgDps,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(initial.hasStep0, true, `${viewport.width}px: Step 0 renders`)
        assert.equal(initial.step0BeforeStep1, true, `${viewport.width}px: Step 0 sits above Step 1`)
        assert.ok(initial.step0Height > 0 && initial.step0Height < (viewport.width >= 1280 ? 280 : 380), `${viewport.width}px: compact initial Step 0 height (${initial.step0Height}px)`)
        assert.ok(initial.avgDps > 0, `${viewport.width}px: baseline Avg DPS is strictly positive (${initial.avgDps})`)
        assert.equal(initial.selectValue, '', `${viewport.width}px: defaults to Not ascended yet`)
        assert.equal(initial.badgeText, 'Not ascended yet')
        assert.equal(initial.optgroupsCount, 10, `${viewport.width}px: all 10 PoE2 1.0.0 base classes present`)
        assert.equal(initial.optionsCount, 27, `${viewport.width}px: all 27 named PoE2 1.0.0 ascendancies present`)
        assert.equal(initial.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow on initial Step 0`)

        // Choose Infernalist -> Hound unlocks in Step 2, check drawer height + overflow; check Lich drawer height + overflow; Clear ascendancy returns focus to picker.
        await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="ascendancy-quick-infernalist"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        })()`)
        const infState = await cdp.evaluate(page.sessionId, `(() => ({
          houndUnlocked: Boolean(document.querySelector('input[name="hound-presence"]')),
          step0Height: Math.round(document.querySelector('section[data-step="step0"]')?.getBoundingClientRect().height ?? 0),
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }))()`)
        assert.equal(infState.houndUnlocked, true, `${viewport.width}px: Infernalist unlocks Infernal Hound in Step 2`)
        assert.ok(infState.step0Height > initial.step0Height, `${viewport.width}px: Infernalist drawer expands Step 0 (${initial.step0Height}px -> ${infState.step0Height}px)`)
        assert.equal(infState.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow with Infernalist drawer open`)

        await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="ascendancy-quick-lich"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        })()`)
        const lichState = await cdp.evaluate(page.sessionId, `(() => ({
          step0Height: Math.round(document.querySelector('section[data-step="step0"]')?.getBoundingClientRect().height ?? 0),
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }))()`)
        assert.ok(lichState.step0Height > initial.step0Height, `${viewport.width}px: Lich drawer expands Step 0 (${initial.step0Height}px -> ${lichState.step0Height}px)`)
        assert.equal(lichState.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow with Lich drawer open`)

        await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="clear-ascendancy"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        })()`)
        const afterClear = await cdp.evaluate(page.sessionId, `(() => ({
          selectValue: document.querySelector('select[name="ascendancy-class"]')?.value ?? null,
          activeName: document.activeElement?.getAttribute?.('name') ?? '',
        }))()`)
        assert.equal(afterClear.selectValue, '', `${viewport.width}px: Clear ascendancy resets to Not ascended yet`)
        assert.equal(afterClear.activeName, 'ascendancy-class', `${viewport.width}px: Clear ascendancy returns keyboard focus to Step 0 picker`)

        // Re-select Infernalist then switch to Oracle -> Hound re-locks, honest notice renders, DPS stays strictly identical!
        await cdp.evaluate(page.sessionId, `(async () => {
          document.querySelector('button[name="ascendancy-quick-infernalist"]')?.click()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const select = document.querySelector('select[name="ascendancy-class"]')
          if (select) {
            select.value = 'oracle'
            select.dispatchEvent(new Event('change', { bubbles: true }))
          }
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const saveBtn = document.querySelector('button[name="save-inputs"]')
          saveBtn?.click()
        })()`)
        await cdp.until(page.sessionId, `location.search === '?v=4&asc=oracle' && (${searchSettled})`, `Oracle settled at ${viewport.width}px`)

        const oracleState = await cdp.evaluate(page.sessionId, `(() => {
          const notice = document.querySelector('.ascendancy-notice')
          const firstCard = document.querySelector('.generated-card')
          const avgDps = Number((firstCard?.querySelector('.generated-stats dd strong')?.innerText?.trim() ?? '').replace(/,/g, '')) || 0
          return {
            selectValue: document.querySelector('select[name="ascendancy-class"]')?.value ?? '',
            badgeText: document.querySelector('[data-ascendancy-badge]')?.innerText?.trim() ?? '',
            noticeStatus: notice?.getAttribute('data-ascendancy-status') ?? '',
            noticeText: notice?.innerText?.trim() ?? '',
            houndVisible: Boolean(document.querySelector('input[name="hound-presence"]')),
            avgDps,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(oracleState.selectValue, 'oracle')
        assert.equal(oracleState.badgeText, 'Druid · Oracle')
        assert.equal(oracleState.noticeStatus, 'unmodeled-minion-spirit')
        assert.match(oracleState.noticeText, /Oracle.*not modeled yet/)
        assert.doesNotMatch(oracleState.noticeText, /;/)
        assert.equal(oracleState.houndVisible, false, `${viewport.width}px: switching from Infernalist to Oracle re-locks Hound`)
        assert.equal(oracleState.avgDps, initial.avgDps, `${viewport.width}px: Oracle produces identical Avg DPS to Not ascended yet`)
        assert.equal(oracleState.pageOverflow, 0, `${viewport.width}px: zero horizontal overflow with Oracle notice`)

        // Reload bare URL in the same BrowserContext restores saved Oracle from localStorage; Reset clears back to Not ascended yet.
        if (viewport.width === 1280) {
          await cdp.send('Page.navigate', { url: `${server.origin}/` }, page.sessionId)
          await cdp.until(page.sessionId, `document.readyState === 'complete' && Boolean(document.querySelector('#minion-planning')) && (${searchSettled})`, 'reloaded Oracle settled')
          const restored = await cdp.evaluate(page.sessionId, `(() => ({
            selectValue: document.querySelector('select[name="ascendancy-class"]')?.value ?? '',
            noticeText: document.querySelector('.ascendancy-notice')?.innerText?.trim() ?? '',
          }))()`)
          assert.equal(restored.selectValue, 'oracle', 'Reload restores saved Oracle ascendancy from localStorage')
          assert.match(restored.noticeText, /Oracle.*not modeled yet/)

          // Switch to neutral Stormweaver and check neutral confirmation.
          await cdp.evaluate(page.sessionId, `(async () => {
            const select = document.querySelector('select[name="ascendancy-class"]')
            if (select) {
              select.value = 'stormweaver'
              select.dispatchEvent(new Event('change', { bubbles: true }))
            }
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          })()`)
          const stormState = await cdp.evaluate(page.sessionId, `(() => ({
            status: document.querySelector('.ascendancy-notice')?.getAttribute('data-ascendancy-status') ?? '',
            text: document.querySelector('.ascendancy-notice')?.innerText?.trim() ?? '',
          }))()`)
          assert.equal(stormState.status, 'none')
          assert.match(stormState.text, /No persistent minion or Spirit ascendancy nodes in 1\.0\.0/)
          assert.doesNotMatch(stormState.text, /;/)

          // Reset clears ascendancy back to Not ascended yet.
          await cdp.evaluate(page.sessionId, `(() => {
            document.querySelector('button.setup-sidebar-reset')?.click()
          })()`)
          await cdp.until(page.sessionId, `location.search === '' && (${searchSettled})`, 'reset settled')
          const resetVal = await cdp.evaluate(page.sessionId, `document.querySelector('select[name="ascendancy-class"]')?.value ?? null`)
          assert.equal(resetVal, '', 'Reset restores Not ascended yet')
        }

        // Fresh shared URL ?v=4&asc=blood-mage restores Blood Mage cleanly (and v=2 link ?v=2&asc=blood-mage keeps fw=0).
        const sharedPage = await cdp.openPage(`${server.origin}/?v=4&asc=blood-mage`, viewport)
        try {
          await cdp.until(sharedPage.sessionId, searchSettled, `shared Blood Mage URL settled at ${viewport.width}px`)
          const sharedState = await cdp.evaluate(sharedPage.sessionId, `(() => ({
            selectValue: document.querySelector('select[name="ascendancy-class"]')?.value ?? '',
            noticeText: document.querySelector('.ascendancy-notice')?.innerText?.trim() ?? '',
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }))()`)
          assert.equal(sharedState.selectValue, 'blood-mage')
          assert.match(sharedState.noticeText, /Blood Mage minion effects.*not modeled yet/)
          assert.equal(sharedState.pageOverflow, 0, `${viewport.width}px: zero overflow on shared Blood Mage URL`)
        } finally {
          await sharedPage.close()
        }

        assert.deepEqual(page.consoleErrors, [], `${viewport.width}px: zero console errors`)
        assert.deepEqual(page.pageErrors, [], `${viewport.width}px: zero uncaught page errors`)
      } finally {
        await page.close()
      }
    }
  })

  test('Step 0 Where are you? stage picker updates Step 1/2 inputs and results, keeps manual edits, restores Reset and old links cleanly across 390px, 1279px, 1280px, and 1607px', { timeout: 120000 }, async t => {
    if (!chrome) { t.skip('Chrome/Chromium unavailable; set CHROME_BIN to enable the browser check'); return }
    const directory = mkdtempSync(join(tmpdir(), 'poe2-step0-stage-browser-'))
    const server = await serveDist()
    const cdp = await openCdpChrome(directory)
    t.after(async () => {
      await cdp.close()
      await server.close()
      rmSync(directory, { recursive: true, force: true })
    })
    const searchSettled = `document.querySelector('.search-progress-heading strong')?.textContent === 'Search complete' && document.querySelectorAll('.generated-card').length > 0`
    const viewports = [
      { width: 390, height: 844, mobile: true },
      { width: 1279, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1607, height: 900, mobile: false },
    ]
    for (const viewport of viewports) {
      const page = await cdp.openPage(`${server.origin}/`, viewport)
      try {
        await cdp.until(page.sessionId, searchSettled, `Stage picker initial settled at ${viewport.width}px`)
        const initialComparisonMs = await cdp.evaluate(page.sessionId, 'Math.round(performance.now())')
        t.diagnostic(`${viewport.width}px: 220 Spirit initial comparison visible ${initialComparisonMs} ms after navigation`)
        const initial = await cdp.evaluate(page.sessionId, `(() => {
          const step2 = document.querySelector('details[data-step="step2"]')
          if (step2) step2.open = true
          const form = document.querySelector('#minion-planning')
          const stageBtns = Array.from(document.querySelectorAll('[data-stage-picker] button[data-stage]')).map(b => ({
            id: b.getAttribute('data-stage'),
            label: b.innerText.trim(),
            pressed: b.getAttribute('aria-pressed'),
          }))
          const caption = document.querySelector('[data-stage-caption]')?.innerText?.trim() ?? ''
          const defaultsHint = document.querySelector('[data-defaults-hint]')
          return {
            stageBtns,
            caption,
            defaultsHintStage: defaultsHint?.getAttribute('data-defaults-hint') ?? '',
            defaultsHintText: defaultsHint?.innerText?.trim() ?? '',
            spiritHintText: document.querySelector('[data-spirit-hint]')?.textContent?.trim() ?? '',
            gemLevelHintText: document.querySelector('[data-gem-level-hint]')?.textContent?.trim() ?? '',
            spirit: form?.elements?.namedItem('spirit')?.value ?? '',
            lvl: form?.elements?.namedItem('effective-level')?.value ?? '',
            bonus: form?.elements?.namedItem('gem-level-bonus')?.value ?? '',
            rattlingChecked: Boolean(document.querySelector('input[name="sceptre-type"][value="rattling"]')?.checked),
            houndVisible: Boolean(document.querySelector('input[name="hound-presence"]')),
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.deepEqual(initial.stageBtns, [
          { id: 'early-campaign', label: 'Early campaign', pressed: 'true' },
          { id: 'late-campaign', label: 'Late campaign', pressed: 'false' },
          { id: 'early-maps', label: 'Early maps', pressed: 'false' },
          { id: 'endgame', label: 'Endgame', pressed: 'false' },
        ], `${viewport.width}px: all 4 progression stages render with Early campaign active`)
        assert.match(initial.caption, /Starting assumptions: Lv 7, \+1 minion level, 220 Spirit, Rattling Sceptre \(2 free Warriors\)\. All values stay editable below\./)
        assert.doesNotMatch(initial.caption, /;/)
        assert.equal(initial.defaultsHintStage, 'early-campaign')
        assert.equal(initial.defaultsHintText, 'Early campaign starting assumptions. Starts at 220 Spirit, gem level 7, +1 minion level, and Rattling Sceptre (2 free Warriors). All values stay editable.')
        assert.equal(initial.spiritHintText, "Your character's total Spirit available for minions. Starts at 220 (early campaign default).")
        assert.equal(initial.gemLevelHintText, "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked. Starts at 7 (early campaign default).")
        assert.equal(initial.spirit, '220')
        assert.equal(initial.lvl, '7')
        assert.equal(initial.bonus, '1')
        assert.equal(initial.rattlingChecked, true)
        assert.equal(initial.houndVisible, false)
        assert.equal(initial.pageOverflow, 0, `${viewport.width}px: zero overflow on initial stage picker`)

        // Click each stage -> verify exact inputs, honest caption, dynamic Step 1/2 hints, zero overflow, and updated search URL.
        const stagesToTest = [
          ['late-campaign', 'Late campaign', '13', '3', '320', '?v=4&stage=late-campaign&spirit=320&lvl=13&bonus=3'],
          ['early-maps', 'Early maps', '15', '5', '380', '?v=4&stage=early-maps&spirit=380&lvl=15&bonus=5'],
          ['endgame', 'Endgame', '19', '8', '440', '?v=4&stage=endgame&spirit=440&lvl=19&bonus=8'],
        ]
        for (const [id, label, lvl, bonus, spirit, expectedSearch] of stagesToTest) {
          await cdp.evaluate(page.sessionId, `(() => {
            document.querySelector('button[name="stage-${id}"]')?.click()
          })()`)
          await cdp.until(page.sessionId, `location.search === '${expectedSearch}' && (${searchSettled})`, `${id} settled at ${viewport.width}px`)
          const picked = await cdp.evaluate(page.sessionId, `(() => {
            const form = document.querySelector('#minion-planning')
            const defaultsHint = document.querySelector('[data-defaults-hint]')
            return {
              pressed: document.querySelector('button[name="stage-${id}"]')?.getAttribute('aria-pressed'),
              caption: document.querySelector('[data-stage-caption]')?.innerText?.trim() ?? '',
              defaultsHintStage: defaultsHint?.getAttribute('data-defaults-hint') ?? '',
              defaultsHintText: defaultsHint?.innerText?.trim() ?? '',
              spiritHintText: document.querySelector('[data-spirit-hint]')?.textContent?.trim() ?? '',
              gemLevelHintText: document.querySelector('[data-gem-level-hint]')?.textContent?.trim() ?? '',
              spirit: form?.elements?.namedItem('spirit')?.value ?? '',
              lvl: form?.elements?.namedItem('effective-level')?.value ?? '',
              bonus: form?.elements?.namedItem('gem-level-bonus')?.value ?? '',
              rattlingChecked: Boolean(document.querySelector('input[name="sceptre-type"][value="rattling"]')?.checked),
              pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            }
          })()`)
          assert.equal(picked.pressed, 'true', `${viewport.width}px: ${id} active`)
          assert.equal(picked.lvl, lvl, `${viewport.width}px: ${id} Lv ${lvl}`)
          assert.equal(picked.bonus, bonus, `${viewport.width}px: ${id} +${bonus}`)
          assert.equal(picked.spirit, spirit, `${viewport.width}px: ${id} ${spirit} Spirit`)
          assert.equal(picked.rattlingChecked, true, `${viewport.width}px: ${id} Rattling Sceptre`)
          assert.equal(picked.defaultsHintStage, id, `${viewport.width}px: ${id} updates data-defaults-hint`)
          assert.equal(
            picked.defaultsHintText,
            `${label} starting assumptions. Starts at ${spirit} Spirit, gem level ${lvl}, +${bonus} minion levels, and Rattling Sceptre (2 free Warriors). All values stay editable.`,
            `${viewport.width}px: ${id} updates Step 1 defaults-hint copy`,
          )
          assert.equal(
            picked.spiritHintText,
            `Your character's total Spirit available for minions. Starts at ${spirit} (${label} preset).`,
            `${viewport.width}px: ${id} updates Step 1 Spirit hint`,
          )
          assert.equal(
            picked.gemLevelHintText,
            `Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked. Starts at ${lvl} (${label} preset).`,
            `${viewport.width}px: ${id} updates Step 2 Gem level hint`,
          )
          assert.doesNotMatch(`${picked.caption}\n${picked.defaultsHintText}\n${picked.spiritHintText}\n${picked.gemLevelHintText}`, /;/)
          assert.equal(picked.pageOverflow, 0, `${viewport.width}px: zero overflow on ${id}`)
        }

        // Manual edit after picking Endgame sticks cleanly, hides defaults-hint, drops "Starts at ..." tails, and shows Endgame (edited); Reset restores Early campaign + Rattling + hints.
        await cdp.evaluate(page.sessionId, `(() => {
          const spiritInput = document.querySelector('#minion-planning input[name="spirit"]')
          spiritInput.value = '375'
          spiritInput.dispatchEvent(new Event('input', { bubbles: true }))
        })()`)
        await cdp.until(page.sessionId, `location.search === '?v=4&stage=endgame&spirit=375&lvl=19&bonus=8' && (${searchSettled})`, `Endgame edited settled at ${viewport.width}px`)
        const edited = await cdp.evaluate(page.sessionId, `(() => {
          const form = document.querySelector('#minion-planning')
          return {
            spirit: form?.elements?.namedItem('spirit')?.value ?? '',
            lvl: form?.elements?.namedItem('effective-level')?.value ?? '',
            bonus: form?.elements?.namedItem('gem-level-bonus')?.value ?? '',
            statusBadge: document.querySelector('[data-stage-status]')?.innerText?.trim() ?? '',
            caption: document.querySelector('[data-stage-caption]')?.innerText?.trim() ?? '',
            defaultsHintPresent: Boolean(document.querySelector('[data-defaults-hint]')),
            spiritHintText: document.querySelector('[data-spirit-hint]')?.textContent?.trim() ?? '',
            gemLevelHintText: document.querySelector('[data-gem-level-hint]')?.textContent?.trim() ?? '',
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(edited.spirit, '375')
        assert.equal(edited.lvl, '19')
        assert.equal(edited.bonus, '8')
        assert.equal(edited.statusBadge, 'Endgame (edited)')
        assert.match(edited.caption, /Endgame \(edited\).*Your edits below are kept\./)
        assert.equal(edited.defaultsHintPresent, false, `${viewport.width}px: manual Spirit edit hides defaults-hint`)
        assert.equal(edited.spiritHintText, "Your character's total Spirit available for minions.")
        assert.equal(edited.gemLevelHintText, "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked.")
        assert.doesNotMatch(`${edited.caption}\n${edited.spiritHintText}\n${edited.gemLevelHintText}`, /;/)
        assert.equal(edited.pageOverflow, 0, `${viewport.width}px: zero overflow on edited stage`)

        await cdp.evaluate(page.sessionId, `(() => {
          document.querySelector('button.setup-sidebar-reset')?.click()
        })()`)
        await cdp.until(page.sessionId, `location.search === '' && (${searchSettled})`, `Reset from edited stage settled at ${viewport.width}px`)
        const afterReset = await cdp.evaluate(page.sessionId, `(() => {
          const form = document.querySelector('#minion-planning')
          const defaultsHint = document.querySelector('[data-defaults-hint]')
          return {
            earlyPressed: document.querySelector('button[name="stage-early-campaign"]')?.getAttribute('aria-pressed'),
            spirit: form?.elements?.namedItem('spirit')?.value ?? '',
            lvl: form?.elements?.namedItem('effective-level')?.value ?? '',
            bonus: form?.elements?.namedItem('gem-level-bonus')?.value ?? '',
            rattlingChecked: Boolean(document.querySelector('input[name="sceptre-type"][value="rattling"]')?.checked),
            houndVisible: Boolean(document.querySelector('input[name="hound-presence"]')),
            defaultsHintStage: defaultsHint?.getAttribute('data-defaults-hint') ?? '',
            defaultsHintText: defaultsHint?.innerText?.trim() ?? '',
            spiritHintText: document.querySelector('[data-spirit-hint]')?.textContent?.trim() ?? '',
            gemLevelHintText: document.querySelector('[data-gem-level-hint]')?.textContent?.trim() ?? '',
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          }
        })()`)
        assert.equal(afterReset.earlyPressed, 'true')
        assert.equal(afterReset.spirit, '220')
        assert.equal(afterReset.lvl, '7')
        assert.equal(afterReset.bonus, '1')
        assert.equal(afterReset.rattlingChecked, true)
        assert.equal(afterReset.houndVisible, false)
        assert.equal(afterReset.defaultsHintStage, 'early-campaign')
        assert.equal(afterReset.defaultsHintText, 'Early campaign starting assumptions. Starts at 220 Spirit, gem level 7, +1 minion level, and Rattling Sceptre (2 free Warriors). All values stay editable.')
        assert.equal(afterReset.spiritHintText, "Your character's total Spirit available for minions. Starts at 220 (early campaign default).")
        assert.equal(afterReset.gemLevelHintText, "Sets every minion you haven't changed in the Minion pool. Also decides which skills are unlocked. Starts at 7 (early campaign default).")
        assert.equal(afterReset.pageOverflow, 0, `${viewport.width}px: zero overflow after Reset`)

        // Check omitted budgets and stage provenance on old links at the desktop breakpoint.
        if (viewport.width === 1280) {
          for (const [version, rattling, status] of [['2', false, 'Customized'], ['3', true, 'Endgame (edited)']]) {
            const legacyPage = await cdp.openPage(`${server.origin}/?v=${version}&stage=endgame`, viewport)
            try {
              await cdp.until(legacyPage.sessionId, searchSettled, `v=${version} link settled in Chrome`)
              const legacy = await cdp.evaluate(legacyPage.sessionId, `(() => ({
                spirit: document.querySelector('#minion-planning input[name="spirit"]')?.value ?? '',
                bonus: document.querySelector('#minion-planning input[name="gem-level-bonus"]')?.value ?? '',
                rattling: Boolean(document.querySelector('input[name="sceptre-type"][value="rattling"]')?.checked),
                status: document.querySelector('[data-stage-status]')?.innerText?.trim() ?? '',
                defaultsHintPresent: Boolean(document.querySelector('[data-defaults-hint]')),
                houndVisible: Boolean(document.querySelector('input[name="hound-presence"]')),
              }))()`)
              assert.deepEqual(legacy, { spirit: '100', bonus: '0', rattling, status, defaultsHintPresent: false, houndVisible: false }, `legacy v=${version} restores its saved assumptions`)
            } finally {
              await legacyPage.close()
            }
          }
        }

        assert.deepEqual(page.consoleErrors, [], `${viewport.width}px: zero console errors`)
        assert.deepEqual(page.pageErrors, [], `${viewport.width}px: zero uncaught page errors`)
      } finally {
        await page.close()
      }
    }
  })
} else {
  try {
    const url = parseSmokeUrlArg()
    const report = await runDeployedSmoke(url)
    console.log(`Deployed smoke passed for ${report.url}`)
    for (const vp of report.viewports) {
      const shareQuery = new URL(vp.shareUrl).search
      console.log(`  PASS [${vp.label} ${vp.width}x${vp.height}] zero console/page errors, zero /api/build requests, patch badge visible, default Compare rendered ${vp.cardCount} cards (0 overflow), share round-trip (${shareQuery}) restored Spirit=${vp.restoredSpirit} with ${vp.restoredCardCount} cards`)
    }
    process.exit(0)
  } catch (error) {
    console.error(`Deployed smoke FAILED: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
