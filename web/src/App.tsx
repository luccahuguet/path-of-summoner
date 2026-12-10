import { minions } from './data'
import MinionOptions from './MinionOptions'

export default function App() {
  return (
    <div class="page">
      <header class="masthead">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">II</span>
          <span>
            <span class="brand-name">Path of <strong>Summoner</strong></span>
            <span class="brand-subtitle">Minion setup optimizer for Path of Exile 2</span>
          </span>
        </div>
      </header>

      <main>
        <MinionOptions />
      </main>

      <footer>
        Path of Summoner <span>·</span> Data source <code>data/minions.yml</code> <span>·</span> Patch {minions.planning_catalog.source.game_patch}
      </footer>
    </div>
  )
}
