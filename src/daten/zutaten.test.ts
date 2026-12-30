import { describe, expect, it } from 'vitest'
import { erstelleVorlieben, vereinheitliche } from './zutaten'

const gleich = (a: string, b: string) => vereinheitliche(a) === vereinheitliche(b)

describe('Zutaten vergleichen', () => {
  it.each([
    ['Kartoffel', ' kartoffeln '], ['ZWIEBEL', 'Zwiebeln'], ['Kinder Müsli', 'Kindermüsli'], ['Räucher-Tofu', 'Räuchertofu'],
    ['Tomatensauce', 'Tomatensoße'], ['Kartoffeln (gekocht)', 'Kartoffel'], ['Butter (vegan)', 'Vegane Butter'], ['Veganer Joghurt', 'Joghurt, vegan'],
  ])('vereinheitlicht die Schreibweise: %s und %s', (a, b) => expect(gleich(a, b)).toBe(true))

  it.each([
    ['Kartoffeln', 'Süßkartoffeln'], ['Milch', 'Kokosmilch'], ['Tomaten', 'Tomatensoße'], ['Reis', 'Milchreis'], ['Nudeln', 'Vollkornnudeln'],
    ['Milch (Hafer)', 'Milch'], ['Vegane Butter', 'Butter'], ['Zwiebeln', 'Frühlingszwiebeln'],
  ])('verwechselt nicht: %s und %s', (a, b) => expect(gleich(a, b)).toBe(false))

  it('ersetzt nur genau die Zutat, für die es eine Vorliebe gibt', () => {
    const bevorzugt = erstelleVorlieben([{ von: 'Nudeln', zu: 'Vollkornnudeln' }])
    expect(['nudel', 'Nudeln', 'Reisnudeln'].map(bevorzugt)).toEqual(['Vollkornnudeln', 'Vollkornnudeln', 'Reisnudeln'])
  })
})
