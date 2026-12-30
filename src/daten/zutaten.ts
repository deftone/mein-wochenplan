/** Weist auf Pflanzliches hin. So ein Zusatz in Klammern bleibt erhalten, damit „Milch (Hafer)“ nicht zu Milch wird. */
const PFLANZLICH = /vegan|vegetarisch|veggie|pflanz|soja|hafer|mandel|reis|kokos|cashew|erbsen/

/** Vereinheitlicht die Schreibweise: Groß und klein, Leerzeichen, Klammern, Einzahl und Mehrzahl. */
export function vereinheitliche(name: string): string {
  const klein = name.toLocaleLowerCase('de').replace(/ß/g, 'ss').replace(/sauce/g, 'sosse')
    .replace(/[èéê]/g, 'e').replace(/î/g, 'i')
    .replace(/\(([^)]*)\)/g, (_, zusatz: string) => (PFLANZLICH.test(zusatz) ? ` ${zusatz}` : ' '))
  // „Butter (vegan)“ und „Vegane Butter“ sind dasselbe, „Butter“ nicht.
  const ohne = klein.replace(/\bvegane?[mnrs]?\b/g, ' ')
  const kern = ohne.replace(/[\s,.-]+/g, '')
  return (ohne === klein ? '' : 'vegan ') + (kern.length > 4 ? kern.replace(/n$/, '') : kern)
}

/** Ersetzt einen Namen durch die Vorliebe dafür. Sie gilt nur für genau diese Zutat. */
export function erstelleVorlieben(vorlieben: { von: string; zu: string }[]): (name: string) => string {
  const ziele = new Map(vorlieben.map((v) => [vereinheitliche(v.von), v.zu]))
  return (name) => ziele.get(vereinheitliche(name)) ?? name
}
