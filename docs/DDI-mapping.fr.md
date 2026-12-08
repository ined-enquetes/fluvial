# Choix de conversion DDI

[English](DDI-mapping.md) — **Français**

Ce document explique *pourquoi* la conversion JSON → DDI est construite ainsi.
La correspondance champ par champ se trouve dans [`DDI.fr.md`](DDI.fr.md) ;
ce fichier décrit les décisions : ce qui est écrit, ce qui est replié dans un
autre élément, ce qui est volontairement écarté, et quelles alternatives ont
été refusées.

L'application stocke un objet JSON plat par instance
(`data/responses/<token>/responses.json`) dont les clés sont les noms de
questions SurveyJS. Trois générateurs produisent cinq versions DDI :

| Sortie | Sérialisation | Code | Table de correspondance |
| --- | --- | --- | --- |
| DDI Codebook 2.6 / 2.5 / 2.1 | XML | `lib/ddi.ts` + `lib/ddiMapping.ts` | registre dans le code |
| DDI Lifecycle 3.3 | XML | `lib/ddiLifecycle33.ts` | `data/ddi-lifecycle-mapping.json` |
| DDI Lifecycle 4.0 | JSON | `lib/ddiLifecycle40.ts` | `data/ddi-lifecycle-mapping.json` |

## Résumé des décisions principales

| Décision | Alternative refusée | Raison |
| --- | --- | --- |
| N'émettre que des éléments présents dans les schémas officiels | Utiliser des extensions ou des `notes` libres partout | Les exports doivent valider contre le XSD/JSON Schema ; la CI le vérifie |
| Conserver l'information en la repliant dans un texte descriptif | Supprimer les champs sans équivalent DDI direct | Perdre une donnée en silence est pire qu'une description un peu verbeuse |
| Dériver les URN et les identifiants locaux de l'identifiant de l'étude | Des UUID aléatoires | Exports reproductibles, diffs lisibles, références stables entre items |
| Normaliser une fois, sérialiser deux fois (Lifecycle) | Deux mappeurs indépendants | 3.3 et 4.0 décrivent la même étude ; un seul modèle les garde cohérents |
| Registre déclaratif pour les champs simples Codebook | Un registre pour toutes les structures | Personnes, dates, financements et fichiers demandent des nœuds calculés ou entrelacés |
| Table paramétrable pour Lifecycle | Noms d'éléments codés en dur | Un curateur peut renommer un élément ou réordonner les sources sans toucher au code |
| Conserver les clés source françaises et anglaises (`dataAppr`, `analyUnit`/`anlyUnit`…) | Une seule clé canonique | Les instances existantes doivent continuer à s'exporter à l'identique |
| Lifecycle uniquement en export | Importer les deux modèles | Le JSON stocké est plat ; l'import Codebook est l'aller-retour établi |
| Découper `dataKind` en plusieurs valeurs Lifecycle | Garder une seule chaîne | `KindOfData` est répétable et adossé à un vocabulaire |
| Valider Codebook 2.6/2.5 contre le profil CESSDA avec le gate `STANDARD` | Considérer la validité de schéma comme suffisante | Le profil exprime des exigences CESSDA que le XSD ne peut pas décrire |
| Laisser le CMV indicatif tant que les champs sources manquent | Faire échouer la CI à chaque violation | Remplir les nœuds manquants par des constantes rendrait les métadonnées fausses |

## 1. Modèle source et traitement du texte

Les générateurs XML partagent `lib/ddiXml.ts` (4.0 est du JSON et utilise sa
propre sérialisation) :

- **Valeurs vides** : `null`, `undefined`, `''`, `[]` et `{}` sont considérés
  comme absents. Aucun élément n'est émis vide et un attribut est omis quand sa
  valeur est blanche. Les branches vides disparaissent entièrement (`branch()`
  renvoie `null`), donc un document ne contient que les sections qui portent
  des données.
- **Sécurité XML 1.0** : `cleanText()` retire les caractères de contrôle que
  XML 1.0 ne peut pas représenter et supprime les espaces de bord. C'est
  pourquoi un export peut différer de la chaîne stockée par ses espaces
  environnants.
- **Listes** : tableaux, scalaires et objets sont acceptés (`asList`,
  `valueList`). Les doublons sont retirés en gardant la première occurrence,
  car plusieurs champs SurveyJS peuvent produire le même libellé.
- **Échappement** : `renderNode()` échappe `&`, `<`, `>`, `"` et `'` dans le
  texte comme dans les attributs. Tout échapper évite un second chemin de code
  pour les valeurs d'attribut.
- **Alias** : chaque valeur logique a une liste de clés source par ordre de
  priorité. Les clés Lifecycle sont dans la table de conversion ; les clés
  Codebook dans le registre (`sourceKeys`) ou dans le générateur. Les alias
  couvrent les orthographes historiques (`analyUnit`/`anlyUnit`), les libellés
  de questions accentués (`Évaluation de la qualité des données`) et les noms
  particuliers de SurveyJS (`IDNo@DOI`, `topcClas@Cessda`, `madProgedo`).

La conversion n'interprète jamais le sens d'une réponse libre : du HTML issu
d'une question riche est exporté comme texte, pas converti en XHTML, car les
métadonnées aplaties ne sont pas garanties valides en XHTML 1.1.

## 2. Deux chaînes de conversion

### Codebook : registre et générateurs

`lib/ddiMapping.ts` déclare des feuilles : une clé JSON → un élément DDI sous
un chemin parent fixe (`stdyDscr/citation/titlStmt`,
`stdyDscr/stdyInfo/sumDscr`, `stdyDscr/method`,
`stdyDscr/method/anlyInfo`). Une feuille émet soit un élément (`text`), soit un
élément par valeur (`list`). Les entrées sont émises dans l'ordre de
déclaration, qui doit correspondre au `xs:sequence` du XSD.

Tout ce qui ne peut pas s'exprimer comme une feuille reste dans `lib/ddi.ts` :

- les personnes et les rôles, dont la forme DDI dépend du rôle et de la
  section ;
- les dates, qui demandent des attributs, l'assemblage de plages et des notes
  propres à chaque version ;
- les financements, où un enregistrement JSON produit à la fois `fundAg` et
  `grantNo` ;
- les descriptions de fichiers, où DDI 2.1 n'accepte que le premier nom, type
  et version alors que 2.5/2.6 les répètent ;
- les sections dont les enfants doivent s'entrelacer avec des nœuds calculés
  (par exemple le titre : titre, champs du registre, puis `IDNo`).

DDI 2.6 passe par le chemin de code 2.5. Les deux ne divergent que dans
`versionStatementNode()` (date dans `notes` ou dans l'attribut `date`) et dans
`buildFileDescriptions()` (éléments répétés). L'espace de noms et l'attribut
`codeBook/@version` sélectionnent la version.

### Lifecycle : un modèle, deux sérialiseurs

3.3 (XML) et 4.0 (JSON) utilisent des structures différentes pour la même
information : 3.3 imbrique des modules et utilise des chaînes `<r:URN>`, 4.0
garde une liste `items` plate et pointe vers les items avec des objets
`Reference`. Convertir directement le JSON vers les deux dupliquerait chaque
règle. À la place :

1. `lib/ddiLifecycle.ts` lit une fois l'objet plat, via la table de conversion,
   et produit un `LifecycleStudy` typé.
2. `lib/ddiLifecycle33.ts` le range dans l'ordre du schéma XML.
3. `lib/ddiLifecycle40.ts` le range en items JSON et en références.

Le modèle partagé porte aussi les décisions qui doivent être identiques dans
les deux versions : normalisation des identifiants, assemblage des plages de
dates, conversion en dates COGS et construction des ressources.

La table de conversion est l'endroit qui connaît les clés source et les noms
d'éléments qu'un curateur peut renommer : `sources` (clés plates), `itemFields`
(clés dans les objets répétés), `elements` (noms 3.3 et propriétés 4.0),
`labels` (textes français générés), `vocabularies` (URI CESSDA),
`listSeparators` et, par version,
`format`/`mediaType`/`extension`/`namespace`/`schemaLocation`/`prefixes`.
Quelques littéraux structurels restent dans le code (l'élément `r:Cycle`, les
valeurs de type de ressource comme `Document`), car ils relèvent de la forme du
document et non d'un champ configurable.
Renommer un élément ou changer une clé source est une modification de données,
pas de code. Un nom manquant échoue explicitement avec
`Correspondance DDI Lifecycle 3.3 manquante pour « <nom> ».` plutôt que de
produire un document à moitié valide.

## 3. Identité, versions et URN

- L'identifiant de l'étude vient de `idno` (valeur de repli : `study`). Il est
  normalisé par `lifecycleId()` : décomposition Unicode, suppression des
  diacritiques, remplacement par `-` de tout caractère hors
  `A-Z a-z 0-9 * @ $ _ -`, suppression des tirets aux extrémités. Les
  caractères refusés par les identifiants DDI sont ainsi retirés, tout en
  gardant un identifiant lisible.
- Chaque objet reçoit un identifiant local déterministe dérivé de celui de
  l'étude : `<id>.instance`, `<id>.studyunit`, `<id>.datacollection`,
  `<id>.event1`, `<id>.mode1_1`, `<id>.material2`, `<id>.studytopic`… Les
  objets répétés ajoutent un index **à partir de 1** : le premier événement est
  `event1`. Ces identifiants rendent les exports comparables dans un diff et
  permettent aux objets `Reference` de 4.0 de se résoudre sans table de
  correspondance.
- L'URN est `urn:ddi:<agency>:<localId>:<version>`, l'agence et la version par
  défaut venant de la table (`fr.ined`, `1`).
- La version DDI est l'identifiant de la première déclaration de version,
  lorsqu'il est numérique (`1`, `2.0`, `1.2.3`) ; un libellé de version libre
  n'est pas valide à cet endroit, c'est alors la version par défaut (`1`) qui
  est utilisée. En Lifecycle, les autres déclarations de version ne sont pas
  sérialisées : leur texte de changement et leur date n'existent qu'en
  Codebook. Cela garde la `Version` Lifecycle utilisable dans une URN.
- Le DOI **ne fait pas partie de l'URN**. Il devient un
  `InternationalIdentifier` d'agence gestionnaire `DOI`, car un DOI est un
  identifiant externe, pas l'identité de l'objet DDI.
- Codebook conserve `IDNo` et ajoute un second `IDNo` avec `agency="DOI"`.
  L'attribut `ID` d'un diffuseur n'est émis que si la valeur est un NCName
  valide (`xs:ID`) ; un identifiant invalide est déplacé vers `abbr` lorsqu'aucune
  abréviation n'est déjà présente.
- La langue des métadonnées vient de la réponse `lang`, puis de la langue du
  questionnaire (`fr.json` → `fr`), puis de la table. Elle sert pour `xml:lang`,
  la propriété `Lang` de 4.0 et tous les libellés générés. `parTitl` fait
  exception : il porte toujours l'autre langue, car un titre parallèle est
  écrit dans une autre langue. `altTitl` est un nom court ou alternatif (une
  abréviation, par exemple) : il ne porte ni `xml:lang` ni `@language` en 4.0.
  Les libellés de rôle et les libellés `holdings` générés restent en français :
  une instance anglaise mélange donc les langues, ce qui est une limite connue
  des modèles actuels.

## 4. Titres, personnes et citation

- Priorité du titre : `titl`, puis `title`, puis le nom de l'instance (passé en
  `fallbackTitle`), puis `Étude sans titre`. Un export a toujours un titre.
- `subTitl`, `altTitl` et `parTitl` sont distincts en Codebook. Lifecycle n'a
  qu'une liste `AlternateTitle` : le titre alternatif et le titre parallèle y
  sont tous deux émis, l'alternatif d'abord. Le titre parallèle porte l'autre
  langue que le titre de l’étude ; le titre alternatif est sans langue.
- Les auteurs deviennent `Creator` (`AuthEnty` en Codebook). Les référents et
  l'équipe des métadonnées sont aussi exportés comme personnes : en Codebook,
  les référents sont des `othId` avec `role="Ingénieur référent"` (ce que
  l'importeur reconnaît), tandis que l'équipe des métadonnées est le
  responsable `docDscr/rspStmt/AuthEnty`. En Lifecycle 4.0, les deux
  deviennent des `Contributor` avec les codes de rôle `Ingénieur référent` et
  `Équipe de production des métadonnées`. Lifecycle 3.3 n'a pas d'emplacement
  de rôle sur `Creator` : ils y sont des `Creator` sans rôle, et la distinction
  ne survit que par le champ source. Cette asymétrie est assumée plutôt que
  d'inventer une extension.
- Les producteurs et diffuseurs deviennent `Publisher` avec un code de rôle.
  Pour un diffuseur, le rôle est l'abréviation, puis l'identifiant local, puis
  le libellé `Diffuseur`, car l'abréviation identifie l'organisation.
- Les contributeurs gardent leur rôle ; aucun rôle par défaut n'est inventé.
- `citLONG` est exporté en `biblCit` en Codebook. Lifecycle n'a pas d'élément
  de citation libre : sa `Citation` est assemblée à partir des composants
  (titres, auteurs, éditeurs, date, langue, DOI), et `citLONG` n'y est pas
  exporté du tout. `citCOURT` serait sinon perdu : il est conservé comme note
  (`notes` en Codebook, `OtherMaterial` de type `Note` en Lifecycle).
- Les affiliations multiples sont réunies par `; ` dans l'attribut unique de
  Codebook. Lifecycle ne garde que la première valeur, car
  `Affiliation`/`affiliation` y sont mono-valués ; les autres ne sont pas
  exportées. En DDI 2.x, l'affiliation est un attribut qualifié, pas un élément
  répétable, d'où ce choix de réunion.
- `prodDate` et `distDate` vont dans leurs blocs Codebook. Lifecycle n'a qu'une
  date de publication : `distDate` gagne, puis `prodDate` ; l'autre n'est pas
  exportée en Lifecycle.

## 5. Couverture : thèmes, géographie, univers

- Les mots-clés acceptent des objets (`keyword`, `keyword@vocabURI`) et des
  chaînes simples. L'URI de vocabulaire est conservée : `vocabURI` en Codebook,
  `controlledVocabularyURN`/`ControlledVocabularyURN` en Lifecycle.
- Les thèmes INED et CESSDA sont deux facettes d'un même concept. Codebook
  garde deux facettes avec `vocab="Ined"` et `vocab="CESSDA Topic Classification"`, ce que
  l'importeur utilise pour restaurer la bonne clé. Lifecycle n'a qu'une liste
  `Subject` : les deux facettes y sont fusionnées, INED d'abord, en conservant
  l'ordre d'origine. Cette fusion est volontaire : inventer une URI de
  vocabulaire pour la facette INED reviendrait à affirmer un vocabulaire
  contrôlé qui n'existe pas.
- Les pays sont stockés comme libellés (`France`), pas comme codes, parce que la
  question `nation` charge le vocabulaire CESSDA `CountryNamesAndCodes`.
  `lib/ddiCountryCodes.ts` est généré depuis ce même vocabulaire et résout le
  libellé en code ISO 3166-1, que Codebook écrit dans `nation/@abbr` et
  Lifecycle dans `CountryCode`/`countryCode`. Les valeurs déjà codées passent
  telles quelles ; un libellé inconnu reste sans code, jamais deviné. Codebook
  répète `nation` une fois par langue, avec `xml:lang` et le même `@abbr`, et
  dérive les libellés de `Intl.DisplayNames` ; les libellés identiques ne sont
  émis qu'une fois. La couverture spatiale descriptive (`geogCover`, plus
  `Pays : …`) conserve toujours le libellé.
- L'univers est toujours émis en Lifecycle, même quand `universe` est vide.
  C'est là que Lifecycle attend la population, la géographie et les périodes,
  et l'unité d'étude 3.3 doit en référencer un ; l'émettre systématiquement
  garde cette référence significative. Sa `description` porte la réponse
  `universe` et son `GeographyOfUniverse` reprend la couverture, de sorte que
  le contexte spatial survit à la fois dans la couverture et dans l'univers.
- `dataKind` est un champ libre qui peut contenir plusieurs valeurs séparées
  par `,` ou `;`. Lifecycle le découpe, car `KindOfData` est répétable et
  adossé à un vocabulaire. Codebook garde la chaîne d'origine, car `dataKind` y
  est un seul élément descriptif et découper perdrait la formulation de
  l'auteur.

## 6. Dates

Les dates sont les données les plus transformées, car le format stocké est un
groupe SurveyJS avec attributs (`timePrd@start`, `collDate@event`…).

- **Assemblage des plages** (`dateRanges()`) : un enregistrement avec une
  valeur directe devient une date simple. `@start` + `@end` forment une plage.
  Un enregistrement `@event: "start"` ouvre une plage et le `@event: "end"`
  suivant la ferme, en prenant la fin dans `@end` ou, quand la valeur était
  stockée dans `@start`, dans `@start`. Une plage restée ouverte est tout de
  même émise. Les deux conventions présentes dans les réponses existantes sont
  donc prises en charge.
- **Propagation du cycle** : à la fermeture, le cycle de l'enregistrement
  d'ouverture gagne, puis celui de l'enregistrement de fermeture.
- **Type du cycle** : `r:Cycle` en 3.3 et `Cycle` en 4.0 sont des entiers. Un
  cycle non entier (par exemple « Questionnaire test ») est abandonné en
  Lifecycle ; Codebook le conserve, car `@cycle` y est une chaîne. C'est le
  seul endroit où la même donnée donne une information différente selon la
  famille, et c'est volontaire : écrire du texte dans un champ entier produit
  un document invalide.
- **Conversion COGS** : les valeurs sont reconnues comme `Duration` (`P…`),
  `DateTime` (`YYYY-MM-DDTHH:MM…`), `Date`, `GYearMonth` (`YYYY-MM`) ou
  `GYear` (`YYYY`), dans cet ordre. Le reste est analysé avec `Date` de
  JavaScript et réduit à une `Date` (jour calendaire) ; les valeurs non
  analysables sont abandonnées plutôt qu'écrites comme dates invalides. DDI 3.3
  reçoit l'équivalent ISO de la même valeur, donc les deux versions portent la
  même date.
- **Codebook** garde des dates lisibles et ajoute les attributs demandés par le
  profil CESSDA. `timePrd` porte `event` et `cycle` et conserve une plage sous
  la forme `début — fin`. `collDate` diffère : une plage devient deux nœuds,
  `event="start"` et `event="end"`, une date seule reçoit `event="single"`, et
  `@date` est ajouté quand la valeur est une date AAAA, AAAA-MM ou AAAA-MM-JJ.
  `prodDate` et `distDate` portent aussi `@date`. L'importeur découpe toujours
  une plage textuelle sur `-`, `–` et `—`, et relit `@date` et `@event`.

## 7. Méthode et événements de collecte

- Les réponses adossées à un vocabulaire (`collModeCV`, `timeMeth`,
  `sampProcVC`, `analyUnit`, `dataKind`) sont stockées sous forme
  d'identifiants ou de notations CESSDA. Avant la génération,
  `lib/ddiControlledVocabularies.ts` les résout en libellés français et
  anglais. Codebook écrit les libellés comme enfants `concept` répétés (avec
  `vocab` et `vocabURI`) pour `anlyUnit`, `timeMeth`, `sampProc`, `collMode` et
  `resInstru` ; Lifecycle écrit le libellé dans la langue de l'étude et attache
  l'URI du vocabulaire CESSDA correspondant (`vocabularies`). Une valeur non
  résolue retombe sur le code brut. `resInstruCV` n'est pas écrit en Lifecycle,
  car un code d'instrument a besoin d'un schéma d'instruments (voir plus bas).
- Le détail libre (`collMode`, `resInstru`, `sampProc`) est attaché au premier
  élément répété correspondant en Lifecycle : la `Description` du premier mode
  de collecte et celle de la première procédure d'échantillonnage. Le texte
  d'instrument va dans la description de l'événement (voir plus bas), car les
  instruments n'y ont pas d'élément répété. Répéter le même paragraphe sur
  chaque mode laisserait croire que chaque mode porte cette description.
- `weight`, `cleanOps` et `dataAppr` n'ont pas de propriété Lifecycle dédiée
  dans le sous-ensemble exporté. Ils sont réunis dans une description
  `DataCollectionMethodology` avec des préfixes explicites (`Pondérations :`,
  `Apurement :`, `Qualité des données :`), ce qui reste du DDI valide et garde
  le texte consultable.
- `frequenc`, `respRate`, `collSitu`, `instrumentDetail` et les noms des
  responsables de collecte n'ont pas non plus d'élément au niveau choisi. Ils
  sont réunis dans la `Description` de l'événement de collecte
  (`Responsable(s) de la collecte :`, `Situation de collecte :`,
  `Fréquence :`, `Instrument :`, `Taux de réponse :`). Ce regroupement dans
  l'événement, plutôt que dans l'étude, reflète l'endroit où l'information se
  rattache.
- **Un événement de collecte par plage de dates.** Sans dates, un événement
  unique est tout de même créé pour ne pas perdre les modes, la situation et
  les pertes. Le nom de l'événement n'est indexé que s'il y en a plusieurs.
  Chaque mode de collecte est répété sur chaque événement : un mode décrit la
  collecte dans son ensemble, et le répéter garde chaque événement autonome.
- `collectionSituation` est écrit à la fois comme propriété d'événement
  (`CollectionSituation`) et dans la description de l'événement, pour rester
  visible quand seule la description est lue. `cleaning` est écrit comme
  `ActionToMinimizeLosses` au niveau de l'événement et aussi replié dans la
  description de la méthodologie, car il concerne autant la collecte entière
  qu'un événement.
- `instruments` (`resInstruCV`) ne sont pas émis comme schéma d'instruments en
  Lifecycle. Seul le texte libre `resInstru` est conservé, dans la description
  de l'événement. Construire un schéma `Instrument` demanderait une référence
  au questionnaire que les métadonnées stockées ne contiennent pas ; un code
  sans schéma serait ambigu.

## 8. Fichiers, ressources et accès

`responses.json` n'a pas d'équivalent de description de fichier en Lifecycle.
L'export utilise donc `OtherMaterialScheme` comme lieu unique pour « tout le
reste », avec un type explicite sur chaque ressource :

| Source | `TypeOfMaterial` Lifecycle | Emplacement Codebook |
| --- | --- | --- |
| `relMats` | `Document` | `othrStdyMat/relMat` avec `label` |
| `relStdies` | `Étude reliée` | `othrStdyMat/relStdy` |
| `website` | `Site web` | `holdings` (texte `Site web de l'enquête`) |
| `url` (DataIned) | `Site web` (source de repli pour `website`) | `holdings` (texte `DataIned`) |
| `relCit@arch` | `Bibliographie` | `othRefs` avec `Bibliographie Archined :` |
| `relCit@ged` | `Bibliographie` | `othRefs` avec `Bibliographie Zotero :` |
| `citCOURT` | `Note` | `notes` avec `Citation courte :` |
| `madProgedo` | `Accès` | `dataAccs/setAvail/notes` |
| `fileDscrs` | `Fichier de données` | un `fileDscr` par fichier |

- **Les fichiers deviennent des entrées `OtherMaterial`** dont la description
  est composée : `nom — contenu — n observations — n variables — Type : …`.
  Le sous-ensemble Lifecycle exporté n'a pas d'objet de description de
  fichier ; ces métadonnées sont assez importantes pour ne pas être perdues, et
  la description garde chaque champ, y compris les types de fichier qui n'ont
  pas de propriété séparée.
- **L'indicateur Progedo** est un booléen. Codebook n'émet une note d'accès
  lisible que s'il est vrai. Lifecycle émet une ressource d'accès avec une
  description fixe issue des libellés de la table. L'absence de l'indicateur
  signifie « non documenté », pas « pas d'accès » : rien n'est émis pour faux.
- **Les libellés sont générés en français** et viennent de la table de
  conversion, pas des réponses. Ils sont stables et peuvent être traduits sans
  toucher au code.
- `relMat` utilise l'attribut `label` pour le nom et met la description et
  l'URL dans le texte. Cette forme est valide dans les trois versions Codebook ;
  l'importeur accepte aussi un attribut `URI` écrit par d'autres outils, et la
  convention ` — <url>` utilisée ici se redécoupe en description et URL.
- Les textes `othRefs` commencent par un préfixe fixe
  (`Bibliographie Archined :`, `Bibliographie Zotero :`) précisément pour que
  l'importeur restaure `relCit@arch`/`relCit@ged` ; c'est une convention
  d'aller-retour documentée, pas une décoration.

## 9. Forme de la sortie

- **XML Codebook** : une déclaration XML, `UTF-8`, indentation de deux espaces,
  une racine `<codeBook>` avec l'espace de noms, `xmlns:xsi`, un
  `xsi:schemaLocation` construit à partir des URL officielles des XSD, et
  `version="<version>"`. Les sections suivent l'ordre du schéma et les sections
  vides sont omises.
- **XML Lifecycle 3.3** : préfixes `ddi`, `r`, `s`, `d`, `c`, `xhtml`, `xsi`
  et `xsi:schemaLocation`, tous issus de la table. L'instance contient sa
  citation, sa couverture et l'unité d'étude ; les modules sont imbriqués là où
  3.3 les attend. `xml:lang` est posé sur chaque `r:String`, `r:Subject` et
  `r:Keyword`.
- **JSON Lifecycle 4.0** : une liste `topLevelReferences` avec l'identifiant de
  l'instance racine, et une liste `items` ordonnée racine, unité d'étude,
  collecte, méthodologie, univers, schéma de ressources, puis chaque ressource.
  Les objets se référencent avec des objets `$type` +
  `URN`/`Agency`/`ID`/`Version` au lieu de s'imbriquer. La langue est portée par
  `Lang` sur l'instance et l'unité d'étude, et par des paires
  `{"@language", "@value"}` pour chaque chaîne.
- Le document 4.0 n'a **pas de propriété `$schema`** : l'URL de publication du
  schéma n'est pas résolvable de façon fiable et le schéma utilise un
  vocabulaire d'extension COGS. La validation se fait avec le schéma conservé
  dans le dépôt, en CI (`ajv --strict=false -c ajv-formats`), ce qui évite
  d'affirmer une URL pouvant renvoyer 404.
- La sortie est déterministe : même entrée, mêmes octets (ordre des clés fixe,
  indentation fixe, saut de ligne final). C'est ce qui rend les fixtures de CI
  et les relectures de diff pertinentes.

## 10. Aiguillage des versions et noms de fichiers

`GET /api/survey/<token>/export/ddi?version=…` accepte `2.6`, `2.5`, `2.1`,
`3.3` et `4.0`. Une version absente ou inconnue retombe sur `2.6`, ce qui
préserve le comportement des liens existants. Le type MIME et l'extension
viennent de la table Lifecycle pour 3.3/4.0 et sont fixés à
`application/xml`/`xml` pour Codebook. Le nom est
`<nom>-ddi-<version>.<ext>`, transcrit en ASCII depuis le nom de l'instance ;
le téléchargement n'est pas mis en cache. Jeton admin absent ou invalide → 403,
instance inconnue ou réponses vides → 404, échec de génération → 500.

## 11. Import et aller-retour (Codebook uniquement)

L'importeur est l'inverse des décisions Codebook, avec de la tolérance pour les
fichiers produits par d'autres outils :

- limite de 10 Mo, DTD refusées (pas d'expansion d'entités), syntaxe XML
  vérifiée avant l'analyse, version détectée par `codeBook/@version` puis par
  l'espace de noms.
- Les éléments sans attribut sont normalisés en enregistrements, pour que tous
  les mappeurs traitent les nœuds de la même façon.
- `stdyDscr` est préféré à `docDscr` ; le suffixe ` — Documentation DDI` est
  retiré du titre pour qu'un réimport n'en accumule pas.
- Les référents sont détectés par le texte du rôle (`ingénieur référent`) ; un
  `othId` sans rôle reste un contributeur. Les vocabulaires `topcClas` inconnus
  sont importés comme thèmes INED avec un avertissement plutôt qu'ignorés.
- Les valeurs répétées de `sampProc`, `collMode` et `resInstru` sont réparties
  entre concepts de vocabulaire contrôlé (`sampProcVC`, `collModeCV`,
  `resInstruCV`) et texte libre (`sampProc`, `collMode`, `resInstru`). Une
  valeur est un concept lorsqu'elle a un enfant `concept` ou qu'elle est
  purement numérique (export non enrichi). L'importeur conserve le libellé de
  la langue du document ; les types numériques ne sont plus restaurés depuis le
  XML.
- Les exports bilingues sont importés dans la langue du document : les enfants
  `concept` et les éléments répétés `topcClas`/`nation` sont filtrés par
  `xml:lang`, puis `nation` est dédupliqué par `@abbr` et `topcClas` par `@ID`
  ou notation.
- `timePrd`, `collDate`, `relMat` et `relStdy` sont redécoupés sur les
  séparateurs `—`/`-` utilisés à l'export.
- `dataAccs` présent → `madProgedo = true`. L'inverse n'est pas exact : un
  indicateur faux n'est pas exporté, il revient donc absent.
- Ce qui ne fait pas l'aller-retour : les exports Lifecycle (non importables),
  les informations structurées repliées dans des descriptions (traitement
  méthodologique, descriptions d'événements, résumés de fichiers), les codes
  numériques qui étaient textuels à la source, et tout élément hors du registre
  ou des mappeurs écrits à la main. L'import remplace les métadonnées de
  l'instance (sauf `logoFile`) ; il ne fusionne pas.

## 12. Étendre la conversion

**Lifecycle** — la plupart des changements sont des données :

1. Ajoutez ou réordonnez les clés source dans `sources` (champs plats) ou
   `itemFields` (objets répétés).
2. Ajoutez les nouveaux noms DDI dans `elements` pour **les deux** versions ;
   ajoutez un `label` ou un `vocabulary` si l'élément est généré.
3. Traitez-le dans `lib/ddiLifecycle.ts` s'il s'agit d'une nouvelle structure ;
   les générateurs 3.3/4.0 ne changent que si l'élément doit apparaître à un
   endroit précis de la séquence du schéma.
4. Ajoutez la clé dans `tests/ddi/fixtures/full.json` ; le workflow valide les
   cinq exports.

**Codebook** — la position compte :

1. Ajoutez une entrée de registre à la position exacte exigée par le XSD, ou
   étendez le générateur correspondant pour les structures.
2. Restreignez-la avec `versions` si l'élément n'existe pas en 2.1.
3. Validez : `xmllint --nonet --schema tests/ddi/schemas/codebook-<version>/…`
   pour chaque version prise en charge.

Un document bien formé ne suffit pas : `xs:sequence` et les attributs
obligatoires font de la validation par schéma le seul contrôle fiable. C'est
pourquoi le workflow (`.github/workflows/ddi-validation.yml`) valide chaque
export à chaque changement plutôt que de compter sur des vérifications
manuelles.

## 13. Limites connues et choix assumés

| Limite | Conséquence | Raison |
| --- | --- | --- |
| Pas d'import Lifecycle | Les fichiers Lifecycle ne peuvent pas être réimportés | Le modèle stocké est plat ; un inverse sans perte demanderait un modèle plus riche |
| `Cycle` doit être numérique | Les cycles en texte libre disparaissent en Lifecycle | Le schéma le type comme entier |
| Les instruments ne sont pas modélisés en Lifecycle | Les codes d'instruments n'y sont pas exportés | Aucune référence de questionnaire à laquelle les rattacher |
| Les rôles de référent et d'équipe sont absents de Lifecycle 3.3 | Le rôle n'est pas récupérable d'un fichier 3.3 | `Creator` n'a pas d'emplacement de rôle dans la forme retenue |
| Seule la première affiliation est exportée en Lifecycle | Les autres affiliations y sont perdues | `Affiliation` est mono-valué |
| Les déclarations de version autres que l'identifiant numérique ne sont pas sérialisées en Lifecycle | Dates et notes de version n'existent qu'en Codebook | La `Version` de l'objet doit rester utilisable dans une URN |
| Une seule de `distDate`/`prodDate` est exportée en Lifecycle | La seconde date de publication y est perdue | Une citation n'a qu'une date de publication |
| Les libellés de pays inconnus n'ont pas de code | Aucun `CountryCode`/`abbr` n'est écrit pour eux | Le libellé est conservé, mais un code ne peut pas être inventé |
| `dataKind` diffère entre les familles | Codebook garde une chaîne, Lifecycle la découpe | Codebook n'a qu'un élément descriptif |
| Les métadonnées de fichiers sont résumées en Lifecycle | Le détail des fichiers est textuel, leurs versions absentes | Pas d'objet fichier dans le sous-ensemble exporté |
| Les dates non analysables sont abandonnées en Lifecycle | Certaines valeurs disparaissent des exports Lifecycle | Écrire une non-date est pire ; Codebook garde le texte brut |
| Pas de `$schema` dans le JSON 4.0 | Les consommateurs doivent connaître le schéma | L'URL publiée n'est pas fiable ; la CI utilise une copie locale |
| Les libellés bilingues ne sont pas représentables en Lifecycle | Lifecycle exporte un seul libellé, dans la langue de l'étude | `CodeValueType` n'a pas d'attribut de langue |

Ces limites sont préférables à l'invention d'identifiants, de vocabulaires ou
de structures que les données source ne peuvent pas justifier : un export
valide, déterministe et honnête sur sa provenance est plus facile à consommer
et à maintenir qu'un export qui devine.

## 14. Validation et conformité au profil CESSDA

Deux questions différentes sont posées à un export, et elles restent
séparées.

**Le fichier est-il bien formé et valide au schéma ?** Les générateurs
ciblent les schémas DDI officiels, et la CI le prouve : `xmllint` pour
Codebook 2.6, 2.5, 2.1 et Lifecycle 3.3, `ajv-cli` pour Lifecycle 4.0. Un
document valide au schéma peut rester sémantiquement pauvre, mais il ne peut
pas casser le parseur d'un consommateur.

**Le document satisfait-il le profil Data Catalogue du CESSDA ?** Ce profil est
un ensemble de contraintes XPath ajoutées au schéma : `IDNo` doit porter un
`agency`, `holdings` a besoin d'un `URI`, un `distrbtr` est obligatoire, un
`abstract` est obligatoire, les nœuds textuels ont besoin de `xml:lang`, les
nœuds de date de `@date` et `@event`. Le CESSDA publie ce profil comme profil
CMV et l'exécute sur <https://cmv.cessda.eu> avec des gates allant de `BASIC`
à `STRICT`.

L'application valide avec le gate **`STANDARD`**, le premier qui signale aussi
les nœuds recommandés. Deux choix en découlent :

- **Valider dans l'application, pas seulement en CI.** L'export est une action
  d'administration : la personne qui exporte doit voir le verdict à côté de
  l'instance plutôt que de le découvrir dans un journal de build. Le XML est
  généré en mémoire et envoyé au CMV, donc rien n'est écrit sur disque et
  aucune URL publique n'est nécessaire.
- **Seules 2.6 et 2.5 sont proposées.** Le CESSDA ne publie pas de profil pour
  DDI 2.1 ni pour Lifecycle 3.3/4.0. Inventer un profil local mesurerait nos
  propres choix, pas la conformité CESSDA ; le bouton est donc masqué pour ces
  versions et le contrôle de schéma y reste le seul gate.

La tâche CI est volontairement **indicative** : elle échoue si l'API est
injoignable, mais publie les violations de profil dans le résumé du job au
lieu de faire échouer la construction. C'est un choix de périmètre assumé :
les documents générés sont valides au schéma, et les attributs techniques
demandés par le profil sont désormais dérivés des réponses. Ce qui reste
relève des données sources, pas d'un bug du générateur :

| Nœud de profil restant | Pourquoi il n'est pas inventé |
| --- | --- |
| `AuthEnty/ExtLink` | Le questionnaire n'a pas d'identifiant d'auteur (par exemple un ORCID) |
| `serStmt` | Une étude n'est pas rattachée à une série |
| `useStmt/restrctn` | Les conditions d'accès sont une mention juridique propre à chaque étude |

Les nœuds obligatoires (`IDNo` avec `agency`, `holdings@URI`, `distrbtr`,
`abstract`) sont émis dès que le champ correspondant est rempli ; le jeu de
données minimal les laisse vides à dessein, ce qui explique qu'il échoue
toujours au profil.

Remplir ces nœuds avec des constantes rendrait l'indicateur vert en rendant les
métadonnées moins vraies. Les champs dérivables des réponses sont désormais
générés (`xml:lang`, `@date`, `@event`, `nation@abbr`, noms et URI des
vocabulaires, libellés `concept` bilingues), et les questionnaires portent
maintenant `lang`, `IDNo@agency` et un `dataKind` par défaut. Les nœuds restants demandent de nouvelles
questions ou de vraies réponses. En attendant, un indicateur rouge qui nomme
les nœuds manquants est plus utile qu'un indicateur vert qui les masque.
`scripts/cmv-validate.ts --strict` et l'entrée `strict` du workflow fournissent
le gate bloquant pour le jour où ces champs existeront.
