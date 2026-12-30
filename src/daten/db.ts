import Dexie, { type Table } from 'dexie'
import type { EigenerEintrag, Vorliebe } from './einkauf'
import type { FreierTag, Gericht } from './plan'
import type { Foto, Rezept } from './rezept'
import type { Zettelposten, Zettelwoche } from './zettel'

export interface Kind {
  name: string
  portionen: number
}

export interface Einstellungen {
  /** Es gibt genau einen Datensatz mit dieser festen ID. */
  id: 'haupt'
  eigenePortionen: number
  kinder: Kind[]
  /** Merkt, dass die Startrezepte schon angelegt wurden, damit gelöschte nicht wiederkommen. */
  grundstockGeladen?: boolean
  letzterExport?: string
  /** Ab diesem Zeitpunkt erinnert der Wochenplan an die Sicherung. */
  sicherungErinnernAb?: string
}

/** Die lokale Datenbank im Browser. Neue Tabellen kommen in eine neue version(), bestehende bleiben unverändert. */
export class AppDatenbank extends Dexie {
  einstellungen!: Table<Einstellungen, string>
  rezepte!: Table<Rezept, string>
  /** Eigene Tabelle, damit die Rezeptsuche keine Bilder laden muss. */
  fotos!: Table<Foto, string>
  gerichte!: Table<Gericht, string>
  freieTage!: Table<FreierTag, string>
  vorlieben!: Table<Vorliebe, string>
  eintraege!: Table<EigenerEintrag, string>
  zettel!: Table<Zettelposten, string>
  zettelwochen!: Table<Zettelwoche, string>

  // Der Name muss sich von dem anderer Apps unter derselben Webadresse unterscheiden, denn sie teilen sich den Speicher.
  constructor(name = 'mein-wochenplan') {
    super(name)
    this.version(1).stores({
      einstellungen: 'id', rezepte: 'id', fotos: 'rezeptId', gerichte: 'id, tag, rezeptId', freieTage: 'tag',
      vorlieben: 'id', eintraege: 'id', zettel: 'id, woche', zettelwochen: 'id',
    })
  }
}

export const db = new AppDatenbank()
