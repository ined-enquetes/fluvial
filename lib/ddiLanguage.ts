/**
 * Language helpers shared by the DDI generators.
 */

/**
 * Language of a parallel (translated) title: by definition the other one.
 *
 * `parTitl` and the Lifecycle `alternateTitle` built from it hold the title in
 * another language than the study title, so they must not inherit the document
 * language.
 */
export function parallelLanguage(lang: string): string {
  return lang.toLowerCase().startsWith('fr') ? 'en' : 'fr';
}
