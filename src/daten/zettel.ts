import { db, type AppDatenbank, type Einstellungen } from './db'
import { namensSchluessel, type Vorliebe } from './einkauf'
import { ladeEinstellungen } from './einstellungen'
import { heute, montagVon, type Tag } from './kalender'
import { berechneZutaten, inGrundeinheit } from './mengen'
import { portionenVon, varianteVon, type Gericht } from './plan'
import type { Bereich, Einheit, Rezept } from './rezept'
import { erstelleVorlieben, vereinheitliche } from './zutaten'

/**
 * Was eine Woche auf den gemeinsamen Einkaufszettel bringt. Das wird gespeichert und nicht laufend berechnet,
 * damit sich der Zettel nur ändert, wenn im Wochenplan jemand auf den Knopf tippt.
 */
export interface Zettelposten {
  id: string
  /** Montag der Woche, zu der die Menge gehört. */
  woche: Tag
  gerichtId: string
  /** Titel des Gerichts. */
  titel: string
  /** Wie im Rezept. Vorlieben wendet erst die Anzeige an. */
  name: string
  bereich: Bereich
  /** In g, ml oder der eigenen Einheit. */
  einheit: Einheit
  menge?: number
  /** „geloescht“ heißt: gekauft und von der Liste geräumt. */
  status: 'offen' | 'erledigt' | 'geloescht'
}

/** Merkt sich, für welchen Plan der Zettel einer Woche erstellt wurde. */
export interface Zettelwoche {
  /** Der Montag der Woche. */
  id: Tag
  /** Je Zutat eine Zeile, die mit dem Kochtag beginnt. */
  plan: string[]
}

export interface Zetteldaten {
  heute: Tag
  gerichte: Gericht[]
  rezepte: Rezept[]
  einstellungen: Einstellungen
  vorlieben: Vorliebe[]
}

interface Bedarf {
  gericht: Gericht
  titel: string
  name: string
  bereich: Bereich
  einheit: Einheit
  menge?: number
}

/** Kleiner Rest vom Rechnen mit Kommazahlen, der nichts bedeutet. */
const KRUEMEL = 1e-6

const istGekauft = (p: Zettelposten) => p.status !== 'offen'

/** Alles, was in dieser Woche ab heute gekocht wird, in der Reihenfolge der Kochtage. */
function bedarfFuer(woche: Tag, d: Zetteldaten): Bedarf[] {
  const rezepte = new Map(d.rezepte.map((r) => [r.id, r]))
  return d.gerichte.filter((g) => g.tag >= d.heute && montagVon(g.tag) === woche)
    .sort((a, b) => a.tag.localeCompare(b.tag) || a.id.localeCompare(b.id))
    .flatMap((gericht) => {
      const rezept = rezepte.get(gericht.rezeptId)
      if (!rezept) return []
      const { erwachsene, kinder } = portionenVon(gericht, d.einstellungen)
      // Eine Zutat kann im selben Gericht mehrfach vorkommen, z. B. in der Basis und in der Variante.
      const imGericht = new Map<string, Bedarf>()
      for (const z of berechneZutaten(rezept, erwachsene, kinder, varianteVon(gericht, rezept))) {
        const { menge, einheit } = inGrundeinheit(z.mengeGesamt, z.zutat.einheit)
        const schluessel = `${namensSchluessel(z.zutat.name)}|${einheit}`
        const bisher = imGericht.get(schluessel)?.menge
        imGericht.set(schluessel, {
          gericht, titel: rezept.titel, name: z.zutat.name, bereich: z.zutat.bereich, einheit,
          menge: menge === undefined ? bisher : menge + (bisher ?? 0),
        })
      }
      return [...imGericht.values()]
    })
}

function planstand(bedarf: Bedarf[]): string[] {
  return bedarf.map((b) => [b.gericht.tag, namensSchluessel(b.name), b.einheit, b.menge?.toFixed(3) ?? ''].join('|')).sort()
}

/** Hat sich seit dem Erstellen etwas geändert, das diese Woche betrifft? Vergangene Tage zählen nicht mehr. */
export function istVeraltet(stand: Zettelwoche, d: Zetteldaten): boolean {
  const jetzt = planstand(bedarfFuer(stand.id, d))
  const damals = stand.plan.filter((zeile) => zeile.slice(0, 10) >= d.heute)
  return jetzt.join('\n') !== damals.join('\n')
}

/** Rechnet aus, was eine Woche neu auf den Zettel bringt und welche ihrer alten Zeilen dafür wegfallen. */
export function berechneZettel(woche: Tag, d: Zetteldaten, alte: Zettelposten[]): { neu: Zettelposten[]; weg: string[]; stand: Zettelwoche } {
  const bevorzugt = erstelleVorlieben(d.vorlieben)
  const zeile = (name: string) => vereinheitliche(bevorzugt(name))
  const tagVon = new Map(d.gerichte.map((g) => [g.id, g.tag]))

  // Schon Gekauftes deckt zuerst sein eigenes Gericht. Was übrig ist, hilft den anderen Gerichten dieser Woche.
  const kaeufe = alte.filter(istGekauft).flatMap((p) => {
    const tag = tagVon.get(p.gerichtId)
    // Für ein gekochtes Gericht ist es verbraucht.
    if (tag === undefined ? p.woche !== woche : tag < d.heute) return []
    return [{
      zeile: zeile(p.name), einheit: p.einheit, gerichtId: p.gerichtId, uebrig: tag === undefined || montagVon(tag) === woche, rest: p.menge,
    }]
  })

  const bedarf = bedarfFuer(woche, d)
  const offen = bedarf.map((b) => ({ b, fehlt: b.menge, gedeckt: false }))
  for (const eigenes of [true, false]) {
    for (const o of offen) {
      for (const k of kaeufe) {
        if (k.zeile !== zeile(o.b.name) || (eigenes ? k.gerichtId !== o.b.gericht.id : !k.uebrig)) continue
        if (o.fehlt === undefined) o.gedeckt = true
        else if (k.rest !== undefined && k.einheit === o.b.einheit) {
          const genommen = Math.min(k.rest, o.fehlt)
          k.rest -= genommen
          o.fehlt -= genommen
          if (o.fehlt <= KRUEMEL) o.gedeckt = true
        }
      }
    }
  }

  const neu = offen.filter((o) => !o.gedeckt).map(({ b, fehlt }, i): Zettelposten => ({
    // Beginnt mit dem Kochtag, damit die Zeilen in der Reihenfolge der Gerichte gespeichert sind.
    id: `${b.gericht.tag}|${String(i).padStart(3, '0')}|${crypto.randomUUID()}`, woche, gerichtId: b.gericht.id, titel: b.titel,
    name: b.name, bereich: b.bereich, einheit: b.einheit, ...(fehlt === undefined ? {} : { menge: fehlt }), status: 'offen',
  }))
  // Ein aus einer anderen Woche hierher verschobenes Gericht nimmt seine offenen Zeilen mit, sonst stünden sie doppelt da.
  const gehoertHierher = (p: Zettelposten) => {
    const tag = tagVon.get(p.gerichtId)
    return p.woche === woche || (tag !== undefined && montagVon(tag) === woche)
  }
  return {
    neu, weg: alte.filter((p) => !istGekauft(p) && gehoertHierher(p)).map((p) => p.id),
    stand: { id: woche, plan: planstand(bedarf) },
  }
}

const quellen = (d: AppDatenbank) => [d.gerichte, d.rezepte, d.einstellungen, d.vorlieben]

async function ladeDaten(aktuell: Tag, datenbank: AppDatenbank): Promise<Zetteldaten> {
  return {
    heute: aktuell,
    gerichte: await datenbank.gerichte.toArray(),
    rezepte: await datenbank.rezepte.toArray(),
    einstellungen: await ladeEinstellungen(datenbank),
    vorlieben: await datenbank.vorlieben.toArray(),
  }
}

/** Bringt eine Woche auf den Einkaufszettel oder erneuert nur ihren Teil. Mehrfaches Ausführen verdoppelt nichts. */
export async function erstelleZettel(woche: Tag, aktuell: Tag = heute(), datenbank: AppDatenbank = db): Promise<void> {
  await datenbank.transaction('rw', [...quellen(datenbank), datenbank.zettel, datenbank.zettelwochen], async () => {
    const { neu, weg, stand } = berechneZettel(woche, await ladeDaten(aktuell, datenbank), await datenbank.zettel.toArray())
    await datenbank.zettel.bulkDelete(weg)
    await datenbank.zettel.bulkAdd(neu)
    await datenbank.zettelwochen.put(stand)
  })
}

export interface Zettelstand {
  /** So viele Gerichte sind in dieser Woche ab heute geplant. */
  geplant: number
  stand: 'fehlt' | 'aktuell' | 'veraltet'
}

export async function ladeZettelstand(woche: Tag, aktuell: Tag = heute(), datenbank: AppDatenbank = db): Promise<Zettelstand> {
  const [d, stand] = await Promise.all([ladeDaten(aktuell, datenbank), datenbank.zettelwochen.get(woche)])
  return {
    geplant: d.gerichte.filter((g) => g.tag >= aktuell && montagVon(g.tag) === woche).length,
    stand: !stand ? 'fehlt' : istVeraltet(stand, d) ? 'veraltet' : 'aktuell',
  }
}
