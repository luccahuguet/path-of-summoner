// Neutral synthetic planning journal for tests. It holds only generic campaign-stage
// stats in the PlanningJournal shape, so tests stay independent of any personal record.
export function createTestJournal() {
  return {
    character: { level: 38, spirit: 342, intelligence: 64 },
    reservation: { bones_of_ullr_efficiency_percent: 22 },
    equipment: {
      sceptre: { granted_skill: 'Level 6 Skeletal Warrior Minion' },
      shield: { granted_skill: 'Raise Shield' },
    },
    current_minions: {
      skeletal_warriors: 4,
      free_warriors_from_sceptre: 2,
      warrior_effective_level: null,
      warrior_support_sockets: null,
      warrior_supports: null,
      skeletal_frost_mages: {
        count: 6,
        effective_level: 7,
        quality: 20,
        support_sockets: 4,
        supports: ['Multishot II', 'Rapid Casting I', 'Cold Attunement', 'Deep Freeze'],
      },
    },
    selected_minion_setup: { army_id: 'sample-army', full_supports_assumed: true },
    skills: {
      skeletal_reaver: { unlocked: true, summoned: true, effective_level: null, support_sockets: null, supports: null },
      infernal_hound: { unlocked: true, effective_level: null, support_sockets: null, supports: null },
      bind_spectre: { unlocked: true, available_gems: 1, effective_level: null, bound_monster: 'Lightning Wraith', quality: 10, support_sockets: null },
    },
  }
}
