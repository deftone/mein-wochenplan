import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatenbank } from './db'
import {
  alsText, berechneEinkaufsliste, ergaenzeEintrag, hakeAb, listentitel, loescheErledigte, namensSchluessel, speichereVorliebe, type Posten,
} from './einkauf'
import { GRUNDSTOCK } from './grundstock'
import { aendereGericht, planeGericht, streicheGericht, verschiebeGericht, type FuerWen } from './plan'
import type { Bereich, Einheit, Rezept, Variante, ZutatOhneId } from './rezept'
import { loescheRezept } from './rezepte'
import { erstelleSicherung, leseSicherung, stelleWiederHer } from './sicherung'
import { erstelleZettel } from './zettel'

const MO = '2026-12-28'
const DI = '2026-12-29'

let datenbank: AppDatenbank
beforeEach(() => { datenbank = new AppDatenbank('test-einkauf') })
afterEach(async () => { await datenbank.delete() })

const zutat = (name: string, menge?: number, einheit: Einheit = '', bereich: Bereich = 'Trockenwaren'): ZutatOhneId =>
  ({ name, einheit, bereich, ...(menge === undefined ? {} : { menge }) })

/** Ein Rezept für 2,5 Portionen. Für alle gekocht, bleiben die Mengen also gleich. */
async function rezept(id: string, zutaten: ZutatOhneId[], varianten: Partial<Variante>[] = []) {
  const zeit = '2026-12-25T12:00:00.000Z'
  const r: Rezept = {
    id, titel: id, ernaehrung: 'vegan', portionen: 2.5, tags: [], schritte: [], erstelltAm: zeit, geaendertAm: zeit,
    zutaten: zutaten.map((z, i) => ({ id: `z${i + 1}`, ...z })),
    varianten: varianten.map((v) => ({ name: 'Kinder', hinzufuegen: [], weglassen: [], ersetzen: [], hinweise: '', ...v })),
  }
  await datenbank.rezepte.put(r)
}
const plane = (tag: string, id: string, fuer: FuerWen = 'alle') => planeGericht(tag, id, fuer, datenbank)
const gerichtId = async (rezeptId: string) => (await datenbank.gerichte.filter((g) => g.rezeptId === rezeptId).first())!.id
/** Der Zettel, wie er gerade ist. */
const zettel = async () => berechneEinkaufsliste({
  zettel: await datenbank.zettel.toArray(), vorlieben: await datenbank.vorlieben.toArray(),
  eintraege: await datenbank.eintraege.toArray(),
})
/** Der Zettel, nachdem im Wochenplan auf den Knopf getippt wurde. */
const liste = async (woche = MO) => {
  await erstelleZettel(woche, MO, datenbank)
  return zettel()
}
const zeilen = (posten: Posten[]) => alsText(posten).split('\n').filter(Boolean)
const offen = async () => zeilen((await liste()).offen)

describe('Zusammenrechnen', () => {
  it('addiert über verträgliche Einheiten und Schreibweisen', async () => {
    await rezept('a', [zutat('Kartoffeln', 1.2, 'kg'), zutat('Milch', 200, 'ml'), zutat('Zwiebel', 1, 'Stück')])
    await rezept('b', [zutat('kartoffeln ', 300, 'g'), zutat('Milch', 1, 'l'), zutat('Zwiebeln', 1, 'Stück')])
    await plane(MO, 'a')
    await plane(DI, 'b')
    expect(await offen()).toEqual(['Kartoffeln, 1,5 kg', 'Milch, 1,2 l', 'Zwiebel, 2 Stück'])
  })
  it('lässt Unverträgliches in einer Zeile nebeneinander stehen', async () => {
    await rezept('a', [zutat('Karotten', 2, 'Stück'), zutat('Salz')])
    await rezept('b', [zutat('Karotten', 500, 'g'), zutat('Salz')])
    await plane(MO, 'a')
    await plane(DI, 'b')
    expect(await offen()).toEqual(['Karotten, 2 Stück + 500 g', 'Salz'])
  })
  it('rundet ganze Dinge erst nach dem Zusammenrechnen auf', async () => {
    await rezept('a', [zutat('Mais', 0.6, 'Dose'), zutat('Öl', 1.5, 'EL')])
    await rezept('b', [zutat('Mais', 0.6, 'Dose')])
    await plane(MO, 'a')
    await plane(DI, 'b')
    expect(await offen()).toEqual(['Mais, 2 Dose', 'Öl, 1½ EL'])
  })
  it('sortiert nach Bereichen im Laden', async () => {
    await rezept('a', [zutat('Reis', 1, 'kg'), zutat('Tofu', 1, 'Stück', 'Kühlregal'), zutat('Lauch', 1, 'Stück', 'Obst und Gemüse')])
    await plane(MO, 'a')
    expect((await liste()).offen.map((p) => p.name)).toEqual(['Lauch', 'Tofu', 'Reis'])
  })
  it('hält verschiedene Zutaten auseinander', () => {
    const namen = [...new Set(GRUNDSTOCK.flatMap((r) => r.zutaten.map((z) => z.name)))]
    expect(new Set(namen.map(namensSchluessel)).size).toBe(namen.length)
    expect(namensSchluessel('Milch')).not.toBe(namensSchluessel('Hafermilch'))
  })
})

describe('Varianten und Esser', () => {
  beforeEach(() => rezept('a', [zutat('Nudeln', 250, 'g'), zutat('Spinat', 100, 'g')], [
    { hinzufuegen: [zutat('Hack', 100, 'g'), zutat('Nudeln', 50, 'g')], weglassen: ['z2'] },
  ]))
  it('nimmt die Kinder-Variante mit', async () => {
    await plane(MO, 'a')
    // Die Kinder essen 1,5 von 2,5 Portionen, den Spinat gibt es nur für mich.
    expect(await offen()).toEqual(['Hack, 60 g', 'Nudeln, 280 g', 'Spinat, 40 g'])
  })
  it('kann die Variante abwählen', async () => {
    await plane(MO, 'a')
    await aendereGericht(await gerichtId('a'), { variante: '' }, datenbank)
    expect(await offen()).toEqual(['Nudeln, 250 g', 'Spinat, 100 g'])
  })
  it('rechnet nur für die, die mitessen', async () => {
    await plane(MO, 'a', 'ich')
    expect(await offen()).toEqual(['Nudeln, 100 g', 'Spinat, 40 g'])
  })
})

it('schreibt das Datum in den Titel', () => {
  expect([listentitel('2026-12-25'), listentitel('2027-01-04')]).toEqual(['Einkaufsliste 25.12.26', 'Einkaufsliste 04.01.27'])
})

it('ersetzt nach Vorliebe und rechnet danach zusammen', async () => {
  await rezept('a', [zutat('Nudeln', 250, 'g')])
  await rezept('b', [zutat('Vollkornnudeln', 250, 'g')])
  await plane(MO, 'a')
  await plane(DI, 'b')
  await speichereVorliebe(' nudeln ', 'Vollkornnudeln', datenbank)
  expect(await offen()).toEqual(['Vollkornnudeln, 500 g'])
})

describe('Abhaken', () => {
  beforeEach(async () => {
    await rezept('a', [zutat('Reis', 200, 'g')])
    await rezept('b', [zutat('Reis', 300, 'g')])
    await plane(MO, 'a')
    await hakeAb((await liste()).offen, true, datenbank)
  })
  it('bringt später Geplantes nur mit seinem eigenen Bedarf auf die Liste', async () => {
    expect(await offen()).toEqual([])
    await plane(DI, 'b')
    expect(await offen()).toEqual(['Reis, 300 g'])
    expect(zeilen((await liste()).erledigt)).toEqual(['Reis, 200 g'])
  })
  it('behält das Häkchen beim Verschieben und lässt es sich zurücknehmen', async () => {
    await verschiebeGericht(await gerichtId('a'), '2027-01-04', datenbank)
    expect(zeilen((await liste('2027-01-04')).offen)).toEqual([])
    await hakeAb((await zettel()).erledigt, false, datenbank)
    expect(zeilen((await liste('2027-01-04')).offen)).toEqual(['Reis, 200 g'])
  })
  it('bringt nur die fehlende Menge, wenn mehr gebraucht wird', async () => {
    await aendereGericht(await gerichtId('a'), { rezeptId: 'b' }, datenbank)
    expect(await offen()).toEqual(['Reis, 100 g'])
    expect(zeilen((await liste()).erledigt)).toEqual(['Reis, 200 g'])
  })
  it('löscht Erledigtes von der Liste, ohne Rezept, Plan oder Offenes anzutasten', async () => {
    await plane(DI, 'b')
    await loescheErledigte((await liste()).erledigt, datenbank)
    expect((await liste()).erledigt).toEqual([])
    expect(await offen()).toEqual(['Reis, 300 g'])
    expect([await datenbank.rezepte.count(), await datenbank.gerichte.count()]).toEqual([2, 2])
    // Auch neu geplant ist die Zutat schon gekauft.
    await streicheGericht(await gerichtId('a'), datenbank)
    await plane(MO, 'a')
    expect(await offen()).toEqual(['Reis, 300 g'])
  })
  it('behält Abgehaktes, wenn Gericht oder Rezept weg sind', async () => {
    await loescheRezept('a', datenbank)
    expect(zeilen((await liste()).erledigt)).toEqual(['Reis, 200 g'])
    expect(await offen()).toEqual([])
  })
})

it('findet den Bereich eigener Einträge und räumt nur Abgehaktes weg', async () => {
  await rezept('a', [zutat('Lauch', 1, 'Stück', 'Obst und Gemüse')])
  for (const n of ['Lauch', 'Kerzen']) await ergaenzeEintrag(n, undefined, datenbank)
  await ergaenzeEintrag('Kaffee', 'Getränke', datenbank)
  const { offen: alle } = await liste()
  expect(alle.map((p) => p.bereich)).toEqual(['Obst und Gemüse', 'Getränke', 'Sonstiges'])
  await hakeAb([alle[0]!], true, datenbank)
  await loescheErledigte((await liste()).erledigt, datenbank)
  expect(await datenbank.rezepte.count()).toBe(1)
  expect(await offen()).toEqual(['Kaffee', 'Kerzen'])
})

describe('Sicherung', () => {
  it('stellt Vorlieben, Einträge, Varianten und Häkchen wieder her', async () => {
    await rezept('a', [zutat('Reis', 200, 'g'), zutat('Nudeln', 100, 'g')], [{}])
    await plane(MO, 'a')
    await aendereGericht(await gerichtId('a'), { variante: '' }, datenbank)
    await speichereVorliebe('Nudeln', 'Vollkornnudeln', datenbank)
    await ergaenzeEintrag('Kerzen', undefined, datenbank)
    await hakeAb([(await liste()).offen.find((p) => p.name === 'Reis')!], true, datenbank)
    const vorher = await liste()
    const gerichte = await datenbank.gerichte.toArray()
    const text = await erstelleSicherung(datenbank)
    const wochen = await datenbank.zettelwochen.toArray()
    await datenbank.delete()
    datenbank = new AppDatenbank('test-einkauf')
    await stelleWiederHer(leseSicherung(text), datenbank)
    expect(await zettel()).toEqual(vorher)
    expect(await datenbank.zettelwochen.toArray()).toEqual(wochen)
    expect(await datenbank.gerichte.toArray()).toEqual(gerichte)
  })
  it('liest Sicherungen der Vorgänger-App und lässt Kühlschrank und Vorrat weg', async () => {
    await rezept('a', [zutat('Reis', 200, 'g'), zutat('Tofu', 1, 'Stück'), zutat('Salz')])
    await plane(MO, 'a')
    await liste()
    const alt = JSON.parse(await erstelleSicherung(datenbank))
    alt.app = 'my-hello-fresh-app'
    Object.assign(alt.zettel[0], { status: 'erledigt', nochDa: false, genutzt: [], lagSchonDa: [] })
    Object.assign(alt.zettel[1], { status: 'vorhanden', nochDa: false, genutzt: ['Tofu'], lagSchonDa: ['k'] })
    alt.zettelwochen[0].ausKuehlschrank = ['tofu']
    alt.vorrat = [{ id: 'v', name: 'Müsli', bereich: 'Trockenwaren', einkauf: 'offen' }]
    alt.kuehlschrank = [{ id: 'k', name: 'Tofu', zustand: 'frisch', rest: false, seit: MO, bis: DI }]
    alt.haltbarkeiten = [{ id: 'tofu|frisch', tage: 5 }]
    alt.zuordnungen = [{ id: 'x', a: 'Schmand', b: 'Crème fraîche' }]
    await stelleWiederHer(leseSicherung(JSON.stringify(alt)), datenbank)
    expect(zeilen((await zettel()).offen)).toEqual(['Salz'])
    expect(await datenbank.zettelwochen.count()).toBe(0)
    expect(Object.keys((await datenbank.zettel.toArray())[0]!)).not.toContain('lagSchonDa')
    // Beim neuen Erstellen kommt der Tofu dazu, und der Reis gilt weiter als gekauft.
    expect(await offen()).toEqual(['Salz', 'Tofu, 1 Stück'])
    expect(zeilen((await zettel()).erledigt)).toEqual(['Reis, 200 g'])
  })
  it('lehnt beschädigte Teile ab', async () => {
    const s = JSON.parse(await erstelleSicherung(datenbank))
    s.vorlieben = [{ id: 'n' }]
    s.eintraege = [{ id: 'e', name: 'X', bereich: 'Sonstiges', erledigt: 'ja' }]
    s.zettel = [{ id: 'z', name: 'X', bereich: 'Sonstiges' }]
    s.zettelwochen = [{ id: 'Montag' }]
    expect(() => leseSicherung(JSON.stringify(s))).toThrow(/Vorliebe 1.*\nEigener Eintrag 1.*\nZeile im Einkaufszettel 1.*\nWoche im Einkaufszettel 1/)
  })
})
