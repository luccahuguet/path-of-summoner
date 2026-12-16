import { minions } from './data'
import FaqSection, { ISSUES_CHOOSE_URL, REPO_URL } from './FaqSection'
import MinionOptions from './MinionOptions'

export default function App() {
  return (
    <div class="page">
      <header class="masthead">
        <div class="brand">
          <span class="brand-name"><strong>Summoner</strong> of Exile</span>
          <span class="brand-subtitle">PoE2 Minion Calculator</span>
        </div>
        <div class="masthead-links">
          <a class="masthead-wiki-link" href="/wiki/">Wiki</a>
          <a class="masthead-guide-link" href="/wiki/guide/">Guide</a>
          <a
            class="masthead-source-link"
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="View Summoner of Exile source code on GitHub"
          >
            <svg class="masthead-github-icon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
            <span>Source</span>
          </a>
        </div>
      </header>

      <main>
        <MinionOptions />
        <FaqSection />
      </main>

      <footer>
        Summoner of Exile <span aria-hidden="true">·</span> Data source <code>data/minions.yml</code> <span aria-hidden="true">·</span> Patch {minions.planning_catalog.source.game_patch} <span aria-hidden="true">·</span> <a href="/wiki/">Wiki</a> <span aria-hidden="true">·</span> <a href="/wiki/guide/">Guide</a> <span aria-hidden="true">·</span> <a href="/wiki/developers/">Developers</a> <span aria-hidden="true">·</span> <a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a> <span aria-hidden="true">·</span> <a href={ISSUES_CHOOSE_URL} target="_blank" rel="noopener noreferrer">Report a problem</a>
      </footer>
    </div>
  )
}
