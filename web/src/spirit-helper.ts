export interface SpiritHelperInputs {
  campaign?: number
  sceptreBase?: number
  sceptreIncreasedPercent?: number
  amulet?: number
  bodyArmour?: number
  helmet?: number
  beidatsWillMaxLife?: number
  other?: number
}

export interface SpiritHelperBreakdown {
  campaign: number
  sceptre: number
  amulet: number
  bodyArmour: number
  helmet: number
  beidatsWill: number
  other: number
  total: number
}

function nonnegativeInteger(value: number | undefined, label: string): number {
  if (value === undefined) return 0
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a whole number 0 or greater.`)
  }
  return value
}

function nonnegativeFinite(value: number | undefined, label: string): number {
  if (value === undefined) return 0
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a number 0 or greater.`)
  }
  return value
}

export function calculateSpiritTotal(inputs: SpiritHelperInputs = {}): SpiritHelperBreakdown {
  const campaign = nonnegativeInteger(inputs.campaign, 'Campaign Spirit')
  const sceptreBase = nonnegativeInteger(inputs.sceptreBase, 'Sceptre base Spirit')
  const sceptreIncreasedPercent = nonnegativeFinite(inputs.sceptreIncreasedPercent, 'Sceptre increased Spirit %')
  const amulet = nonnegativeInteger(inputs.amulet, 'Amulet Spirit')
  const bodyArmour = nonnegativeInteger(inputs.bodyArmour, 'Body Armour Spirit')
  const helmet = nonnegativeInteger(inputs.helmet, 'Helmet Spirit')
  const beidatsWillMaxLife = nonnegativeInteger(inputs.beidatsWillMaxLife, "Beidat's Will max Life")
  const other = nonnegativeInteger(inputs.other, 'Other Spirit')

  // Normalize decimal rounding noise (e.g. 250 * 129.2 / 100 = 322.99999999999994) before flooring.
  const scaledSceptre = (sceptreBase * (100 + sceptreIncreasedPercent)) / 100
  if (!Number.isFinite(scaledSceptre) || scaledSceptre > Number.MAX_SAFE_INTEGER) {
    throw new Error('Sceptre Spirit total is too large.')
  }
  const sceptre = Math.floor(Number(scaledSceptre.toPrecision(15)))
  const beidatsWill = Math.floor(beidatsWillMaxLife / 25)
  const total = campaign + sceptre + amulet + bodyArmour + helmet + beidatsWill + other
  if (!Number.isSafeInteger(total)) {
    throw new Error('Total Spirit is too large.')
  }

  return { campaign, sceptre, amulet, bodyArmour, helmet, beidatsWill, other, total }
}
