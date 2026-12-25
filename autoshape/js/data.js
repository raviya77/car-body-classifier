// Facts about each body type, plus small text helpers.

/**
 * The types the model knows, in the order the app lists them.
 * "typical" and "compare" are general facts, not read from the photo.
 */
export const BODY_TYPES = {
  sedan: {
    name: 'Sedan', fullName: 'Four-door sedan', aliases: 'Saloon / Notchback', tags: ['4 doors', 'Trunk'],
    doors: ['4'], roofline: ['sloping'], cargo: ['trunk'],
    typical: { Roofline: '3-box', Clearance: 'Low', Cargo: 'Separate trunk' },
    compare: { Roofline: 'Drops to a separate trunk', Clearance: 'Low', Rear: 'Slim pillar, then a trunk lid' },
  },
  suv: {
    name: 'SUV', fullName: 'Sport utility vehicle', aliases: '4x4 / Crossover', tags: ['4–5 doors', 'High clearance'],
    doors: ['4', '5'], roofline: ['flat', 'boxy'], cargo: ['hatch'],
    typical: { Roofline: 'Flat', Clearance: 'High', Cargo: 'Boxy' },
    compare: { Roofline: 'Flat, extended rear', Clearance: 'High ground clearance', Rear: 'Thick pillar, tall hatch' },
  },
  hatchback: {
    name: 'Hatchback', fullName: 'Compact with a rear hatch', aliases: '5-Door / Liftback', tags: ['3–5 doors', 'Rear liftgate'],
    doors: ['3', '5'], roofline: ['sloping'], cargo: ['hatch'],
    typical: { Roofline: 'Short', Clearance: 'Low', Cargo: 'Rear hatch' },
    compare: { Roofline: 'Compact, slight slope', Clearance: 'Low, like a sedan', Rear: 'Short tail, steep hatch' },
  },
  coupe: {
    name: 'Coupe', fullName: 'Two-door coupe', aliases: '2-Door / Fastback', tags: ['2 doors', 'Sloping roof'],
    doors: ['2'], roofline: ['sloping'], cargo: ['trunk'],
    typical: { Roofline: 'Sloping', Clearance: 'Low', Cargo: 'Small trunk' },
    compare: { Roofline: 'Slopes smoothly to the tail', Clearance: 'Very low', Rear: 'Wide pillar, low tail' },
  },
  pickup: {
    name: 'Pickup', fullName: 'Truck with an open bed', aliases: 'Truck / Ute', tags: ['2–4 doors', 'Open bed'],
    doors: ['2', '4'], roofline: ['flat', 'boxy'], cargo: ['bed'],
    typical: { Roofline: 'Short cab', Clearance: 'High', Cargo: 'Open bed' },
    compare: { Roofline: 'Ends behind the cab', Clearance: 'High ground clearance', Rear: 'Upright cab, open bed' },
  },
  van: {
    name: 'Van', fullName: 'Minivan or cargo van', aliases: 'Minivan / Cargo van', tags: ['3–5 doors', 'Tall cabin'],
    doors: ['3', '4', '5'], roofline: ['flat', 'boxy'], cargo: ['hatch'],
    typical: { Roofline: 'Tall, flat', Clearance: 'Low', Cargo: 'Tall, boxy' },
    compare: { Roofline: 'Tall and flat, short hood', Clearance: 'Low step-in height', Rear: 'Upright, with a hatch or twin doors' },
  },
  convertible: {
    name: 'Convertible', fullName: 'Open-top car', aliases: 'Cabriolet / Roadster', tags: ['2 doors', 'Retractable top'],
    doors: ['2'], roofline: ['sloping'], cargo: ['trunk'],
    typical: { Roofline: 'Open or soft top', Clearance: 'Low', Cargo: 'Small trunk' },
    compare: { Roofline: 'Folding roof', Clearance: 'Very low', Rear: 'No fixed rear pillar' },
  },
}

/** The Body Guide filters: [key, title, choices]. "any" is always offered too. */
export const GUIDE_FILTERS = [
  ['doors', 'Doors', ['2', '3', '4', '5']],
  ['roofline', 'Roofline', ['sloping', 'flat', 'boxy']],
  ['cargo', 'Rear cargo', ['trunk', 'hatch', 'bed']],
]

/** Ids of the body types that fit, e.g. filterBodyTypes({ doors: '4', roofline: 'any', cargo: 'any' }). */
export const filterBodyTypes = (filters) =>
  Object.keys(BODY_TYPES).filter((id) =>
    GUIDE_FILTERS.every(([key]) => filters[key] === 'any' || BODY_TYPES[id][key].includes(filters[key])))

export const percent = (confidence) => `${Math.round(confidence * 100)}%`

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "Today", "Yesterday", "Dec 22", or "Dec 22, 2025" for another year. */
export function dayLabel(timestamp, now = new Date()) {
  const date = new Date(timestamp)
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const daysAgo = Math.round((midnight(now) - midnight(date)) / 86_400_000)
  if (daysAgo === 0) return 'Today'
  if (daysAgo === 1) return 'Yesterday'
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year })
}

export const timeLabel = (timestamp) =>
  new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
