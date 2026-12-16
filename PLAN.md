# Plan : application pour apprendre des morceaux à la guitare

Objectif : s'entraîner à jouer un morceau à la guitare sur un backing track (le morceau original sans la guitare), avec les paroles affichées.

## 1. Fonctionnalités

| Priorité | Fonctionnalité | Ce que ça apporte |
|---|---|---|
| **MVP** | Import d'un morceau (MP3, FLAC, WAV), et suppression | Travailler sur ses propres fichiers |
| **MVP** | Séparation des pistes pour retirer la guitare | Le backing track est créé à partir du morceau original |
| **MVP** | Lecteur d'entraînement : ralenti sans changer la hauteur, transposition | Travailler un passage difficile à son rythme |
| ✅ | Paroles cherchées automatiquement sur LRCLIB, calées sur le chant de la piste vocale (décalage global puis attaque de chaque ligne), affichées en karaoké (ligne qui se remplit, clic pour y aller, décalage réglable) | Chanter et jouer en même temps |
| **MVP** | Comptes utilisateurs sur invitation, chacun avec sa bibliothèque | Réserver l'accès au petit cercle |
| ✅ | Grille des temps détectée automatiquement (beat_this : chaque temps et les temps forts, donc tempo variable suivi, ex. Dammit 207–231 BPM), y compris pour les morceaux importés avant, et réglable (décalage, temps fort ici par passage, ×2, ÷2, tempo fixe saisi ou tapé, signature 4/4 par défaut ou 2/4 à 7/4, prise en compte pour regrouper les temps forts détectés en mesures), décompte d'une ou deux mesures avant la lecture, piste métronome dans le mixer (calée sur la grille des temps, suit le ralenti, s'arrête au choix à l'arrivée de la batterie repérée sur la piste séparée ou continue avec elle) | Partir et rester en rythme |
| V2 | Détection des accords | Voir les accords au bon moment |
| ✅ | Sections pré-identifiées (librosa : entrées du chant sur la piste séparée, passages qui se répètent ; noms proposés, redétectées après la séparation si non retouchées), nommées (intro, couplet 1, refrain, bridge…), modifiables, calées sur les temps forts et qui suivent la grille quand on la règle, repérées sur la forme d'onde, lecture à partir d'une section (avec le décompte s'il est activé) | Travailler un passage précis |
| ✅ | Réglage du mixer mémorisé par morceau (pistes activées, solo, volume), repris à l'ouverture | Retrouver son backing track tel qu'on l'a laissé |
| ✅ | Setlists : morceaux dans l'ordre voulu (ajout, déplacement, retrait), lecture de tout à la suite, chaque morceau depuis le début avec le décompte et son mix mémorisé ; bandeau avec morceau suivant (touche N) | Répéter un concert d'une traite |
| V2 | Bibliothèque de morceaux, notes | Organiser son travail |
| V3 | Suivi de progression (tempo atteint par section, temps de pratique) | Rester motivé |
| V3 | Accordeur, enregistrement de sa prise par-dessus le backing track | S'écouter jouer |

## 2. Briques techniques clés

**Séparation de pistes** : **Demucs** (`htdemucs_6s`). Ce modèle sort 6 pistes : voix, batterie, basse, guitare, piano, autres. On coupe la guitare et on garde le reste. Comme le mixage se fait par piste, on peut aussi baisser la voix ou isoler la guitare pour l'écouter seule. Ça tourne en local, sur CPU (environ 1 à 3 minutes par morceau) ou beaucoup plus vite avec un GPU NVIDIA.

**Paroles** :
- **LRCLIB** (lrclib.net) : API gratuite et sans clé. Elle renvoie souvent des paroles **synchronisées** au format LRC, avec un horodatage par ligne. C'est le premier choix.
- Si le morceau n'y est pas, **Whisper** (faster-whisper) peut transcrire la piste voix isolée par Demucs. Le résultat est horodaté, mais il faut parfois le corriger à la main.
- Les paroles sont protégées par le droit d'auteur : sans problème pour un usage personnel, à prendre en compte si l'appli devient publique.

**Lecture audio** :
- Côté web : Web Audio API, avec **wavesurfer.js** pour afficher la forme d'onde.
- Pour ralentir sans changer la hauteur : **SoundTouch** (soundtouchjs) ou **Rubber Band** (meilleure qualité). On peut aussi pré-calculer les versions à 70 %, 80 % et 90 % côté serveur.

**Analyse (V2)** :
- Tempo et temps forts : **beat_this** (retenu : liste des temps et des temps forts, tempo variable), librosa pour le chargement et le silence de début.
- Accords : **Chordino** (plugin NNLS) ou un modèle de reconnaissance d'accords. Précision correcte sur le pop/rock, moyenne sur le jazz.

## 3. Architecture recommandée

```
┌──────────────────────────────┐        ┌──────────────────────────────┐
│ Frontend (React + TS, Vite)   │  HTTP  │ Backend Python (FastAPI)     │
│ - lecteur + mixer de pistes  │◄──────►│ - Demucs (séparation)        │
│ - vitesse, transposition     │        │ - LRCLIB / Whisper (paroles) │
│ - paroles défilantes         │        │ - tempo / accords            │
└──────────────────────────────┘        │ - PostgreSQL + fichiers      │
                                        └──────────────────────────────┘
```

- **Décision : backend en Python (FastAPI).** Demucs, faster-whisper, beat_this, librosa, Chordino et pyrubberband sont tous en Python. Avec Node, il aurait fallu lancer ces outils en sous-processus Python, donc gérer deux langages côté backend. Le frontend reste en JS/TS.
- **Version web hébergée sur un serveur** (VPS), ouverte à un petit cercle : voir section 7. Le développement se fait sur le PC perso, sur CPU uniquement, comme sur le serveur.
- **API et worker dans deux processus séparés**, reliés par une file de tâches (Redis + RQ ou arq). L'API reçoit l'import, le worker lance Demucs, Whisper et l'analyse, et l'interface affiche une barre de progression. Cette séparation permet plus tard de déplacer le worker sur un GPU à la demande sans rien réécrire.
- **Base de données : PostgreSQL**, avec **SQLAlchemy** (ORM) et **Alembic** (migrations du schéma).
- **Règle : le worker ne touche jamais la base.** Il récupère ses tâches dans Redis et renvoie ses résultats à l'API, et seule l'API écrit en base. Le worker peut ainsi partir sur un GPU distant sans accès à Postgres.
- Les pistes séparées sont stockées en **Opus ou MP3** (environ 15 Mo par morceau, contre environ 250 Mo en WAV).
- Plus tard, on pourra emballer le tout en application de bureau avec **Tauri** (Rust déjà installé) ou Electron.

## 4. Étapes de développement

1. **Semaine 1, lecteur de base** : import d'un fichier, forme d'onde, lecture et pause, vitesse de 50 à 100 %.
2. ✅ **Semaine 2, séparation** (fait : mixer 6 pistes avec activation, solo, volume, toutes les pistes actives au départ, raccourcis 1 à 6, et transposition ; moteur Signalsmith Stretch à 12 canaux pour garder les pistes synchronisées) : endpoint `/songs/{id}/separate` qui met une tâche Demucs dans la file, worker séparé, puis un mixer avec un volume et un bouton muet par piste.
3. **Semaine 3, paroles** : recherche sur LRCLIB par artiste et titre (lus dans les tags ID3), affichage qui défile, et décalage ajustable à ±0,5 s si ce n'est pas synchro.
4. **Semaine 4, finitions du MVP** : bibliothèque, sections nommées, raccourcis clavier (espace, `+` et `-` pour la vitesse, `1` à `6` pour les pistes). Les raccourcis comptent beaucoup quand on a la guitare dans les mains.
5. **Semaine 5, comptes et mise en ligne** : comptes utilisateurs (voir section 7), puis déploiement sur le VPS.
6. **Ensuite** : accords et tempo, métronome, suivi de progression, accordeur.

## 5. Points d'attention

- **Source des morceaux** : partir de ses propres fichiers. Télécharger depuis YouTube ou Spotify pose des problèmes de conditions d'utilisation et de droits.
- **Latence** : si on ajoute plus tard l'enregistrement de la guitare, la latence audio dans le navigateur peut gêner. Une appli de bureau avec ASIO sera alors préférable.
- **Qualité de séparation** : très bonne sur le rock et la pop. Il peut rester des traces de guitare quand elle se mélange au piano ou aux claviers.

## 6. Configuration audio pour jouer (Scarlett Solo Gen 3 + NAM + navigateur)

### Pourquoi le navigateur suffit

Aucun navigateur ne gère ASIO : sous Windows, Chrome et Edge passent par WASAPI en mode partagé. Ce n'est pas gênant ici, parce que **l'appli ne traite pas le son de la guitare**. Elle lit seulement le backing track, et un retard de lecture fixe de 20 à 50 ms ne s'entend pas. Le son de la guitare est géré à côté, en ASIO, par **Neural Amp Modeler (NAM)** avec des captures **Tone3000**.

| Besoin | Web | Bureau (Tauri + cpal/ASIO) |
|---|---|---|
| Jouer sur le backing track + paroles | ✅ | ✅ |
| Enregistrer sa prise (avec compensation de latence) | ✅ | ✅ |
| Traiter la guitare en direct dans l'appli (ampli, effets) | ❌ | ✅ |

Le passage au natif n'est utile que si on veut un jour traiter la guitare dans l'appli elle-même.

```
Guitare ──► Scarlett Solo ──ASIO──► NAM (appli autonome) ──ASIO──┐
                                                                  ├──► Casque / enceintes
Navigateur (backing track + paroles) ──WASAPI───────────────────┘
```

La Scarlett Solo Gen 3 accepte ASIO et WASAPI en même temps avec le pilote Focusrite : pas besoin de VoiceMeeter.

### Réglages

**Matériel**
- Guitare dans l'**entrée jack de droite** (entrée 2), bouton **INST** enfoncé.
- **Gain** : l'anneau reste vert quand on joue fort, orange de temps en temps, jamais rouge.
- **Direct Monitor sur OFF**, sinon on entend la guitare sèche en plus du son de NAM.

**Pilote**
- **Focusrite USB Driver** officiel. Ni ASIO4ALL ni pilote générique.
- Réglages du pilote via l'icône **Focusrite Notifier** de la barre des tâches : buffer de **64 échantillons**, 128 en cas de craquements.

**Fréquence d'échantillonnage : 48 kHz partout**
1. Windows → Paramètres → Son → **Focusrite USB** (en sortie et en entrée) → Propriétés avancées → **48000 Hz**.
2. NAM : pilote **Focusrite USB ASIO**, **48 kHz**, entrée **2**.
3. Lancer NAM **avant** de mettre le backing track dans le navigateur.

**NAM**
- Charger la capture Tone3000 (`.nam`), plus une IR de baffle si la capture ne l'inclut pas.
- Latence attendue : environ **5 à 8 ms** à 48 kHz avec un buffer de 64.

### Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| Le navigateur devient muet quand NAM démarre | Fréquences différentes entre Windows et NAM | Mettre 48 kHz partout, puis relancer le navigateur |
| Craquements | Buffer trop petit ou processeur chargé | Buffer à 128 ou 256 et mode d'alimentation « Performances élevées » |
| Son doublé ou écho | Direct Monitor activé | Le passer sur OFF |
| Guitare dans une seule oreille | NAM sort sur une seule sortie | Activer la sortie stéréo (1+2) dans les réglages audio de NAM |

### Idée pour l'appli

Le bouton « solo guitare » du mixer de pistes permet d'écouter la guitare originale pour comparer son propre son avec celui du disque.

## 7. Déploiement : petit cercle d'abord

**Décision : version web pour un petit cercle, hébergée sur un serveur.** Le PC perso sert uniquement au développement, sur CPU (pas de GPU ni de CUDA).

Le serveur ne travaille qu'une fois par morceau (séparation, paroles, analyse) et garde le résultat. Tout le reste (lecture, ralenti, paroles) se passe dans le navigateur. Un serveur sans GPU convient donc pour un petit cercle.

| Machine | Demucs, morceau de ~4 min |
|---|---|
| Avec un GPU NVIDIA (pour comparaison) | ~10 à 30 s |
| VPS 8 vCPU / 16 Go | ~1 à 3 min |
| Petit VPS 2 vCPU | 5 à 10 min et plus |

**Mémoire** (mesurée, 2 threads) : la séparation (`worker/separation.py`) monte à **environ 2,3 Go**, quelle que soit la durée du morceau. La commande `demucs` montait à 3,2 Go pour 2 min 50 et à 3,5 Go pour 4 min 30, parce qu'elle gardait les pistes du morceau entier en RAM. Les 2 Go restants sont incompressibles : c'est un passage du modèle sur un segment de 7,8 s. `--segment` n'y change rien (HTDemucs remet tout segment à 7,8 s), et le bfloat16 est 50 fois plus lent sur CPU. Il faut donc **un serveur de 4 Go au minimum**, avec du swap en sécurité.

**Hébergeur : Hetzner CPX22 (pris le 15 décembre 2026)**

**Décision : Hetzner Cloud CPX22** : 2 vCPU AMD partagés, **4 Go de RAM**, 80 Go de SSD, 20 To de trafic. Prix : 16,99 € HT par mois à Helsinki, 19,99 € HT en Allemagne (+20 % de TVA), facturé à l'heure. Les gammes CX et CAX, beaucoup moins chères (CX33 avec 8 Go à 8,99 € HT), étaient épuisées partout à cette date. Le CPX32 (8 Go) coûtait 30 à 36 € HT. Si les CX reviennent en stock, passer à un **CX33** (4 vCPU, 8 Go) : deux fois plus de RAM pour la moitié du prix.

Les comparaisons ci-dessous ont servi à choisir.

Le serveur accueillera aussi d'autres projets : blind test, setlist, un outil d'analytics et un VPN personnel (WireGuard, avec wg-easy). Il y a donc deux contraintes :
- **L'IP doit être localisée hors de France**, sinon le VPN ne sert à rien. La localisation d'une IP dépend du pays où sa plage d'adresses est déclarée, pas de l'endroit où se trouve le serveur : un serveur OVH en Allemagne avait une IP vue comme française. Il faut donc **éviter les hébergeurs français** (OVH et ses marques Kimsufi et So you Start, Scaleway, Ionos FR, o2switch).
- **Une IP de datacenter reste détectée comme telle**, quel que soit l'hébergeur : le VPN ne débloque pas les catalogues Netflix ou Disney+ d'autres pays. Il sert à contourner les géoblocages simples et à protéger la connexion sur un Wi-Fi public.

**Toujours vérifier l'IP avant d'installer quoi que ce soit :** créer le serveur, regarder son pays sur ipinfo.io, sur la démo GeoIP de MaxMind et avec `whois` (ligne `country:`), puis le supprimer si le pays ne convient pas. Avec la facturation à l'heure ou à la seconde, ce test coûte quelques centimes.

| Hébergeur | Pour | Contre |
|---|---|---|
| **Hetzner** (Allemagne, Finlande) | Facturation à l'heure avec plafond mensuel, 20 To de trafic. Le moins cher quand les CX sont en stock (CX23 4 Go : 5,99 € HT, CX33 8 Go : 8,99 € HT) | **Pénurie de serveurs depuis juin 2026** (manque de RAM et de SSD) : CX et CAX épuisés partout le 15 décembre 2026. Seules les gammes CPX et CCX sont disponibles, nettement plus chères (CPX22 4 Go : 17 à 20 € HT, CPX32 8 Go : 30 à 36 € HT, CCX13 8 Go : 37 à 43 € HT). Helsinki est 15 % moins cher que l'Allemagne. Suivi : hetzner.thegoated.dev |
| **DigitalOcean** (Francfort, Amsterdam, Londres) | Disponible tout de suite, facturation à la seconde, bonne documentation | 2 à 3 fois plus cher (2 Go : 12 $, 4 Go : 24 $, hors TVA de 20 %). Certaines IP européennes sont localisées aux USA, jamais en France d'après les signalements |
| **Netcup** (Allemagne, Autriche) | Prix proches de Hetzner | Pas de facturation à l'heure, disponibilité pendant la pénurie à vérifier |
| **Vultr** | Comme DigitalOcean, souvent un peu moins cher, plus de villes | |

À éviter : Contabo (IP de mauvaise réputation, performances inégales). Un serveur dédié (enchères Hetzner, environ 35 à 50 €/mois) est surdimensionné pour ces projets, et la facturation au mois empêche le test de l'IP.

**Budget mémoire du CPX22 (4 Go)**

4 Go, c'est le minimum pour séparer sur le serveur, et la machine accueille aussi les autres projets. Pendant une séparation, l'estimation est la suivante :

| Poste | RAM estimée |
|---|---|
| Système, Docker, Caddy, wg-easy | ~0,4 Go |
| PostgreSQL (réglé petit, voir plus bas), Redis | ~0,2 Go |
| API (FastAPI) | ~0,2 Go |
| Worker : processus principal (torch, beat_this, librosa) | ~0,5 Go, **à mesurer** |
| Worker : sous-processus de séparation Demucs (mesuré) | ~2,3 Go |
| **Total pendant une séparation** | **~3,6 Go** |
| Reste pour les autres projets | quelques centaines de Mo, plus le swap |

Ça tiendrait, mais tout juste. **Décision : la séparation se fait sur GPU chez Modal** (voir plus bas). Les 2,3 Go de Demucs ne sont alors utilisés que lors d'un repli sur le CPU, si Modal échoue. En temps normal, l'appli prend environ 1,3 Go et laisse plus de 2 Go aux autres projets. Les autres projets doivent quand même rester légers, pour que le repli reste possible : pas de deuxième PostgreSQL, et réutiliser celui-ci avec une base par projet. Le swap absorbe les pointes.

**Configuration du serveur, en tenant compte des 4 Go**
- **Vérifier l'IP d'abord** (pays sur ipinfo.io, MaxMind et `whois`), avant d'installer quoi que ce soit.
- **Swap de 4 Go** dans un fichier (`fallocate -l 4G /swapfile`, `mkswap`, `swapon`, puis une ligne dans `/etc/fstab`). Le disque de 80 Go le permet. Régler `vm.swappiness=10` : le swap ne sert qu'en cas de pointe, pas en temps normal.
- **Limites de mémoire Docker** (`mem_limit` dans compose), pour qu'en cas de manque de RAM ce soit la séparation qui soit tuée, pas PostgreSQL ou le VPN : `worker` 3 Go, `api` 512 Mo, `postgres` 512 Mo, `redis` 128 Mo. Le sous-processus de séparation tourne dans le conteneur du worker. S'il dépasse, il est le seul tué, la tâche échoue proprement et le worker continue.
- **PostgreSQL réglé pour une petite machine** : `shared_buffers=128MB`, `work_mem=4MB`, `max_connections=30` (partagé avec les autres projets).
- **Redis** : `maxmemory 64mb` avec `maxmemory-policy noeviction`. La file de tâches arq ne doit jamais être vidée par Redis.
- **Worker** : 1 tâche à la fois (déjà le cas : `max_jobs = 1`). En repli sur le CPU, torch prend par défaut autant de threads que de vCPU, soit 2 ici, comme lors de la mesure à 2,3 Go. Rien à régler.
- **Pas de build sur le serveur** : construire les images (frontend Vite, image Python avec torch) sur le PC ou en CI, puis les envoyer au registre. Un build de torch ou de Vite sur 4 Go en même temps que l'appli risque de manquer de RAM. Le frontend est servi en fichiers statiques par Caddy, sans conteneur Node.
- **Mesurer en conditions réelles** avant d'ouvrir l'appli au cercle : `docker stats` pendant une séparation, puis analyse du tempo et des sections. Noter le pic du worker dans ce plan.

**Déploiement**
- Tout tourne sur la même machine : API, worker, Redis, PostgreSQL, frontend (fichiers statiques).
- Déploiement avec **Docker Compose** (services `api`, `worker`, `redis`, `postgres`), avec une sauvegarde quotidienne de la base par `pg_dump`, et **Caddy** en reverse proxy pour le HTTPS automatique.
- Worker limité à **1 tâche Demucs à la fois**, pour ne pas saturer la RAM.
- Stockage : environ 15 Mo par morceau en Opus. Les 80 Go du disque suffisent pour un petit cercle (plusieurs milliers de morceaux).

**Comptes utilisateurs (dans l'appli, FastAPI)**
- **Sur invitation uniquement**, sans inscription libre. L'admin génère un lien d'invitation à usage unique, valable quelques jours, et **l'envoie lui-même** (e-mail perso, SMS…). La personne choisit son mot de passe en ouvrant le lien. L'envoi automatique par l'appli (Brevo, Resend) est à prévoir plus tard si besoin.
- **Mots de passe** hachés avec **Argon2** (bibliothèque `pwdlib` ou `argon2-cffi`).
- **Sessions par cookie** `HttpOnly`, `Secure`, `SameSite=Lax`, stockées en base ou dans Redis. C'est plus simple et plus sûr que des JWT, puisque le frontend et l'API sont servis sur le même domaine par Caddy.
- **Mot de passe oublié** : l'admin génère un lien de réinitialisation. Pas besoin de serveur d'e-mail au début.
- **Rôles** : `admin` (invitations, gestion des comptes) et `user`.
- **Connexion à la place d'un utilisateur** (fait) : depuis **Comptes**, l'admin se connecte au compte d'un utilisateur (pas d'un autre admin) et utilise l'appli comme lui. Sa session est remplacée par une session de 2 h au nom de l'utilisateur, qui garde l'admin à l'origine (`auth_sessions.impersonator_id`). Un bandeau le rappelle, avec **Revenir à mon compte**. Pendant ce temps, les pages admin lui sont fermées.
- **Données en PostgreSQL** : tables `users`, `invitations`, `sessions`, et `songs` avec un `owner_id`. Chacun voit sa propre bibliothèque.
- **Pas de double traitement** : on calcule une empreinte (hash) de chaque fichier importé. Si deux personnes importent le même morceau, les pistes déjà séparées sont réutilisées, ce qui économise le CPU.
- Le code est écrit à la main (environ 200 lignes). fastapi-users n'est plus activement développé, donc mieux vaut ne pas en dépendre.

**Retenu (15 décembre 2026) : VPS + GPU à la demande chez Modal**, pour garder de la RAM aux autres projets sur le CPX22 et ne plus attendre 5 à 10 min par morceau
- Un petit VPS pour l'API et le site, et la séparation Demucs sur un **GPU à la demande**.
- **Temps facturé par morceau de 4 min :** 10 à 30 s de séparation sur un T4 ou un L4, plus 10 à 30 s de démarrage à froid (lancement du conteneur et chargement du modèle), soit environ 30 à 60 s. Estimation, à mesurer.
- **Prix en décembre 2026** (ils bougent souvent, à vérifier) :

| Service | Tarif | Par morceau | Remarque |
|---|---|---|---|
| **Modal** (conseillé) | T4 ≈ 0,15 à 0,16 ct$/s (≈ 0,55 $/h), plus le CPU et la RAM du conteneur | ≈ 0,5 à 1 ct$ | **30 $ de crédit offert par mois**, soit plusieurs milliers de morceaux. Le plus simple à brancher depuis Python |
| **RunPod Serverless** | GPU 16 Go à partir de ≈ 0,58 $/h, à la seconde | ≈ 0,5 à 1 ct$ | Démarrage à froid et quelques secondes d'inactivité facturés, pas de crédit gratuit |
| **Replicate** (modèle Demucs public) | ≈ 1,3 à 2 ct$ par lancement | ≈ 1,5 à 2 ct$ | Version de Demucs non maîtrisée, `htdemucs_6s` à vérifier |

- **Sur un mois :** environ 0,50 $ pour 50 morceaux, 3 $ pour 300 et 10 $ pour 1 000. Avec le crédit Modal, c'est gratuit jusqu'à environ 3 000 morceaux. Sur le CPX22, ça libère environ 2,3 Go de RAM pour les autres projets, et c'est bien plus rapide (moins d'une minute par morceau, au lieu de 5 à 10 min sur 2 vCPU partagés). Il n'y a aucun intérêt à descendre au CPX12 (2 Go) : l'économie n'est que de 7 à 8 € HT par mois.
- **Fait :** `worker/modal_separation.py` est la fonction Modal. Elle tourne sur un GPU T4, avec le modèle intégré à l'image, et réutilise `worker/separation.py` avec `cuda`. Elle renvoie l'avancement puis les 6 pistes en MP3. Le worker l'appelle, et **repasse sur le CPU** si Modal échoue (jeton absent, fonction non déployée, service tombé, crédit épuisé). Réglage : `SEPARATION=modal` (par défaut) ou `local`. Au plus un conteneur à la fois, gardé 30 s après chaque morceau.
- **Plan Modal : Starter**, gratuit, avec 30 $ de crédit par mois. Mettre une **limite de dépense** dans les réglages de facturation de Modal : au-delà du crédit, la fonction échoue et le worker repasse sur le CPU, au lieu de facturer.
- **Mesuré le 15 décembre 2026**, depuis le PC, pour un morceau de 2 min 47 : **72 s au total**. Le décompte : environ 20 s de démarrage à froid, 37 s de séparation et d'encodage des MP3, et le reste en transferts. **Coût affiché par Modal : 0,03 $**, construction de l'image comprise (une seule fois par déploiement). C'est plus que l'estimation de 0,5 à 1 ct$. Le GPU est facturé pendant le démarrage à froid, la séparation et les 30 s d'attente avant l'arrêt du conteneur, et il faut ajouter le CPU et la RAM du conteneur. Compter **environ 1,5 à 3 ct$ par morceau**, soit **1 000 à 2 000 morceaux par mois** avec les 30 $ offerts. C'est largement suffisant pour un petit cercle. Une limite de dépense est réglée chez Modal.
- **Contrepartie :** les fichiers audio sont envoyés à un service tiers, qui les traite sans les conserver.

**Si l'appli s'ouvre au public**
- Ouvrir l'inscription (avec vérification de l'e-mail) et passer à un stockage objet de type S3.
- ⚠️ **Droits d'auteur** : héberger des pistes séparées issues de morceaux du commerce, c'est héberger des œuvres dérivées, et afficher des paroles publiquement demande une licence (Musixmatch, LyricFind). Il faudra des conditions d'utilisation qui rendent l'utilisateur responsable de ses imports, la suppression des fichiers après un certain temps et une licence pour les paroles.

## 8. Décisions prises

1. ~~**Plateforme**~~ → tranché : appli web, hébergée sur un serveur pour un petit cercle (section 7). L'audio de la guitare passe par NAM à côté (section 6).
2. ~~**Langages maîtrisés**~~ → tranché : backend en Python (FastAPI), frontend en JS/TS.
3. ~~**Matériel**~~ → tranché : **CPU partout**, sans GPU ni CUDA, en développement comme sur le serveur. Même environnement des deux côtés, donc une seule image Docker. **PyTorch en version CPU** (index `https://download.pytorch.org/whl/cpu`) pour Demucs et beat_this.
4. ~~**Tablatures et accords**~~ → tranché : en **V2**, pas dans le MVP.
5. ~~**Frontend**~~ → tranché : **React + TypeScript avec Vite**, et wavesurfer.js pour la forme d'onde.
6. ~~**Authentification**~~ → tranché : **comptes avec lien d'invitation et mot de passe**, gérés dans l'appli (section 7). Pas de connexion Google ou Facebook pour l'instant. Si besoin plus tard, Google se branche facilement avec Authlib (OpenID Connect).
7. ~~**Base de données**~~ → tranché : **PostgreSQL**, avec SQLAlchemy et Alembic.
8. ~~**Hébergeur**~~ → tranché : **Hetzner Cloud CPX22** (2 vCPU, 4 Go, 80 Go), avec du swap et des limites de mémoire par service (section 7).
9. ~~**Séparation**~~ → tranché : **sur GPU à la demande chez Modal** (plan Starter, 30 $ de crédit par mois), avec repli automatique sur le CPU du serveur.

Prochaine étape : créer le squelette du projet (backend FastAPI + worker + Redis + PostgreSQL, frontend React/Vite, Docker Compose, premier lecteur avec vitesse).
