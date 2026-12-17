import { For, onCleanup, onMount, type JSX } from 'solid-js'
import { REPO_URL } from './issue-link'

export { REPO_URL }
export const ISSUES_CHOOSE_URL = `${REPO_URL}/issues/new/choose`
export const REFERENCES_URL = `${REPO_URL}/blob/main/REFERENCES.md`

interface FaqItem {
  id: string
  question: string
  answer: () => JSX.Element
}

const faqItems: readonly FaqItem[] = [
  {
    id: 'faq-about',
    question: 'What is Summoner of Exile?',
    answer: () => (
      <p>
        A free, open-source (MIT) PoE2 Minion Calculator, formerly Path of Summoner. Enter your Spirit, gem levels and available skills to rank the strongest lineups for your budget.
      </p>
    ),
  },
  {
    id: 'faq-data',
    question: 'Where do the numbers come from?',
    answer: () => (
      <p>
        Minion stats, Spirit costs and support gems come from Path of Building PoE2's 1.0 game-data export, official GGG patch notes and firsthand tests. Every source, patch date and open question is listed in{' '}
        <a href={REFERENCES_URL} target="_blank" rel="noopener noreferrer">REFERENCES.md</a> on GitHub. Hover, focus or tap In-game recs on any minion in the Minion pool or an expanded ranked lineup card to inspect PoE2's official Tier 1–5 Recommended Support Gems (shared from Bind Spectre for Spectre species) and see which ones are Modeled for that minion versus Not scored here or Not modeled. Use Super copy on any ranked lineup card to copy a self-contained Markdown report with every active input, formula with numbers filled in, comparison against the next ranked lineup, and grouped sources.
      </p>
    ),
  },
  {
    id: 'faq-spirit-cost',
    question: 'Why is my in-game Spirit cost different?',
    answer: () => (
      <p>
        Skeletal minions and companions use 1.0 tables. Vaal Guard (32), Plague Harvester (60) and Forgotten Stag (65) use GhazzyTV 1.0 creator observations (2026-12-13, base vs build-reduced Spirit unknown), while other Bind Spectre defaults still use PoB2's pre-1.0 formula until 1.0 species costs are verified. Bones of Ullr and passive tree reservation presets (Lord of Horrors, Easy Going, Evocational Practitioner, The Noble Wolf, three +2% Spirit Reservation Efficiency small nodes and Companion Reservation +8%) in Step 1 also change your in-game cost. Enter the exact base Spirit shown on any gem under Custom base Spirit on your gems in Advanced assumptions.
      </p>
    ),
  },
  {
    id: 'faq-not-modeled',
    question: "What isn't modeled?",
    answer: () => (
      <p>
        Triggered command skills (like Gas Arrow, Explosive Demise and Death Storm), your own player damage, enemy aggro and real minion or player survival are not scored. Skeletal Frost Mage's Command: Ice Armour is off by default and has an opt-in Durability-only uptime input under Advanced assumptions (40% less Hit damage taken, 4 m area assumed, retaliation and cast time unscored). Unentered gear mods and passives, sceptre ally Elemental Resistances, Accuracy, Crit and Life Regeneration, persistent supports (like Clarity or Vitality) socketed into a Stoic Sceptre's Discipline aura, active skill gem and equipment attribute requirements, and supports on non-minion skills are left out too. You can also expand Unique items (optional) in Step 1 to fill editable inputs from verified 1.0.0 Class A minion and Spirit uniques (such as Enfolding Dawn, Bones of Ullr, Chober Chaber, Bonemeld, Carrion Call, Leer Cast, Siegebreaker and Guiding Palm) using their conservative rolled-range midpoints without double-counting, while uniques that need new modeled mechanics stay out of the picker and are cataloged in REFERENCES.md. You can enter optional sceptre ally mods (increased Damage, Attack Speed, Cast Speed, added Attack damage and Minions increased max Life) under Sceptre ally mods in Step 1, and optional Infernalist or Lich ascendancy nodes under Ascendancy in Step 1 (for Infernalist, Minion Damage +15% and Minion Life +12% are scored additively with sceptre mods, Beidat's Will, Loyal Hellhound and Loyal Pack stay in the Spirit helper and Minion pool, and Vassal of K'Tash, Infernal Covenant and Minion Revive Speed remain unscored notes. For Lich, Necromantic Conduit Unholy Might 30% Extra Chaos and Blackened Heart +4% magnitude per 100 Max Mana are scored only with your explicit uptime % and Maximum Mana inputs and never assume uptime, while Rupture the Soul, Incessant Cacophony and Crystalline Phylactery remain unscored notes). If you only have certain uncut skill gems, uncut support gem levels, or limited Strength, Dexterity or Intelligence for supports, enter them under Skill gems by level beside Gem level and Support gems by level in Step 2 (marking any abundant level Unlimited), plus optional Support attribute limits so the search matches your owned gems. Skill gems by level applies to Uncut Skill Gem minions and Bind Spectre species (one skill gem summons one minion type, and one Level 7+ gem per Spectre species), while Ravenous Swarm, Wolf Pack and Rhoa Companion (Uncut Spirit Gems), sceptre-granted Skeletal Warriors, and Ascendancy-granted Infernal Hound do not use those gems.
      </p>
    ),
  },
  {
    id: 'faq-score',
    question: 'What do Score, Power and Durability mean?',
    answer: () => (
      <p>
        Score (0–100) is relative to the best option for your current inputs. It blends modeled DPS, Durability and timely first Freeze using your chosen Priority, and each lineup card shows its exact formula. After the top lineups render, a background check reruns the distinct sensitivity presets (best supports per composition) to add two trustworthiness markers without slowing down the initial search: an About as good as #1 pill when a lineup either beats #1 in at least one sensitivity preset or sits within the search's derived near-tie band (the median positive within-case margin shift from #1 across distinct presets, never averaging raw scores across cases), and a preset stability badge (Holds #N across X/X presets or Rank depends on assumptions, naming the preset and showing outside top 10 when omitted rather than inventing a rank). Preset stability reflects sensitivity across the declared assumption presets and is not a probability of survival or in-game accuracy. Power (area level N) gives an absolute area-level ceiling across L1–85 — the lower of your damage ceiling and minion holding ceiling — so you can compare lineups even when inputs change. Durability compares an army's minion HP pool (including optional Stoic Sceptre Discipline Total ES at 0 native Spirit when enabled in Step 1 and opt-in Ice Armour hit-damage reduction under Advanced assumptions) against the highest pool in that search, and card summary chips, Copy's Score formula and CLI score columns follow your active Priority weights (with raw diagnostic lines retained where helpful). None of these measure real survival. When Rattling Sceptre's free Skeletal Warriors are active in default partial-support mode without a custom Target Life, ranked lineups always include them instead of repeating weaker Warrior-free rows. Custom Target Life, Require full support sets and the Check my current army sandbox still accept Warrior-free armies.
      </p>
    ),
  },
  {
    id: 'faq-armour-break',
    question: 'How do the fight horizon, Armour Break uptime and ramped Rage work?',
    answer: () => (
      <p>
        Both derived Armour Break uptime and default Rage I and II ramp-up share the editable Fight horizon (Armour Break & Rage) input under Advanced assumptions (default 15 s, range 1–300 s). For Armour Break, Fully Broken Armour uptime is derived from modeled break time as max(0, 1 − break time / horizon) at the Rare/Unique 1x rate (or fixed via the optional manual uptime % override). Neither Armour Demolisher I/II nor Corrosion gets invented flat DPS, so faster breaking earns real score when Armour Break is the bottleneck, and Corrosion automatically scales with boosted Poison DPS from Escalating Poison, Deadly Poison I/II and Swift Affliction I/II on Poison-inflicting minions like Ravenous Swarm. For Rage I (Tier 1, 3 Rage per melee hit, 10 hits to cap) and Rage II (Tier 4, 5 Rage per melee hit, 6 hits to cap), both share the Rage family up to 30 Rage (1% more Attack Damage per Rage, 0.5 s gain ICD, 4 s decay delay and 5 Rage/s decay), and each minion actor ramps its own independent Rage pool from 0 Rage on hit 1 over the fight horizon (modeling assumptions: only subsequent hits benefit from granted Rage, uniform hit spacing and fresh-pull start for both DPS and First Freeze). Attack speed modifiers (Rapid Attacks I/II, Heavy Swing and sceptre ally Attack Speed) directly change average Rage in ramped mode, while an optional Rage mode selector lets you switch to steady-state 30 Rage (×1.30 for both tiers) whenever you want to compare sustained-cap fights. Skeletal Reaver's intrinsic per-Rage Attack Speed and quality Rage effect remain separate and unscored.
      </p>
    ),
  },
  {
    id: 'faq-area-power',
    question: 'What do Power (area level) and the Area-level kill and hold estimate show?',
    answer: () => (
      <p>
        Every ranked lineup card and feasible sandbox army shows an absolute Power headline (Power: area level N) plus whether it is limited by damage, limited by holding, or limited by damage and holding. Power takes the lower of two L1–85 area-level ceilings based on your editable targets: the highest area level where modeled single-target DPS kills a Rare (8×) within your Rare kill-time target (default 5 s, range 0.5–120 s), and the highest area level where your targetable Available minion HP pool holds at least your Minion hold target (default 30 s, range 1–600 s) against a single 1× baseline Normal attacker. Low-medium confidence monster DPS assumption: baseline hold divides Available minion HP pool by 1× DefaultMonsterStats.Damage from PoE2 1.0 tables, treating that table value as per-second attacker DPS even though game data does not prove per-second versus per-hit units. Both targets are user preferences, not game rules, and editing either updates every card and drawer live without rerunning the search. Open Area-level kill and hold estimate inside any expanded lineup card or feasible sandbox army to inspect estimated single-target kill times for Normal (1×), Magic (2.48×), Rare (8×) and Generic Unique (29×) monsters plus baseline minion hold time across area levels 1–85, and compare continuous average DPS against deterministic discrete-hit kill time, effective DPS after overkill, expected hits and overkill waste % (assuming a single rate-weighted periodic hit mixture, a half-interval first-hit wait, uniform hit rolls, continuous Poison DoT starting at the first hit and single-target focus). You can also use the opt-in Results order selector above the ranked cards to re-order the shown top lineups by Highest Power level or fastest discrete Normal or Rare kill time without rerunning the search, while keeping each card's Score rank and keeping average DPS as the default ranking basis. It updates monster Life, Armour and single-attacker baseline DPS by area level from PoE2 1.0 tables while keeping your active enemy resistance assumptions, any optional Endgame boss preset you select in Step 1 (8 pinned 1.0.0.1 map and pinnacle bosses from pinned monster variety, MonsterTypes and MonsterResistances tables, showing Boss kill time, discrete hits, Armour Break time and a low-confidence boss hold baseline while leaving Atlas +1 to +4 tiers, boss skill multipliers and slams, fight phases, invulnerability windows and boss Energy Shield unmodeled), and any optional Map modifiers you set in Step 1 (pinned 1.0.0.1 Waystone Elemental Resistances capped at 75% before Elemental Penetration, More Monster Life without scaling Freeze Poise, Increased Ailment Threshold, Reduced Extra Crit Damage, and multiplicative Monster Damage, Speed and Extra Damage scaling generic unmitigated baseline attacker DPS). PoE2 1.0.0.1 Waystones have no damage reflect or ailment immunity. It is an offence and minion-pool estimate only, never a survival claim or guaranteed player survivability: Generic Unique excludes per-boss variety multipliers and bespoke boss skills, and player defences, minion resistances, monster variety multipliers, multi-attacker packs and AoE, pack AI focus-splitting, Cleric heals and revives, aggro, body-blocking, unmodeled map mods (such as Monster Effectiveness / Toughness on Waystone affixes, Monsters are Armoured — use Target armour override — Extra Energy Shield, Curse zones, Ground effects and monster Elemental Penetration) and player damage remain unmodeled.
      </p>
    ),
  },
  {
    id: 'faq-levels',
    question: 'How do I set different levels per minion?',
    answer: () => (
      <p>
        Open Minion pool in Step 2 and use the level steppers next to each minion, or the shared Bind Spectre stepper above the Spectre list. Base Gem level and Skill gems by level cover Uncut Skill Gem engraving levels 1–20 and decide which skills are unlocked, while + Minion skill levels, Minion Mastery (+1 to Level of Supported Minion Skills, Tier 5 Intelligence support, capped at Lv 40), and custom per-skill levels scale effective combat levels up to 40 (including Spirit reservation drops across breakpoints, actor damage, Life, Wolf Pack and Ravenous Swarm caps, and Swarm Armour Break). For Skeletal Warrior, enter the printed sceptre level (1–20) and your + Minion skill levels adds on top automatically (for example, a Level 20 sceptre with +6 scores as Level 26). Other custom levels are final (1–40) and include your + Minion skill levels. Custom levels stay set when you change Gem level, and Reset all levels returns everything to auto.
      </p>
    ),
  },
  {
    id: 'faq-no-lineups',
    question: 'Why do I see no lineups?',
    answer: () => (
      <p>
        This usually means your Spirit is too low for any enabled minion, pinned minions cannot fit together, or Require full support sets is on with a support limit or support pool that cannot fill every socket. Step 3 prints the exact reason above the results so you know what to change.
      </p>
    ),
  },
  {
    id: 'faq-pob',
    question: 'Can I import from Path of Building or export to the in-game Build Planner?',
    answer: () => (
      <p>
        Yes. Open Import from Path of Building (PoB2) in Step 1 and paste a PoB2 code to prefill your setup and load your mapped minions into Check my current army. Each ranked lineup card and the sandbox have a Copy PoB button to export a PoB2 code. Ranked lineup cards also have a Download .build button for GGG's experimental in-game Build Planner — place the file in Documents/My Games/Path of Exile 2/BuildPlanner or upload it at pathofexile2.com/my-account/builds. Sceptre-granted Skeletal Warriors and Ascendancy-granted Infernal Hounds are recorded in the build description because .build skills only accept Uncut Skill and Spirit Gems, and Bind Spectre entries name their species in additional_text.
      </p>
    ),
  },
  {
    id: 'faq-privacy',
    question: 'Does it send my data anywhere?',
    answer: () => (
      <p>
        No. There is no backend. Calculations and PoB2 imports run in your browser. Saved inputs stay in your browser's storage, and share links keep your setup in the page URL.
      </p>
    ),
  },
  {
    id: 'faq-report',
    question: 'How do I report a wrong number or suggest something?',
    answer: () => (
      <p>
        Every ranked lineup card has a prefilled Report a problem link that opens GitHub with your setup, lineup and calculation trace filled in, and you can also use{' '}
        <a href={ISSUES_CHOOSE_URL} target="_blank" rel="noopener noreferrer">Report a problem</a>{' '}
        in the footer to pick a template (a free GitHub account is required). No GitHub account? Copy your share link and leave a comment on the YouTube channel videos with the link and what looks wrong.
      </p>
    ),
  },
  {
    id: 'faq-affiliation',
    question: 'Is this affiliated with GGG?',
    answer: () => (
      <p>
        No. Path of Exile, its game data, skill and monster names and icons belong to Grinding Gear Games. Summoner of Exile is a free fan project and is not affiliated with or endorsed by Grinding Gear Games.
      </p>
    ),
  },
]

export default function FaqSection() {
  const detailsById = new Map<string, HTMLDetailsElement>()

  const openFromHash = (rawHash: string) => {
    if (!rawHash || rawHash === '#') return
    let id = rawHash.slice(1)
    try { id = decodeURIComponent(id) } catch { return }
    const target = detailsById.get(id)
    if (!target) return
    target.open = true
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'start' })
    }
  }

  onMount(() => {
    openFromHash(globalThis.location?.hash ?? '')
    if (typeof globalThis.addEventListener !== 'function') return
    const onHashChange = () => openFromHash(globalThis.location?.hash ?? '')
    globalThis.addEventListener('hashchange', onHashChange)
    onCleanup(() => globalThis.removeEventListener('hashchange', onHashChange))
  })

  return (
    <section class="faq-section" id="faq" aria-labelledby="faq-title">
      <div class="faq-heading">
        <p class="eyebrow">Help</p>
        <h2 id="faq-title">Frequently asked questions</h2>
      </div>
      <div class="faq-list">
        <For each={faqItems}>
          {(item) => (
            <details
              id={item.id}
              class="faq-item"
              ref={el => { detailsById.set(item.id, el) }}
            >
              <summary class="faq-question">{item.question}</summary>
              <div class="faq-answer">
                {item.answer()}
                <p class="faq-permalink-row">
                  <a class="faq-permalink" href={`#${item.id}`} aria-label={`Direct link to ${item.question}`}>
                    Link to this answer
                  </a>
                </p>
              </div>
            </details>
          )}
        </For>
      </div>
    </section>
  )
}
