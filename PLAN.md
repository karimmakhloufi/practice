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
| Petit VPS 2 vCPU | 5 à 10 min et plus (8 Go de RAM minimum, ou `--segment`) |

**Option retenue pour commencer : un VPS sans GPU, avec 8 vCPU et 16 Go de RAM** (Hetzner ou OVH, environ 25 à 35 €/mois)
- Tout tourne sur la même machine : API, worker, Redis, PostgreSQL, frontend.
- Déploiement avec **Docker Compose** (services `api`, `worker`, `redis`, `postgres`), avec une sauvegarde quotidienne de la base par `pg_dump`, et **Caddy** en reverse proxy pour le HTTPS automatique.
- Worker limité à **1 tâche Demucs à la fois**, pour ne pas saturer la RAM.
- Stockage : environ 15 Mo par morceau en Opus. Le disque du VPS suffit pour un petit cercle.

**Comptes utilisateurs (dans l'appli, FastAPI)**
- **Sur invitation uniquement**, sans inscription libre. L'admin génère un lien d'invitation à usage unique, valable quelques jours, et **l'envoie lui-même** (e-mail perso, SMS…). La personne choisit son mot de passe en ouvrant le lien. L'envoi automatique par l'appli (Brevo, Resend) est à prévoir plus tard si besoin.
- **Mots de passe** hachés avec **Argon2** (bibliothèque `pwdlib` ou `argon2-cffi`).
- **Sessions par cookie** `HttpOnly`, `Secure`, `SameSite=Lax`, stockées en base ou dans Redis. C'est plus simple et plus sûr que des JWT, puisque le frontend et l'API sont servis sur le même domaine par Caddy.
- **Mot de passe oublié** : l'admin génère un lien de réinitialisation. Pas besoin de serveur d'e-mail au début.
- **Rôles** : `admin` (invitations, gestion des comptes) et `user`.
- **Données en PostgreSQL** : tables `users`, `invitations`, `sessions`, et `songs` avec un `owner_id`. Chacun voit sa propre bibliothèque.
- **Pas de double traitement** : on calcule une empreinte (hash) de chaque fichier importé. Si deux personnes importent le même morceau, les pistes déjà séparées sont réutilisées, ce qui économise le CPU.
- Le code est écrit à la main (environ 200 lignes). fastapi-users n'est plus activement développé, donc mieux vaut ne pas en dépendre.

**Option à envisager si l'attente devient pénible ou si l'appli grandit : VPS + GPU à la demande**
- Un petit VPS (environ 5 à 10 €/mois) pour l'API et le site, et le worker Demucs/Whisper sur un **GPU à la demande** (Modal, RunPod Serverless ou Replicate, quelques centimes par morceau).
- L'architecture le permet sans réécriture : seul le worker change de machine.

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

Prochaine étape : créer le squelette du projet (backend FastAPI + worker + Redis + PostgreSQL, frontend React/Vite, Docker Compose, premier lecteur avec vitesse).
