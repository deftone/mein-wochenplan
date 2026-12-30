import { db, type AppDatenbank } from './db'
import { formatiereTag, type Tag } from './kalender'
import { formatiereMenge } from './mengen'
import { BEREICHE, type Bereich, type Einheit, type Rezept } from './rezept'
import type { Zettelposten } from './zettel'
import { erstelleVorlieben, vereinheitliche } from './zutaten'

/** Selbst dazugeschrieben, unabhängig vom Wochenplan. */
export interface EigenerEintrag {
  id: string
  name: string
  bereich: Bereich
  erledigt: boolean
}

/** Auf der Einkaufsliste wird aus „von“ immer „zu“. Die ID ist der Namensschlüssel von „von“. */
export interface Vorliebe {
  id: string
  von: string
  zu: string
}

export type Quelle = { art: 'zettel' | 'eigen'; id: string }

/** Eine Zeile der Einkaufsliste. */
export interface Posten {
  schluessel: string
  name: string
  bereich: Bereich
  mengen: { menge: number; einheit: Einheit }[]
  /** Woher die Zeile kommt, z. B. die Titel der Gerichte. */
  wofuer: string[]
  quellen: Quelle[]
}

export interface Einkaufsdaten {
  zettel: Zettelposten[]
  vorlieben: Vorliebe[]
  eintraege: EigenerEintrag[]
}

/** Macht Schreibweisen vergleichbar: „Zwiebel“ und „ zwiebeln“ gelten als gleich. */
export function namensSchluessel(name: string): string {
  const klein = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de')
  return klein.length > 4 ? klein.replace(/n$/, '') : klein
}

interface Bedarf {
  name: string
  bereich: Bereich
  einheit: Einheit
  menge?: number
  wofuer: string
  quelle: Quelle
  erledigt: boolean
}

/** Der gemeinsame Einkaufszettel: alle Wochen und eigene Einträge, Gleiches zusammengerechnet. */
export function berechneEinkaufsliste(d: Einkaufsdaten): { offen: Posten[]; erledigt: Posten[] } {
  const bevorzugt = erstelleVorlieben(d.vorlieben)
  const bedarf: Bedarf[] = []
  for (const z of d.zettel) {
    if (z.status === 'geloescht') continue
    bedarf.push({
      name: bevorzugt(z.name), bereich: z.bereich, einheit: z.einheit, menge: z.menge, wofuer: z.titel, quelle: { art: 'zettel', id: z.id },
      erledigt: z.status === 'erledigt',
    })
  }
  for (const e of d.eintraege) {
    bedarf.push({
      name: e.name, bereich: e.bereich, einheit: '', wofuer: 'Eigener Eintrag', quelle: { art: 'eigen', id: e.id }, erledigt: e.erledigt,
    })
  }
  return { offen: fasseZusammen(bedarf.filter((b) => !b.erledigt)), erledigt: fasseZusammen(bedarf.filter((b) => b.erledigt)) }
}

function fasseZusammen(bedarf: Bedarf[]): Posten[] {
  const posten = new Map<string, Posten>()
  for (const b of bedarf) {
    const schluessel = vereinheitliche(b.name)
    let p = posten.get(schluessel)
    if (!p) {
      p = { schluessel, name: b.name, bereich: b.bereich, mengen: [], wofuer: [], quellen: [] }
      posten.set(schluessel, p)
    }
    if (p.bereich === 'Sonstiges') p.bereich = b.bereich
    if (!p.wofuer.includes(b.wofuer)) p.wofuer.push(b.wofuer)
    p.quellen.push(b.quelle)
    if (b.menge === undefined) continue
    const gleiche = p.mengen.find((m) => m.einheit === b.einheit)
    if (gleiche) gleiche.menge += b.menge
    else p.mengen.push({ menge: b.menge, einheit: b.einheit })
  }
  return [...posten.values()].sort((a, b) =>
    BEREICHE.indexOf(a.bereich) - BEREICHE.indexOf(b.bereich) || a.name.localeCompare(b.name, 'de'))
}

const TEILBAR: Einheit[] = ['g', 'ml', 'EL', 'TL']

/** Mengen zum Einkaufen. Ganze Dinge wie Dosen oder Stücke werden aufgerundet, denn halbe gibt es nicht. */
export function einkaufsmenge(p: Posten): string {
  return p.mengen.map(({ menge, einheit }) =>
    formatiereMenge(TEILBAR.includes(einheit) ? menge : Math.ceil(menge - 1e-6), einheit)).join(' + ')
}

/** Titel beim Teilen, z. B. „Einkaufsliste 25.12.26“. */
export function listentitel(tag: Tag): string {
  return `Einkaufsliste ${formatiereTag(tag, { day: '2-digit', month: '2-digit', year: '2-digit' })}`
}

/** Reiner Text mit einem Artikel pro Zeile. Google Notizen macht daraus eine Checkliste. */
export function alsText(posten: Posten[]): string {
  return posten.map((p) => [p.name, einkaufsmenge(p)].filter(Boolean).join(', ')).join('\n')
}

export async function hakeAb(posten: Posten[], erledigt: boolean, datenbank: AppDatenbank = db): Promise<void> {
  await datenbank.transaction('rw', datenbank.zettel, datenbank.eintraege, async () => {
    for (const q of posten.flatMap((p) => p.quellen)) {
      if (q.art === 'zettel') await datenbank.zettel.update(q.id, { status: erledigt ? 'erledigt' : 'offen' })
      else await datenbank.eintraege.update(q.id, { erledigt })
    }
  })
}

/**
 * Löscht erledigte Zeilen von der Liste. Bei Zutaten bleibt gemerkt, dass sie gekauft sind,
 * sonst stünden sie beim nächsten Aktualisieren wieder offen da.
 */
export async function loescheErledigte(posten: Posten[], datenbank: AppDatenbank = db): Promise<void> {
  await datenbank.transaction('rw', datenbank.zettel, datenbank.eintraege, async () => {
    for (const q of posten.flatMap((p) => p.quellen)) {
      if (q.art === 'zettel') await datenbank.zettel.update(q.id, { status: 'geloescht' })
      else await datenbank.eintraege.delete(q.id)
    }
  })
}

/** Ohne Bereich sucht die App einen passenden bei den Zutaten der Rezepte. */
export async function ergaenzeEintrag(name: string, bereich?: Bereich, datenbank: AppDatenbank = db): Promise<void> {
  await datenbank.transaction('rw', datenbank.eintraege, datenbank.rezepte, async () => {
    const schluessel = namensSchluessel(name)
    const bekannte = alleZutaten(await datenbank.rezepte.toArray())
    await datenbank.eintraege.add({
      id: crypto.randomUUID(), name: name.trim(), erledigt: false,
      bereich: bereich ?? bekannte.find((b) => namensSchluessel(b.name) === schluessel)?.bereich ?? 'Sonstiges',
    })
  })
}

export async function speichereVorliebe(von: string, zu: string, datenbank: AppDatenbank = db): Promise<void> {
  await datenbank.vorlieben.put({ id: namensSchluessel(von), von: von.trim(), zu: zu.trim() })
}

export function alleZutaten(rezepte: Rezept[]): { name: string; bereich: Bereich }[] {
  return rezepte.flatMap((r) =>
    [...r.zutaten, ...r.varianten.flatMap((v) => [...v.hinzufuegen, ...v.ersetzen.map((e) => e.durch)])])
}
