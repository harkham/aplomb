<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-fond-sombre.svg">
    <img src="assets/logo.svg" width="320" alt="Aplomb">
  </picture>
</p>

<p align="center">
  <strong>Voir sa maison après les travaux, avant de les commencer.</strong>
</p>

<p align="center">
  <a href="https://github.com/harkham/aplomb/releases/latest"><img src="https://img.shields.io/github/v/release/harkham/aplomb?color=1b588f" alt="Dernière version"></a>
  <a href="https://github.com/harkham/aplomb/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/harkham/aplomb/release.yml?branch=main&label=checks" alt="Vérifications"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/harkham/aplomb?color=e3b23c" alt="Licence MIT"></a>
</p>

<p align="center">
  <a href="#ce-que-fait-aplomb">Ce que fait Aplomb</a> ·
  <a href="#démarrer">Démarrer</a> ·
  <a href="#vos-photos-et-vos-données">Vos données</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="CHANGELOG.md">Nouveautés</a> ·
  <a href="CONTRIBUTING.md">Contribuer</a>
</p>

<p align="center">
  🇬🇧 <a href="README.md">English</a> · 🇫🇷 Français
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/before-after.jpg">
    <img src="docs/demo.webp" alt="Aplomb à l'œuvre : un fil à plomb glisse sur la photo d'une vieille ferme et la montre avec un enduit à la chaux, un toit de tuiles et une porte neuve, puis les murs passent au bardage en mélèze et le toit à l'ardoise." width="900">
  </picture>
</p>

Aplomb part de vos propres photos de la maison, dehors et dedans. Il repère les murs, la toiture, les portes et le sol,
puis y pose les matériaux que vous choisissez. On combine, on compare, on corrige, et on montre le résultat à la
famille, à un artisan ou à la mairie.

Les images sont faites par [Codex](https://developers.openai.com/codex/cli) avec votre abonnement ChatGPT : aucune clé API
n'est nécessaire. Tout le reste tourne sur votre ordinateur, dans un seul programme Node, sans base de données.

## Ce que fait Aplomb

### Changer une partie, garder le reste de la photo

Choisissez un mur, le toit, les volets ou le sol, puis l'une des 51 finitions du catalogue, ou la photo d'un produit vu en
magasin. Seule cette partie change : partout ailleurs, votre photo reste telle quelle. Une fois créée, une finition se
combine avec les autres instantanément. Le nuancier repeint un mur ou des volets tout de suite, sans toucher à votre quota
ChatGPT.

Aplomb distingue chaque mur et chaque toit. Chaque bâtiment peut avoir sa propre finition : l'ardoise sur la maison, le bac
acier sur la grange. Touchez ceux à laisser tels quels : les autres photos du même côté suivent.

Ce que vous avez fait sur une photo se reprend sur une autre photo du même côté de la maison, prise d'un autre angle.

### Peindre et tapisser une pièce

Faites un dossier pour une pièce, et Aplomb repère ses murs, son plafond, son sol et ses portes derrière les meubles.
Peignez-les de n'importe quelle couleur tout de suite, sans toucher à votre quota, et comparez jusqu'à quatre couleurs côte à
côte. Ou essayez un papier peint, un lambris, un carrelage ou un parquet : du catalogue, ou d'après la photo d'un produit vu en
magasin. Un mur peut être bleu et les autres tapissés de
fleurs. Le fond d'un papier peint change aussi de couleur, et ses motifs restent.

### Comparer des projets complets, avec leur budget

![Trois projets côte à côte : chaux et tuiles, mélèze et ardoise, enduit blanc et ardoise, chacun avec sa fourchette de prix et son image.](docs/whole-house.jpg)

Jusqu'à trois projets complets côte à côte, avec une photo par côté de la maison. Aplomb estime les surfaces d'après la
photo et donne une fourchette, à partir des prix courants en France ou des devis que vous saisissez.

### Ajouter une porte ou une fenêtre à sa vraie taille

![Une porte à placer sur la photo : sa largeur et sa hauteur sont en mètres, et la porte existante donne l'échelle.](docs/element.jpg)

Prenez un modèle du catalogue ou la photo d'un vrai produit, et donnez sa taille en mètres. Une porte existante fixe
l'échelle, puis l'ouverture est intégrée au mur, avec son linteau, son encadrement et ses ombres.

### En faire le tour en 3D

![La vue 3D : une maison en pierre à porte rouge, et sa grange habillée de mélèze.](docs/3d.jpg)

C'est encore un essai. Quand un projet a une maquette, on tourne autour de la maison et on change un matériau une seule fois
pour tous les angles, sans attente ni quota. Le budget se calcule sur la maquette, versants cachés compris, et vos choix se
reportent ensuite sur les vraies photos. La maquette ne se fabrique pas encore toute seule : ses mesures sont écrites
dans un fichier, et [un exemple](examples/maison-3d.ts) est fourni.

### Préparer le dossier pour la mairie

![La page Mairie : les pièces à joindre, celles qui sont prêtes et celles à compléter.](docs/town-hall.jpg)

Changer une façade demande en général une déclaration préalable. Aplomb prépare les pièces à joindre : plan de situation,
façades à l'échelle avant et après, insertion du projet, photos et notice des matériaux. Il dit lesquelles sont utiles, ce
qu'il manque, et quels côtés de la maison ont changé depuis.

### Et aussi

- **Un lien à partager** : la famille ou un artisan compare avant et après et laisse un avis, sans compte à créer. Vous
  arrêtez le partage quand vous voulez.
- **Des exports** : des planches A3 en PDF, une présentation en un seul fichier, ou un ZIP de toutes les images.
- **Une retouche en une phrase** : « enlève la voiture », « ouvre le volet ». Entourez l'endroit sur la photo, ou
  laissez Aplomb le trouver.
- **Le téléphone** : les pages s'y adaptent, et les photos d'iPhone (HEIC) sont acceptées.

> [!NOTE]
> Les images sont des simulations, les surfaces et les prix des estimations. Tout est à vérifier sur place avant une décision
> ou un devis. Percer un mur porteur demande l'avis d'un professionnel.

## Démarrer

Il faut [Node](https://nodejs.org) 22.18 ou plus récent, et [Codex](https://developers.openai.com/codex/cli) connecté à un
compte ChatGPT :

```bash
npm install -g @openai/codex
codex login

git clone https://github.com/harkham/aplomb.git
cd aplomb
npm install
npm start
```

1. Ouvrez http://localhost:4173 et créez un projet.
2. Dans **Photos**, faites un dossier par côté de la maison, ou par pièce, et déposez-y vos photos.
3. Dans **Modifier**, ouvrez une photo et choisissez **Détecter les zones**.
4. Choisissez une partie de la maison, puis un matériau. L'image est prête en une minute environ.

`npm run partage` ouvre aussi Aplomb aux autres appareils du wifi, avec une clé dans le lien.

### Avec Docker

Dans un dossier vide :

```bash
curl -O https://raw.githubusercontent.com/harkham/aplomb/main/docker-compose.yml
docker compose up -d
docker compose exec aplomb codex login --device-auth
```

La dernière commande affiche un lien et un code. Si ChatGPT le refuse, activez d'abord la connexion par code d'appareil dans
ses réglages de sécurité.

Aplomb n'a pas de mot de passe. Pour le mettre en ligne, suivez [deploy/README.md](deploy/README.md) (en anglais) : il doit
rester derrière un mot de passe.

### Mettre à jour

`git pull && npm install && npm start`, ou `docker compose pull && docker compose up -d`. Vos projets restent en place. Les
[nouveautés](CHANGELOG.md) sont listées en anglais, et les réglages affichent la version que vous avez.

## Vos photos et vos données

- **Tout est dans le dossier `data/`** (un volume avec Docker) : un dossier par projet. Copiez-le sur un autre disque
  pour le sauvegarder.
- **Une erreur se rattrape** : Aplomb garde une copie de chaque projet pour chaque jour où il a changé, et les projets
  supprimés restent dans la corbeille. Les deux durent 30 jours, sur le même disque.
- **Les photos sur lesquelles Codex travaille sont envoyées à OpenAI**, avec vos consignes. Les photos perdent leurs
  métadonnées en arrivant dans Aplomb, position GPS comprise.
- **Le contour d'une surface que l'on touche** se calcule sur votre appareil. La première fois, le serveur télécharge le modèle
  de découpe chez Hugging Face. Aucune photo n'est envoyée.
- **L'adresse de la maison** ne va qu'au service public des cartes (IGN), si vous utilisez la page Mairie.
- **Codex travaille enfermé** : ni terminal, ni web, ni applications connectées. Un texte saisi dans Aplomb ne peut rien
  exécuter.

Une image consomme environ 1 % du quota de 5 heures d'un abonnement ChatGPT Plus, mesuré en décembre 2026. Les réglages
affichent ce que vous avez utilisé.

Pour signaler une faille, voir [SECURITY.md](SECURITY.md).

## Documentation

| | |
| --- | --- |
| [Guide](docs/guide.md) | chaque écran en détail, ses limites et les sources des prix |
| [Développement](docs/development.md) | commandes, réglages, fabrication d'une image, organisation du code, identité graphique (en anglais) |
| [Contribuer](CONTRIBUTING.md) | commits, versions et publications (en anglais) |
| [Mettre en ligne](deploy/README.md) | Kubernetes, avec k3s (en anglais) |

## Licence et crédits

[MIT](LICENSE) : vous pouvez utiliser, modifier et partager Aplomb, en gardant la mention de copyright.

La ferme des captures, et de l'exemple de la page d'accueil, est une [photo du domaine public](https://commons.wikimedia.org/wiki/File:Bauernhaus_Paulushofen_(Beilngries).jpg)
de Kd6=dra (CC0), et la maison en 3D est inventée. Le ciel vient de
[Poly Haven](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) et l'herbe
d'[ambientCG](https://ambientcg.com/view?id=Grass004) (CC0). Les polices,
[National Park](server/fonts/national-park-LICENSE.txt) et
[Atkinson Hyperlegible Next](server/fonts/atkinson-hyperlegible-next-LICENSE.txt), gardent leur propre licence. Les contours viennent de
[SAM 2.1](https://github.com/facebookresearch/sam2), de Meta (Apache 2.0),
[converti pour le navigateur](https://huggingface.co/onnx-community/sam2.1-hiera-small-ONNX) et exécuté par
[ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT).
