# DDI dans FLUVIAL

[English](DDI.md) · **Français**

Ce document explique comment FLUVIAL produit et consomme le DDI. Il couvre le
XML DDI Codebook (2.6, 2.5, 2.1), les formats DDI Lifecycle en export seule
(3.3 XML et 4.0 JSON), le fonctionnement du registre de champs, et l'ajout d'un
nouveau champ de métadonnées sans casser la sortie DDI.

Les raisons des choix de conversion — ce qui est replié dans un autre élément,
ce qui est écarté et pourquoi — sont documentées séparément dans
[`DDI-mapping.fr.md`](DDI-mapping.fr.md).

## Vue d'ensemble

FLUVIAL stocke les métadonnées d'enquête sous la forme d'un **objet JSON plat**
dans `data/responses/<survey-token>/responses.json`. Chaque clé correspond au
`name` d'une question SurveyJS déclarée dans le questionnaire de l'instance,
sous `data/questionnaires/` (les instances historiques utilisent
`data/survey-template.json`).

Les fichiers DDI sont **générés à la demande** à partir de ce JSON. Le format de
stockage JSON ne change pas lors de l'export. Pour le DDI Codebook, l'import
fonctionne dans le sens inverse : un fichier est analysé puis converti vers la
même structure JSON plate, ce qui remplace les métadonnées de l'instance. Les
exports DDI Lifecycle 3.3 et 4.0 sont disponibles en export seule.

Les schémas de la DDI Alliance ne sont **ni téléchargés ni lus à l'exécution**.
Les URL de schéma sont uniquement écrites dans les métadonnées XML/JSON et
reliées depuis l'interface d'administration. Elles servent pendant le
développement à vérifier que les fichiers générés sont valides.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `lib/ddiXml.ts` | Primitives de nœuds XML et rendu (`leaf`, `branch`, `renderNode`, utilitaires de texte). |
| `lib/ddiMapping.ts` | Registre déclaratif pour les champs simples, plus `mappedNodes()` utilisé par l'export. |
| `lib/ddi.ts` | Générateur DDI Codebook 2.6 / 2.5 / 2.1 et constructeurs écrits à la main pour les sections complexes. |
| `lib/ddiLifecycleMapping.ts` | Chargeur typé de la table de conversion Lifecycle paramétrable. |
| `lib/ddiLifecycle.ts` | Modèle d'étude normalisé partagé par les générateurs Lifecycle. |
| `lib/ddiLifecycle33.ts` | Générateur DDI Lifecycle 3.3 XML. |
| `lib/ddiLifecycle40.ts` | Générateur DDI Lifecycle 4.0 JSON. |
| `lib/ddiImport.ts` | Analyseur DDI et mappage inverse, y compris l'import via le registre. |
| `app/api/survey/[token]/export/ddi/route.ts` | Point d'accès d'export protégé par l'administrateur. |
| `app/api/survey/[token]/import/ddi/route.ts` | Point d'accès d'import protégé par l'administrateur. |
| `app/api/survey/[token]/validate/ddi/route.ts` | Point d'accès de validation CESSDA CMV protégé par l'administrateur. |
| `lib/ddiCmv.ts` | Client du CESSDA Metadata Validator (DDI 2.6 / 2.5, gate `STANDARD`). |
| `lib/ddiCountryCodes.ts` | Table générée libellé → code ISO 3166-1 pour `nation@abbr` et `CountryCode` en Lifecycle. |
| `lib/ddiControlledVocabularies.ts` | Résout les identifiants et notations des vocabulaires contrôlés CESSDA stockés par les questionnaires en libellés français et anglais. |
| `scripts/ddi-country-codes.js` | Régénère cette table depuis le vocabulaire pays du CESSDA. |
| `app/admin/page.tsx` | Sélecteur de version, liens de documentation, boutons d'export, d'import et de validation CMV. |
| `data/questionnaires/*.json` | Questionnaires SurveyJS ; les `name` des questions deviennent les clés JSON. |
| `data/survey-template.json` | Questionnaire historique conservé pour les instances créées avant le dossier `data/questionnaires/`. |
| `data/ddi-lifecycle-mapping.json` | Table de conversion paramétrable pour DDI Lifecycle 3.3 / 4.0. |
| `data/responses/<token>/responses.json` | Métadonnées stockées pour une instance d'enquête. |

## Flux d'export

```
responses.json
    │  JSON plat : { idno, titl, nation: [...], timePrd: [...], ... }
    ▼
lib/ddiLifecycle.ts          lib/ddi.ts
    │  modèle d'étude normalisé  ├── buildTitleStatement / buildStudyCitation
    │                            ├── buildMethod / buildAccess
    │                            ├── buildFileDescriptions
    │                            └── mappedNodes(...)  ← lib/ddiMapping.ts
    ├── lib/ddiLifecycle33.ts ──► DDI Lifecycle 3.3 XML
    └── lib/ddiLifecycle40.ts ──► DDI Lifecycle 4.0 JSON

lib/ddi.ts ──► XML DDI Codebook 2.6, 2.5 ou 2.1
```

L'interface d'administration appelle :

```http
GET /api/survey/<instanceId>/export/ddi?version=2.6
Authorization: Bearer <adminToken>
```

La route charge l'instance par son `id`, charge ses réponses par son `token`,
appelle le générateur choisi et renvoie le fichier en pièce jointe. Les versions
acceptées sont `2.6` (par défaut), `2.5`, `2.1`, `3.3` et `4.0`. Codebook et
Lifecycle 3.3 renvoient `application/xml` ; Lifecycle 4.0 renvoie
`application/json`.

## Flux d'import

```
XML DDI
    ▼
lib/ddiImport.ts
    ├── SyntaxValidator (fast-xml-validator, rejette le XML mal formé)
    ├── rejet des DTD, limite de 10 Mo
    ├── détection de la version via @version / l'espace de noms
    ├── conversion des éléments connus vers le JSON plat
    └── applyMappedFields(...)  ← champs simples issus de lib/ddiMapping.ts
    ▼
responses.json (métadonnées remplacées ; logoFile conservé)
```

L'interface d'administration appelle :

```http
POST /api/survey/<instanceId>/import/ddi
Authorization: Bearer <adminToken>
Content-Type: application/xml

<codeBook ...>...</codeBook>
```

L'import est réalisé **au mieux** (« best-effort »). Le DDI ne peut pas
représenter toutes les valeurs propres à FLUVIAL (voir
[Limites de l'aller-retour](#limites-de-laller-retour)).

## Le registre de champs

`lib/ddiMapping.ts` contient `DDI_FIELD_MAPPINGS`, un tableau ordonné de
correspondances de champs simples. Les mêmes entrées sont utilisées par
l'export (`mappedNodes`) et par l'import (`applyMappedFields`) : un champ
simple, scalaire ou liste, n'est donc déclaré qu'une seule fois.

### Anatomie d'une entrée

```ts
interface DdiFieldMapping {
  key: string;              // clé JSON / nom de la question SurveyJS
  element: string;          // nom de l'élément DDI
  parent: string;           // chemin du parent depuis <codeBook>
  kind?: 'text' | 'list';   // par défaut : text
  sourceKeys?: string[];    // clés JSON à essayer, par défaut : [key]
  itemKeys?: string[];      // clés à lire lorsque les éléments de la liste sont des objets
  attrs?: Record<string, string>; // attributs XML statiques
  itemAttrs?: (value: string) => XmlAttrs | undefined; // attributs par élément
  numeric?: boolean;        // convertit à l'import les valeurs de liste d'apparence numérique
  singleAsScalar?: boolean; // une seule valeur de liste -> scalaire, et non un tableau à un élément
  versions?: DdiVersion[];  // restreint à 2.6, 2.5 et/ou 2.1
}
```

## Ajouter un champ simple

Le cas le plus simple est celui d'un champ dont le parent DDI est déjà relié au
registre. Exemple : ajouter une question en texte libre « Notes sur la
collecte » et l'exporter dans `<method><notes>`.

### 1. Ajouter la question au questionnaire

Dans chaque questionnaire de `data/questionnaires/` (au moins `fr.json` et
`en.json`), dans la page concernée :

```json
{
  "type": "comment",
  "name": "collNotes",
  "title": "Notes sur la collecte"
}
```

Le `name` devient la clé dans `responses.json`. Il faut le garder stable : les
réponses existantes sont indexées par cette clé.

`defaultValue` pré-remplit la réponse des nouvelles instances. Les
questionnaires fournis ne l'utilisent que pour du texte réutilisable : `lang`
(`fr`/`en`), `IDNo@agency` (`Ined`) et `dataKind` (`Données d'enquête` /
`Survey data`). Les valeurs propres à une étude (titre, personnes, dates,
mots-clés) n'ont pas de valeur par défaut.

### 2. Ajouter une entrée au registre

Dans `lib/ddiMapping.ts` :

```ts
{
  key: 'collNotes',
  element: 'notes',
  parent: 'stdyDscr/method',
},
```

C'est suffisant. `buildMethod()` appelle déjà
`mappedNodes('stdyDscr/method', ...)` entre `<dataColl>` et `<anlyInfo>`, et
`importDdiCodebook()` appelle déjà `applyMappedFields()` pour le même parent.

L'export contient désormais :

```xml
<method>
  <dataColl>...</dataColl>
  <notes>Texte saisi dans le formulaire</notes>
  <anlyInfo>...</anlyInfo>
</method>
```

et l'import remet le texte dans `data.collNotes`.

### 3. Facultatif : ajouter une pastille de documentation

Si l'élément ne figure pas déjà dans `DDI_ELEMENT_NAMES` dans
`app/admin/page.tsx`, ajoutez-le afin que l'interface d'administration renvoie
vers sa documentation officielle.

### 4. Valider

Voir [Validation](#validation).

## Parents déjà reliés

Ces chemins de parent disposent déjà d'un appel `mappedNodes()` à l'export et
d'un appel `applyMappedFields()` à l'import. Ajouter une entrée pour l'un
d'eux ne nécessite que l'entrée de registre.

| Chemin du parent | Position dans le XML | Champs actuels du registre |
| --- | --- | --- |
| `stdyDscr/citation/titlStmt` | après `<titl>`, avant `<IDNo>` | `subTitl`, `altTitl`, `parTitl` |
| `stdyDscr/stdyInfo/sumDscr` | après `<timePrd>` et `<collDate>` | `nation`, `geogCover`, `geogUnit`, `analyUnit`, `universe`, `dataKind` |
| `stdyDscr/method` | après `<dataColl>`, avant `<anlyInfo>` | aucun pour l'instant (prêt pour des champs de type notes, p. ex. `collNotes`) |
| `stdyDscr/method/anlyInfo` | à l'intérieur de `<anlyInfo>` | `respRate`, `dataAppr` |

### Règle d'ordre

Les entrées d'un même parent sont émises dans l'ordre du tableau. Cet ordre doit
respecter la séquence du schéma DDI. Par exemple, dans `sumDscrType`, le schéma
attend :

```text
timePrd, collDate, nation, geogCover, geogUnit, geoBndBox, boundPoly,
anlyUnit, universe, dataKind
```

Une nouvelle entrée `nation` doit être placée à côté de l'entrée `nation`
existante, et non à la fin du tableau. La placer après `dataKind` produit un
XML bien formé mais invalide au regard du schéma.

### Ajouter un nouveau parent

Lorsque la section cible ne figure pas dans le tableau ci-dessus, il faut la
relier une première fois :

1. Dans le constructeur correspondant de `lib/ddi.ts`, insérer l'appel au
   registre à la position correcte selon le schéma :

   ```ts
   branch('parentElement', [
     ...customNodes,
     ...mappedNodes('path/to/parent', data, version),
     ...otherNodes,
   ]);
   ```

2. Dans `lib/ddiImport.ts`, après avoir résolu l'enregistrement du parent
   analysé, appeler :

   ```ts
   applyMappedFields(data, parentRecord, version, 'path/to/parent');
   ```

3. Ajouter les entrées au registre.

Ensuite, les champs simples supplémentaires de ce parent ne nécessitent plus
que des entrées de registre.

## Champs complexes

Le registre est volontairement limité aux éléments feuilles dont la valeur est
directement une valeur ou une liste JSON. Les cas suivants restent dans du code
écrit à la main, car ils impliquent des personnes, des attributs issus de
plusieurs clés JSON, des groupes répétés ou de la validation :

| Section | Emplacement |
| --- | --- |
| Titres, numéros d'identification, DOI | `buildTitleStatement` / `buildStudyCitation` |
| Équipe des métadonnées, auteurs, contributeurs, producteurs, financeurs, diffuseurs | `buildDocDescription` / `buildStudyCitation` |
| Mots-clés et thématiques INED/CESSDA | `keywordNodes` / `topicClassNodes` |
| Périodes temporelles et dates de collecte avec attributs | `buildStudyInfo` |
| Collecteurs de données avec abréviation/affiliation | `buildMethod` |
| Champs à vocabulaire contrôlé (`sampProcVC`, `collModeCV`, `resInstruCV`, `timeMeth`, `analyUnit`) | `buildMethod` / `controlledConceptNodes` |
| Indicateur d'accès aux données (`madProgedo`) | `buildAccess` |
| Matériaux associés, études associées, bibliographies | `buildRelatedMaterials` |
| Descriptions de fichiers et versions de fichiers | `buildFileDescriptions` |

Pour ces cas, suivez les mêmes quatre étapes que pour
[Ajouter un nouveau parent](#ajouter-un-nouveau-parent), mais écrivez à la main
la construction des nœuds et le mappage inverse, en utilisant les utilitaires
de `lib/ddiXml.ts` (`leaf`, `branch`, `recordList`, `firstString`, `valueList`)
et de `lib/ddiImport.ts` (`textOf`, `attr`, `list`, `records`).

## DDI 2.6, 2.5 et 2.1

| | DDI 2.6 | DDI 2.5 | DDI 2.1 |
| --- | --- | --- | --- |
| Espace de noms | `ddi:codebook:2_6` | `ddi:codebook:2_5` | `http://www.icpsr.umich.edu/DDI` |
| `codeBook/@version` | `2.6` | `2.5` | `2.1` |
| Sélecteur | Sélecteur global d'administration | Sélecteur global d'administration | Sélecteur global d'administration |

Un seul générateur gère les trois versions. Le DDI 2.6 est rétrocompatible avec
le 2.5 : un document 2.5 valide devient un document 2.6 valide en changeant
l'espace de noms et l'attribut `codeBook/@version`. Le générateur utilise donc
le chemin de code 2.5 pour la 2.6, sauf si un champ nécessite une forme propre
à une version. Le comportement spécifique à une version se trouve dans :

- `versionStatementNode()` : DDI 2.5 et 2.6 stockent la date de version dans
  `<notes>`, DDI 2.1 la stocke dans l'attribut `date`.
- `buildFileDescriptions()` : DDI 2.1 ne conserve que le premier nom de
  fichier, type de fichier et version de fichier. DDI 2.5 et 2.6 conservent des
  éléments répétables.

Chaque élément textuel porte `xml:lang`, sauf `altTitl`. La valeur vient de la
réponse `lang` de l’instance (`fr` par défaut), puis de la langue du
questionnaire. `parTitl` utilise toujours l’autre langue.
`IDNo@agency` remplit l’attribut `agency` de l’identifiant d’étude, `@date`
est ajouté aux dates de production et de distribution, et les dates de
collecte deviennent des nœuds `start`/`end` avec `@event`.

### Vocabulaires contrôlés CESSDA

Plusieurs réponses du questionnaire sont chargées depuis l'API des
vocabulaires CESSDA (`choicesByUrl`). La valeur stockée n'est pas toujours
lisible : `timeMeth`, `sampProcVC`, `collModeCV`, `resInstruCV` et `analyUnit`
stockent des identifiants numériques, `topcClas@Cessda` stocke une notation et
`nation` stocke un titre anglais. `lib/ddiControlledVocabularies.ts` résout ces
valeurs avant la génération :

- **Versions figées.** Chaque vocabulaire est interrogé dans la version figée
par les questionnaires, pas dans la dernière version publiée. Les
identifiants numériques changent selon la version et la langue :
`AnalysisUnit` est donc demandé en `2.0.2` en français et en `2.0.0` en
anglais ; les autres vocabulaires utilisent la même version dans les deux
langues (`TimeMethod 1.2.3`, `SamplingProcedure 2.0.0`,
`ModeOfCollection 5.0.0`, `TypeOfInstrument 1.1.2`,
`TopicClassification 4.2.2`).
- **Correspondance entre langues.** Une valeur est cherchée par identifiant
numérique, puis par notation, puis par titre normalisé. La notation stable
sert de clé pour retrouver le libellé dans l'autre langue.
- **Cache et nouvelles tentatives.** Les index des vocabulaires sont mis en
cache pour la durée de vie du processus serveur. Les requêtes sont limitées à
deux à la fois et réessayées, car l'API refuse les rafales. Un échec n'est pas
mis en cache : un export ultérieur peut réussir.
- **Repli hors ligne.** Si l'API est injoignable ou si une valeur est
introuvable, le générateur écrit la valeur brute au lieu d'inventer un
libellé. Un export reste donc toujours possible.

Codebook 2.6/2.5/2.1 émet les libellés ainsi :

- `anlyUnit`, `timeMeth`, `sampProc`, `collMode` et `resInstru` sont des
éléments `conceptualTextType`. Chaque valeur devient un élément parent avec
des enfants `concept` répétés, un par langue, portant `xml:lang`, `vocab` et
`vocabURI="…?lang=fr|en"`. Le parent porte `@xml:lang` et le libellé dans
la langue du document, comme le demande le profil CESSDA et comme le fait la
référence MFV ; les enfants `concept` ajoutent l'autre langue. Le détail libre
(`sampProc`, `collMode`, `resInstru`) reste un élément séparé.
- `topcClas@Cessda` est une feuille : l'élément est répété une fois par langue
avec `vocab="CESSDA Topic Classification"` et l'URI du vocabulaire. `@ID`
porte la notation sur la première langue seulement, car `xs:ID` doit être
unique dans le document.
- `nation` est répété une fois par langue avec `@abbr` contenant le code ISO
3166-1 alpha-2. Les libellés viennent de `Intl.DisplayNames` ; les libellés
identiques (par exemple `France`) ne sont émis qu'une fois. Un pays sans code
connu conserve le libellé stocké.

Lifecycle ne porte qu'une langue de métadonnées : il écrit donc le libellé dans
la langue de l'étude et attache l'URI du vocabulaire. Les libellés bilingues ne
peuvent pas être représentés dans la forme `CodeValueType` de Lifecycle. En DDI
3.3 le libellé est le texte de l'élément ; en DDI 4.0 c'est `StringValue`.

Lors de l'ajout d'un champ, vérifiez que l'élément et ses attributs existent
dans chaque version activée. Sinon, utilisez le motif existant
`version === '2.1'` ou ajoutez une restriction `versions` à l'entrée du
registre.

## DDI Lifecycle 3.3 et 4.0

DDI Lifecycle est un modèle plus récent et modulaire. FLUVIAL exporte deux
versions :

| | DDI Lifecycle 3.3 | DDI Lifecycle 4.0 |
| --- | --- | --- |
| Sérialisation | XML | JSON |
| Type MIME | `application/xml` | `application/json` |
| Extension | `.xml` | `.json` |
| Racine | `ddi:DDIInstance` | `topLevelReferences` + `items` |
| Générateur | `lib/ddiLifecycle33.ts` | `lib/ddiLifecycle40.ts` |

Les deux générateurs consomment le modèle d'étude normalisé produit par
`lib/ddiLifecycle.ts`. Ce module lit `responses.json` une seule fois en
appliquant la table de conversion des clés source ; chaque générateur range
ensuite le modèle dans l'ordre du schéma de sa version. DDI Lifecycle est
**disponible en export seule** : l'import continue d'accepter les Codebook 2.6,
2.5 et 2.1.

### La table de conversion paramétrable

`data/ddi-lifecycle-mapping.json` contient la table de conversion.
`lib/ddiLifecycleMapping.ts` est le chargeur typé et le seul module qui lit le
fichier. Les générateurs demandent des valeurs nommées : modifier une clé
source, un nom d'élément ou un libellé ne demande pas de toucher au code.

| Section | Contenu |
| --- | --- |
| `agency`, `language`, `version` | Valeurs par défaut pour l'agence des URN, la langue des métadonnées et la version lorsqu'aucune déclaration de version n'existe dans `responses.json`. |
| `versions` | Format, type MIME, extension, espace de noms, URL de schéma, nom racine et préfixes XML de chaque version. |
| `labels` | Libellés français générés : type d'étude, événement de collecte, rôles, noms des ressources, libellé de fichier... |
| `vocabularies` | URI des vocabulaires contrôlés CESSDA utilisés par `controlledVocabularyURN` / `ControlledVocabularyURI`. |
| `sources` | Clés JSON plates de chaque valeur logique, par ordre de priorité. Exemple : `analysisUnits: ["analyUnit", "anlyUnit"]` accepte les deux orthographes. |
| `itemFields` | Clés lues dans les objets répétés (personnes, financeurs, fichiers, dates, déclarations de version). |
| `listSeparators` | Séparateurs utilisés pour découper une chaîne en plusieurs valeurs ; `dataKind` utilise `,` et `;`. |
| `elements` | Noms d'éléments XML DDI 3.3 et noms de propriétés JSON DDI 4.0. |

Modifiez directement le fichier JSON puis redémarrez le serveur de
développement : il est importé statiquement. Le fichier doit rester un JSON
valide. Un nom manquant déclenche une erreur explicite du type
`Correspondance DDI Lifecycle 3.3 manquante pour « language ».`

### Résumé des correspondances

| Données FLUVIAL | Emplacement DDI Lifecycle |
| --- | --- |
| `titl`, `subTitl`, `altTitl`, `parTitl` | `Citation/Title`, `SubTitle`, `AlternateTitle`. |
| Auteurs, référents, équipe des métadonnées | `Citation/Creator` (nom et affiliation). |
| Producteurs, diffuseurs | `Citation/Publisher` avec un code de rôle. |
| Contributeurs | `Citation/Contributor` avec un code de rôle. |
| `IDNo@DOI` | `Citation/InternationalIdentifier` avec l'agence `DOI`. |
| `topcClas@Ined`, `topcClas@Cessda`, `keywords` | `Coverage/TopicalCoverage` (`Subject`, `Keyword`). Les mots-clés conservent leur URI de vocabulaire. |
| `nation`, `geogCover` | `Coverage/SpatialCoverage` et `Universe/GeographyOfUniverse`. |
| `timePrd` | `Coverage/TemporalCoverage/ReferenceDate` et `Universe/TimePeriod`. |
| `analyUnit`, `dataKind` | `StudyUnit/AnalysisUnit`, `StudyUnit/KindOfData`, avec les URI CESSDA. |
| `financer` | `StudyUnit/FundingInformation`. |
| `collDate`, `collModeCV`, `collMode`, `collSitu`, `cleanOps` | `DataCollection` → `Methodology` et `CollectionEvent`. |
| `timeMeth`, `sampProcVC`, `sampProc`, `weight`, `dataAppr` | `Methodology` (`TimeMethod`, `SamplingProcedure`, `DataCollectionMethodology`). |
| `relMats`, `relStdies`, bibliographies, site web, fichiers, accès Progedo | `OtherMaterialScheme` → entrées `OtherMaterial`. |

Les dates sont normalisées vers les variantes COGS de DDI 4 (`Date`,
`GYearMonth`, `GYear`, `Duration`...). DDI 3.3 reçoit l'équivalent au format ISO.

En DDI 3.3, l'unité d'étude référence l'univers (`UniverseReference`), la
composante conceptuelle et la collecte. En DDI 4.0, le document racine contient
une liste `topLevelReferences` et une liste `items` ; `StudyUnit` pointe vers
`Universe`, `DataCollection` et `OtherMaterialScheme` avec des objets
`Reference`, et chaque `OtherMaterial` est un item séparé référencé par le
schéma.

### Comportement propre à Lifecycle

- Les identifiants dérivent de l'identifiant de l'étude : `fr.ined.<study-id>`
  pour l'instance, `<study-id>.studyunit`, `<study-id>.event1`, etc. L'URN est
  `urn:ddi:<agency>:<id>:<version>`.
- Sans déclaration de version, la version vaut `versions.version` du fichier de
  correspondance (`1`).
- Les enregistrements `timePrd` et `collDate` qui séparent une borne en deux
  entrées (`@event: "start"` puis `@event: "end"`) sont réunis en une seule
  plage de dates.
- Les champs sans équivalent direct (par exemple `frequenc`, `respRate`,
  `resInstru`, les détails de fichiers ou l'indicateur d'accès Progedo) sont
  écrits comme descriptions ou entrées `OtherMaterial`, afin qu'aucune
  information ne soit perdue silencieusement.

## Ordre du schéma et validité

DDI Codebook utilise `xs:sequence` de XML Schema à plusieurs endroits. L'ordre
des éléments est donc significatif. Un champ peut compiler, apparaître dans le
XML et rendre malgré tout le document invalide parce qu'il a été inséré à la
mauvaise position.

Validez toujours après avoir modifié un mappage. Références utiles :

- Page produit DDI Codebook 2.6 :
  <https://ddialliance.org/ddi-codebook_v2.6>
- Documentation des éléments DDI Codebook 2.6 :
  <https://docs.ddialliance.org/DDI-Codebook/2.6/xmlschema/index.html>
- XSD DDI Codebook 2.6 :
  <https://ddialliance.org/Specification/DDI-Codebook/2.6/XMLSchema/codebook.xsd>
- Spécification DDI Codebook 2.5 :
  <https://ddialliance.org/Specification/DDI-Codebook/2.5/>
- Documentation des éléments DDI Codebook 2.5 :
  <https://docs.ddialliance.org/DDI-Codebook/2.5/xmlschema/index.html>
- XSD DDI Codebook 2.5 :
  <https://ddialliance.org/Specification/DDI-Codebook/2.5/XMLSchema/codebook.xsd>
- Spécification DDI Codebook 2.1 :
  <https://ddialliance.org/ddi-codebook_v2.1>
- XSD DDI Codebook 2.1 :
  <https://ddialliance.org/Specification/DDI-Codebook/2.1/XMLSchema/Version2-1.xsd>
- Spécification DDI Lifecycle 3.3 :
  <https://ddialliance.org/Specification/DDI-Lifecycle/3.3/>
- XSD d'entrée DDI Lifecycle 3.3 :
  <https://ddialliance.org/Specification/DDI-Lifecycle/3.3/XMLSchema/instance.xsd>
- Spécification DDI Lifecycle 4.0 :
  <https://ddialliance.org/Specification/DDI-Lifecycle/4.0/>
- Schéma JSON DDI Lifecycle 4.0 :
  <https://ddialliance.org/Specification/DDI-Lifecycle/4.0/JSONSchema/lifecycle40.schema.json>

L'interface d'administration expose également ces liens ainsi qu'une liste de
pastilles de documentation par élément pour les versions Codebook.

## Validation

1. Vérifier les types de l'application :

   ```bash
   npx tsc --noEmit
   ```

2. Démarrer l'application et exporter depuis `/admin` chaque version prise en
   charge.

3. Valider le XML par rapport au XSD officiel avec n'importe quel validateur
   XML Schema (`xmllint`, oXygen, Visual Studio, .NET `XmlSchemaSet`, etc.).
   Les schémas 2.6, 2.5, 2.1 et Lifecycle 3.3 doivent tous indiquer `VALID`.

4. Valider le JSON DDI Lifecycle 4.0 par rapport au schéma JSON officiel, par
   exemple avec `ajv-cli` :

   ```bash
   npx ajv-cli@5 validate --spec=draft2020 --strict=false \
     -s lifecycle40.schema.json -d export.json
   ```

   Le schéma utilise un vocabulaire d'extension COGS ; `--strict=false` ne
   désactive que l'avertissement sur les mots-clés inconnus.

5. Réimporter un export Codebook et vérifier que le champ apparaît dans
   `responses.json`.

6. Vérifier qu'un fichier mal formé renvoie toujours HTTP 400 et que les
   requêtes non authentifiées renvoient HTTP 403.

Ces contrôles sont automatisés. Le workflow `DDI validation`
(`.github/workflows/ddi-validation.yml`) génère les cinq exports de chaque
jeu de données de `tests/ddi/fixtures/`, puis les valide par rapport aux
schémas officiels conservés dans `tests/ddi/schemas/` — `xmllint` pour
Codebook 2.6, 2.5, 2.1 et Lifecycle 3.3, `ajv-cli` pour le JSON Lifecycle
4.0. `tests/ddi/README.md` donne les commandes locales.

### CESSDA Metadata Validator

La validité de schéma est nécessaire mais insuffisante pour le CESSDA. Le
profil Data Catalogue exige ou recommande aussi certains nœuds : un `IDNo`
avec un `agency`, un `abstract`, `xml:lang` sur chaque élément textuel,
`@date` et `@event` sur les éléments de date, un `distrbtr`, un
`holdings@URI`, etc. Le [CESSDA Metadata Validator](https://cmv.cessda.eu)
(CMV) confronte un document à un tel profil et renvoie une violation par
contrainte non satisfaite.

L’application expose ce contrôle pour les deux versions Codebook pour
lesquelles le CESSDA publie un profil : DDI 2.6 et 2.5. Il n’existe ni profil
CMV pour DDI 2.1, ni pour les versions Lifecycle, qui restent couvertes par
leurs schémas.

- `lib/ddiCmv.ts` envoie le XML dans le corps de la requête à
  `https://cmv.cessda.eu/api/V0/Validation`, avec le profil Data Catalogue et
  le gate `STANDARD`. Le document n’a donc pas besoin d’être exposé à
  une URL publique, et le jeton d’administration n’est pas transmis au CMV.
- L’interface d’administration affiche un bouton **Valider DDI (CESSDA)**
  pour 2.6 et 2.5. Le résultat est affiché pour l’instance : conforme, ou
  non conforme avec le nombre de violations et les 25 premiers messages.
- `scripts/cmv-validate.ts` exécute le même contrôle sur les jeux de
  données de test :

  ```bash
  npx --yes tsx@4.23.15 scripts/cmv-validate.ts
  npx --yes tsx@4.23.15 scripts/cmv-validate.ts --strict   # code 1 si violations
  ```

  Le script imprime un tableau Markdown (aussi ajouté à
  `$GITHUB_STEP_SUMMARY` en CI) et sort avec le code 0 sauf si l’API est
  injoignable. Le workflow `DDI CMV validation`
  (`.github/workflows/cmv-validation.yml`) l’exécute sur les poussées qui
  touchent les générateurs, chaque semaine, et à la demande avec une entrée
  `strict` facultative.

Le générateur émet désormais les attributs techniques demandés par le profil :
chaque nœud textuel porte `xml:lang`, les dates portent `@date`, les dates de
collecte portent `@event` et sont séparées en nœuds `start`/`end`, `nation`
porte le code ISO dans `@abbr`, les mots-clés et thèmes portent le nom et
l’URI de leur vocabulaire, et les champs de méthode portent des libellés
bilingues `concept` résolus depuis les vocabulaires CESSDA. Les violations
restantes relèvent de la complétude des métadonnées et ne peuvent être
corrigées qu’avec de vraies réponses : un `ExtLink` d’auteur, une mention de
série ou des restrictions d’accès. Le gate reste donc indicatif : les
violations sont publiées dans le résumé du job plutôt que de faire échouer la
construction. Lancer le workflow avec `strict: true` (ou `--strict` en local)
rend le contrôle bloquant une fois ces contraintes satisfaites.

`CMV_API_URL` et `CMV_TIMEOUT_MS` permettent de changer l’URL et le délai
d’attente.

## Référence de l'API

### Export

```http
GET /api/survey/<instanceId>/export/ddi?version=2.6|2.5|2.1|3.3|4.0
Authorization: Bearer <adminToken>
```

- `200` avec `application/xml` (Codebook 2.x et Lifecycle 3.3) ou
  `application/json` (Lifecycle 4.0) et un nom de fichier de téléchargement.
- `403` lorsque le jeton d'administration est absent ou invalide.
- `404` lorsque l'instance n'existe pas ou n'a pas de réponses.
- `500` en cas d'échec de la génération.

### Import

```http
POST /api/survey/<instanceId>/import/ddi
Authorization: Bearer <adminToken>
Content-Type: application/xml

<codeBook ...>...</codeBook>
```

- `200` avec `{ message, version, fields, warnings }`.
- `400` pour les fichiers vides, mal formés, contenant une DTD ou non
  convertibles.
- `403` lorsque le jeton d'administration est absent ou invalide.
- `404` lorsque l'instance n'existe pas.
- `500` en cas d'erreur serveur inattendue.

Le paramètre de route est l'**identifiant de l'instance** (`id`), et non le
jeton de l'enquête. Les réponses sont chargées et enregistrées avec le `token`
de l'instance.

### Validation (CESSDA CMV)

```http
GET /api/survey/<instanceId>/validate/ddi?version=2.6|2.5
Authorization: Bearer <adminToken>
```

- `200` avec
  `{ valid, version, gate, profile, checkedAt, violationCount, violations }`.
  Chaque violation contient `message` et, lorsque le CMV les fournit, `line` et
  `column`.
- `400` pour toute version autre que 2.6 ou 2.5.
- `403` lorsque le jeton d'administration est absent ou invalide.
- `404` lorsque l'instance n'existe pas ou n'a pas de réponses.
- `429`, `502` ou `504` lorsque le CMV limite le débit, refuse la requête ou
  ne répond pas.

Le document est généré en mémoire pour la requête ; rien n'est écrit sur
disque.

## Limites de l'aller-retour

L'import n'est pas l'inverse parfait de l'export. Limites connues :

- **Codes des vocabulaires contrôlés** (`timeMeth`, `sampProcVC`,
  `collModeCV`, `resInstruCV`, `analyUnit`, `topcClas@Cessda`) : ils sont
  exportés sous forme de libellés lisibles, dans les deux langues lorsque le
  schéma le permet. L'import conserve le libellé dans la langue du document ; il
  ne peut pas retrouver l'identifiant numérique ni la notation d'origine. Un
  export ultérieur résout à nouveau le libellé par l'index des titres. `nation`
  est dédupliqué par `@abbr` et `topcClas` par `@ID` ou notation, afin que les
  éléments français et anglais ne deviennent pas des réponses en double.
- **Clés historiques** : d'anciennes réponses peuvent utiliser `question10`,
  `analyUnit` ou `Évaluation de la qualité des données`. L'import écrit les clés
  actuelles du modèle (`relMat@url`, `analyUnit`, `dataAppr`).
- **Descriptions de fichiers DDI 2.1** : elles ne conservent que le premier nom
  de fichier, type de fichier et version de fichier.
- **Champs propres à l'application** tels que `logoFile` : ils ne figurent pas
  dans le DDI. L'import conserve le `logoFile` existant, car il s'agit d'une
  ressource téléversée et non d'une métadonnée d'étude.
- **Espaces blancs** : l'import supprime les espaces et sauts de ligne
  finaux et normalise certains espaces blancs. C'est normal.
- **Remplacement** : l'import remplace les métadonnées de l'instance ; il ne
  fusionne pas avec les valeurs existantes (sauf `logoFile`).

## Fichiers associés

- Générateur Codebook : `lib/ddi.ts`
- Registre Codebook : `lib/ddiMapping.ts`
- Utilitaires XML : `lib/ddiXml.ts`
- Table de conversion Lifecycle : `data/ddi-lifecycle-mapping.json`
- Chargeur Lifecycle : `lib/ddiLifecycleMapping.ts`
- Modèle partagé Lifecycle : `lib/ddiLifecycle.ts`
- Générateur Lifecycle 3.3 : `lib/ddiLifecycle33.ts`
- Générateur Lifecycle 4.0 : `lib/ddiLifecycle40.ts`
- Importeur : `lib/ddiImport.ts`
- Client du validateur CESSDA : `lib/ddiCmv.ts`
- Script de validation CMV : `scripts/cmv-validate.ts`
- Choix de conversion : [`DDI-mapping.fr.md`](DDI-mapping.fr.md)
- Questionnaires : `data/questionnaires/*.json` (historique : `data/survey-template.json`)
- Réponses stockées : `data/responses/<token>/responses.json`
- Interface d'administration : `app/admin/page.tsx`