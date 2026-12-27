# RUN974 · Nord & Ouest

Planificateur de **course à pied et trail** 100 % statique (prêt pour **GitHub Pages**, sans backend ni clé API), dédié exclusivement au **Nord et à l'Ouest de La Réunion (974)**.

## Fonctionnalités

- **Carte verrouillée Nord & Ouest** : Saint-Denis, Sainte-Marie, Sainte-Suzanne, La Possession, Dos d'Âne, bordure Nord/Ouest Mafate, Le Port, Saint-Paul, Tan Rouge, Piton Maïdo, Trois-Bassins et Saint-Leu (masque visuel sur le Sud et l'Est).
- **4 fonds de carte** : Sombre + Estompage IGN, Plan IGN V2, Satellite IGN BD ORTHO® et OpenTopoMap (+ calque pentes > 30° IGN).
- **Heatmap Trail & Running multi-sources** :
  - **Fusion Trail 974** (par défaut) : heatmap vectorielle Canvas haute résolution construite sur le réseau réel GR / PR / ONF / sentiers nommés (nette jusqu'au zoom 18), combinée avec Strava Global Running Heatmap et traces GPS publiques OSM.
  - Modes dédiés : **Strava Run**, **Traces GPS OSM**, **Balisage GR/PR** (Waymarked Trails).
  - Calque optionnel **Zones douteuses / à éviter** (sentiers informels, mauvaise visibilité, alpins extrêmes) pour éviter de s'embourber.
- **Point de départ flexible** : clic sur la carte, glisser-déposer, géolocalisation GPS ou 16 spots populaires pré-configurés.
- **3 modes complémentaires** :
  1. **Générer** : choix `Boucle` ou `Aller-Retour`, distance (3–45 km), terrain (`Trail` / `Mixte` / `Route`), relief (`Doux` / `Libre` / `D+`), direction (Auto ou 8 points cardinaux) et filtre **anti-embourbement strict**. Calcule 3 itinéraires distincts directement dans le navigateur (< 300 ms).
  2. **Sentiers** : catalogue réel de 55 sentiers, GR/PR et pistes ONF du Nord & de l'Ouest, filtrables par secteur ou proximité, avec bouton **« Relier depuis mon départ »**.
  3. **Tracer** : clic point-par-point le long des zones chaudes de la heatmap avec accrochage automatique sur les sentiers fiables (A* client-side).
- **Profil altimétrique interactif** : coloré selon la pente locale, synchronisé avec le curseur sur la carte, D+/D-, règle km-effort et temps estimé selon votre allure.
- **Export GPX 1.1 & partage URL** : téléchargement `.gpx` compatible Garmin, Coros, Suunto, Strava et Intervals.icu.

## Déploiement sur GitHub Pages (3 étapes)

1. Créez un dépôt GitHub et poussez le contenu de ce dossier sur la branche `main`.
2. Dans **Settings → Pages**, choisissez **Source : GitHub Actions**.
3. Le workflow `.github/workflows/pages.yml` publie automatiquement l'application sur `https://<votre-utilisateur>.github.io/<nom-du-repo>/`.

*(Grâce aux chemins relatifs `./` et au fichier `.nojekyll`, l'application fonctionne aussi immédiatement en mode **Deploy from a branch** sur `main / root`.)*

## Test en local

```bash
python3 -m http.server 8090
```

Ouvrez ensuite `http://localhost:8090`.

## Actualiser les données OSM & Copernicus DEM

```bash
pip3 install osmium rasterio numpy
python3 scripts/build_reunion_data.py
```

Le script télécharge (avec cache dans `/tmp/run974_cache`) l'extrait Geofabrik `reunion-latest.osm.pbf` et les dalles Copernicus DEM 30m (`S21_E055`, `S22_E055`), puis régénère :
- `data/graph.json` — graphe routable contracté (41 090 nœuds, 50 805 arêtes, ~2,9 Mo)
- `data/heatmap.json` — polylignes de fréquentation et segments douteux (~466 Ko)
- `data/trails.json` — catalogue des 55 sentiers / GR / PR majeurs (~86 Ko)

## Tests du moteur de routage

```bash
node scripts/test_router.mjs
```

## Sources de données & licences

- **Réseau sentiers & routes** : © contributeurs OpenStreetMap (ODbL), extrait Geofabrik
- **Relief & altitudes** : Copernicus DEM GLO-30 (ESA / Airbus)
- **Fonds cartographiques & relief** : IGN Géoplateforme (`data.geopf.fr`), OpenTopoMap, CARTO, Waymarked Trails
