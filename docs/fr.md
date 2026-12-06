# Fronius Solar.web

Suivez vos installations **Fronius** dans Gladys **via le cloud Solar.web** :
production solaire, consommation de la maison, soutirage et injection sur le
réseau, batterie, énergie du jour, du mois et de l'année, autoconsommation et
messages d'erreur — lus avec l'API officielle **Solar.web Query API**.

> **Développée sans le matériel : vos retours sont les bienvenus.** Cette
> intégration a été écrite d'après la documentation de la Solar.web Query API
> et testée contre un faux serveur qui la suit fidèlement, mais pas encore avec
> un vrai accès Query API. Si quelque chose vous semble faux, ouvrez une issue
> sur GitHub avec les journaux (`LOG_LEVEL=debug`).
>
> Sans lien avec Fronius International GmbH. Fronius et Solar.web sont des
> marques de leurs propriétaires.

**Local ou cloud ?** Si votre onduleur est sur le même réseau que Gladys,
préférez l'intégration **Fronius** (Solar API locale) : gratuite, toutes les
15 secondes, sans compte. Celle-ci sert aux installations que Gladys ne peut
pas joindre en local (résidence secondaire, toit d'un proche, parc d'un
installateur) ou sans accès local.

## Présentation

Pour chaque installation suivie, l'intégration crée **un appareil** avec les
fonctionnalités que l'installation mesure vraiment :

- production solaire (toujours) ;
- avec un **Fronius Smart Meter** : consommation de la maison, soutirage du
  réseau, injection dans le réseau, autoconsommation du jour ;
- avec une **batterie** : niveau de charge, puissance de charge, puissance de
  décharge ;
- production du jour, du mois et de l'année ;
- le dernier message d'erreur enregistré par Solar.web.

Elle ajoute aussi un **widget** de tableau de bord, trois **déclencheurs de
scène** (installation hors ligne, nouveau message d'erreur, injection
au-dessus d'un seuil) et une action **Tester la connexion**.

## Prérequis

- Gladys **5.1.0** ou plus récent, avec un accès à Internet.
- Un **accès Solar.web Query API**. C'est un **service payant de Fronius
  réservé aux partenaires professionnels** (installateurs, gestionnaires de
  parc, entreprises), facturé au point de données : voir
  [fronius.com/en/solarweb-query-api](https://www.fronius.com/en/solarweb-query-api).
  Un simple compte Solar.web de particulier ne le donne pas.
- Une **clé d'API** créée dans vos réglages utilisateur Solar.web : un
  **AccessKeyId** (36 caractères, commençant par `FKIA`) et un
  **AccessKeyValue** (un secret affiché une seule fois).
- L'accès aux installations avec ce compte. Les droits d'invité suffisent pour
  les mesures ; les **messages d'erreur demandent les droits de superviseur**.

## Configuration

Ouvrez **Intégrations > Fronius Solar.web > Configuration** :

| Champ                 | Que saisir                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| AccessKeyId           | L'identifiant de la clé, `FKIA…`.                                                                                                            |
| AccessKeyValue        | La valeur secrète de la clé. Gladys la conserve, elle n'apparaît jamais dans les journaux.                                                   |
| Installations suivies | Identifiants d'installation séparés par des virgules. Vide : toutes les installations de la clé. L'action **Tester la connexion** les liste. |
| Intervalle            | Fréquence de lecture des flux de puissance : 5 (par défaut), 10, 15, 30 ou 60 minutes.                                                       |
| Seuil d'injection (W) | Injection qui déclenche **Injection au-dessus du seuil** (1500 W par défaut, 0 le désactive).                                                |
| Langue                | Langue des noms des nouveaux appareils et fonctionnalités, et des messages d'erreur de Solar.web (français par défaut).                      |

Enregistrez : l'état de la connexion indique si Solar.web accepte la clé.
Ouvrez ensuite l'onglet **Découverte** et ajoutez les installations voulues.
**Seules les installations ajoutées sont lues.**

## Appareils

L'appareil prend le nom de l'installation dans Solar.web et peut être renommé
dans Gladys. Les noms des fonctionnalités sont donnés une fois, à la création
de l'appareil, dans la langue de la configuration.

| Fonctionnalité            | Type dans Gladys                 | Source                             |
| ------------------------- | -------------------------------- | ---------------------------------- |
| Production solaire        | Puissance de production (W)      | `PowerPV`, ou `PowerOutput`        |
| Consommation de la maison | Puissance vers la maison (W)     | `PowerLoad` (Smart Meter)          |
| Soutirage / Injection     | Puissance réseau (W), une chaque | `PowerFeedIn` (Smart Meter)        |
| Niveau de charge          | Niveau de batterie (%)           | `BattSOC`                          |
| Charge / décharge         | Puissance de charge / décharge   | `PowerBattCharge`                  |
| Production du jour        | Production journalière (kWh)     | données agrégées du jour           |
| Production du mois        | Énergie (kWh)                    | données agrégées du mois           |
| Production de l'année     | Énergie (kWh)                    | données agrégées de l'année        |
| Autoconsommation du jour  | Énergie (kWh)                    | `EnergySelfConsumption` (compteur) |
| Dernier message d'erreur  | Texte                            | messages de l'installation         |

Chaque puissance est publiée positive, une fonctionnalité par sens : une scène
lit « injection au-dessus de 1500 W » sans convention de signe. Une valeur que
Solar.web laisse vide (cela arrive quand il attend les appareils) n'est pas
publiée. Le jour, le mois et l'année suivent le fuseau horaire de
l'installation.

## Widget

Le widget **Solar.web** montre une installation : solaire, maison, soutirage
et injection, batterie, production du jour, un graphique de la journée
(solaire et maison) et une liste d'état : en ligne ou hors ligne, taux
d'autoconsommation et d'autonomie, mode de la batterie, mois et année, dernière
erreur, heure de la mesure. Réglages : l'installation (la première si vide),
un interrupteur pour masquer le graphique et un autre pour la liste d'état. Le
widget n'envoie jamais de requête à Solar.web.

## Déclencheurs de scène

- **Installation Solar.web hors ligne** : Solar.web ne voit plus l'installation
  (Datamanager sans Internet, coupure de courant). Variable : le nom de
  l'installation.
- **Nouveau message d'erreur Solar.web** : Solar.web a enregistré une nouvelle
  erreur. Variables : installation, code d'erreur, message. Lu une fois par
  heure ; les messages déjà présents au démarrage ne déclenchent rien.
- **Injection au-dessus du seuil** : l'injection dans le réseau a dépassé le
  seuil de la configuration. Ne se redéclenche qu'après être repassée en
  dessous (marge de 10 %, 100 W au moins). Variables : installation, injection
  en W.

Chaque déclencheur peut être limité à une installation. Aucun ne se déclenche
à la première lecture après un démarrage.

## Action

**Tester la connexion** vérifie la clé et liste les installations suivies,
avec les identifiants introuvables pour cette clé. Elle publie aussi à nouveau
les appareils. Un échec (clé refusée, aucune installation, limite de débit,
Solar.web injoignable) s'affiche en rouge.

## Exemples de scènes

- **Surplus** : _Injection au-dessus du seuil_ → allumer la prise du
  chauffe-eau.
- **Supervision** : _Nouveau message d'erreur Solar.web_ → m'envoyer
  « {{triggerEvent.data.system}} : {{triggerEvent.data.message}} ».
- **Résidence secondaire** : _Installation Solar.web hors ligne_ → me
  prévenir : la box ou le courant est coupé là-bas.

## Points de données et quotas

Fronius facture la Query API **au point de données** chaque mois.
L'intégration en consomme peu :

- flux de puissance : **un point par installation et par rafraîchissement**
  (8 640 par mois à 5 minutes, 720 à 60 minutes) ;
- énergies du jour, du mois et de l'année : **7 points par installation et par
  heure**, environ 5 000 par mois ;
- messages d'erreur : une fois par heure, seulement ceux depuis la lecture
  précédente (un point par message renvoyé) ;
- liste des installations et des appareils : au démarrage, puis une fois par
  jour.

Solar.web limite aussi le débit (en général 1 000 requêtes par minute). Sur un
**HTTP 429**, l'intégration suspend toutes les requêtes pendant le délai donné
par Solar.web (15 minutes sans indication) et le dit dans l'état de la
connexion.

## Dépannage

- **« Solar.web a refusé la clé d'accès (HTTP 401) »** : recopiez AccessKeyId
  et AccessKeyValue, sans espace ; vérifiez que la clé n'a pas été révoquée.
- **« refuse la liste des installations (HTTP 403) »** : l'accès Query API du
  compte n'est pas actif (fin d'essai, contrat).
- **Une valeur des « Installations suivies » est ignorée** : ce n'est pas un
  identifiant d'installation (un GUID comme `20bb600e-019b-4e03-9df3-a0a900cda689`) ;
  les journaux la citent.
- **Aucun appareil dans Découverte** : la clé ne voit aucune installation, ou
  les identifiants saisis dans « Installations suivies » ne sont pas ceux de
  cette clé. Lancez **Tester la connexion**.
- **« Dernier message d'erreur » reste vide** : le compte n'a que les droits
  d'invité ; les messages demandent les droits de superviseur.
- **Valeurs de quelques minutes** : normal, Solar.web reçoit les données du
  Datamanager avec un délai, et les énergies sont agrégées une fois par heure.

## Limites

- Cloud seulement : pas de données sans Internet, côté Solar.web ou chez vous.
- Aucune commande : la Query API est en lecture seule.
- Un appareil par installation : pas de détail par onduleur, compteur ou
  batterie (l'intégration Fronius locale l'a).
- Les énergies du jour, du mois et de l'année se rafraîchissent une fois par
  heure.
- Les flux du Wattpilot, de l'Ohmpilot et de la pompe à chaleur ne sont pas
  publiés.

## Données et réseau

- L'intégration ne parle qu'à `https://swqapi.solarweb.com`, avec la clé dans
  les en-têtes `AccessKeyId` et `AccessKeyValue`.
- Dans `/data`, elle garde la liste des installations suivies (identifiant,
  nom, fuseau horaire, Smart Meter, batterie) et une courte empreinte de
  l'AccessKeyId, jamais la clé.
- Rien n'est envoyé ailleurs.
