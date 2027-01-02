# Guide d'Aplomb

Le détail de chaque écran, avec ses limites. Pour installer l'appli et la découvrir, voir le [README](../README.fr.md).

## En bref

1. **Photos** : créer un dossier par côté de la maison, ou par pièce, et y glisser les photos une à une (ou « Déplacer », sur un téléphone). Rien n'est trié tout seul. Une photo n'est que dans un dossier. « Assembler plusieurs photos » en réunit quelques-unes quand un mur est trop long pour une seule ; dans une pièce, le bouton s'appelle « Voir toute la pièce ».
2. **Modifier** : ouvrir une photo, « Détecter les zones », toucher ce qui ne doit pas changer, choisir une partie de la maison, puis un matériau. Chaque partie se crée séparément, et toutes les combinaisons déjà créées s'assemblent ensuite instantanément, sans Codex. Chaque photo garde ses propres changements. « Retenir cette version » garde une combinaison.
3. **Appliquer les mêmes changements** : sur une autre photo du dossier, l'appli propose de reprendre ce qui a été fait sur la première. Voir plus bas.
4. **Matériaux et consignes** : un catalogue de 51 finitions et 8 ouvertures courantes, ou une simple photo du produit. La photo est alors la seule source de la texture et de la couleur : Aplomb n'envoie pas le nom à l'IA, il le déduit de la photo au premier rendu. Une photo mise sur un matériau du catalogue le remplace.
5. **Partager** : un lien à envoyer à la famille ou à un artisan, une présentation en un seul fichier à envoyer au client, des planches PDF A3, ou un ZIP de toutes les images.

## L'accueil

Le projet touché en dernier est en grand, avec une photo par côté de la maison et par pièce (celles qui ont changé d'abord) et, dessous, ce qui y est posé. Un seul fil à plomb traverse la bande : à sa gauche la maison aujourd'hui, à sa droite le projet. On le tire à la souris, au doigt par ses étiquettes, ou avec les flèches du clavier ; on peut aussi faire défiler la bande, chaque photo change en passant dessous. Toucher une photo l'ouvre dans « Modifier ».

Quand la maison a peu de dossiers, d'autres photos complètent la bande, jusqu'à quatre ; elle s'arrête à dix côtés. Les autres projets sont dessous, du plus récent au plus ancien, et « nouvel avis » signale ceux où quelqu'un a répondu à un lien partagé.

### Revenir en arrière

**La corbeille.** « Supprimer » met le projet à la corbeille, en bas de l'accueil. Il y reste 30 jours, et « Reprendre » le remet tel qu'il était. Pendant ce temps, son lien de partage ne s'ouvre plus. « Supprimer », dans la corbeille, l'efface tout de suite avec ses sauvegardes.

**Les sauvegardes.** Chaque jour où un projet a changé, Aplomb en garde une copie complète pendant 30 jours : photos, images créées, zones, choix, dossier pour la mairie. Elle se fait peu après minuit, ou au prochain démarrage. « Sauvegardes », sous le nom du projet, montre la liste et permet de revenir à l'une d'elles. Tout le projet est alors remplacé, mais son état actuel rejoint d'abord la liste. On ne peut pas reprendre une seule photo.

Tout cela reste sur le même disque que le projet : c'est un filet contre une erreur, pas contre une panne. Pour une copie ailleurs, voir « Données ».

## L'écran « Modifier »

Sur un ordinateur, tout tient dans l'écran, sans faire défiler la page :

- **à gauche, les photos**. « Dossiers » montre la liste des dossiers et, dessous, les photos de celui qui est ouvert ; « Photos » montre toutes les photos à la suite, sans dossier. Le choix est gardé sur cet appareil. La flèche replie la colonne et n'en laisse que de petites vignettes ; dans une fenêtre étroite, elle est déjà repliée et s'ouvre par-dessus ;
- **au milieu, la photo ouverte**, et une ligne dessous : ce qui est posé (toucher un nom ouvre ses matériaux), le budget, « Retenir cette version » et « Appliquer aux autres photos » ;
- **à droite, quatre onglets** : « Zones » dit ce qui peut changer, « Matériaux » le change, « Retoucher » corrige un détail de la photo, « Versions » garde les choix retenus et permet de télécharger l'image ou sa planche PDF.

Sur un téléphone, les photos sont une bande en haut, et les onglets viennent sous la photo. La liste au-dessus de la bande choisit un dossier, ou « Toutes les photos ».

### Un matériau différent par bâtiment

L'ardoise sur la maison, une autre couverture sur la grange : dans l'onglet « Matériaux », toucher un toit ou un mur sur la photo le choisit, et son contour s'éclaire un instant. « Où ? » dit lequel est choisi, par sa place sur la photo (« à gauche », « 2e en partant de la gauche »), et « Partout » revient à l'ensemble. Le matériau, la teinte, les m² et le prix affichés ne concernent alors que lui.

Une image sert à tous les bâtiments d'une même photo : poser sur la grange un matériau déjà créé pour la maison est immédiat, et ne coûte rien. Une correction, elle, ne change que le bâtiment choisi.

Quand les zones sont redessinées, chaque bâtiment garde ce qu'il portait. Les projets de « Toute la maison » n'ont encore qu'un matériau par partie.

## Les murs intérieurs

Peinture, papier peint, lambris, parquet, carrelage : les murs, le plafond, le sol, les portes et les plinthes se changent sur la photo d'une pièce.

1. Dans « Photos », « Nouvelle pièce » crée un dossier pour elle. On peut aussi y déplacer une photo, ou dire d'un dossier déjà fait qu'il « montre une pièce ». Dans « Modifier », « C'est une photo d'intérieur » fait la même chose.
2. « Détecter les zones » repère chaque mur, le plafond, le sol, les portes et les plinthes, et laisse les fenêtres, les rideaux, les tapis, les meubles et les cadres. Un rideau tiré à plat ou un grand tableau peut être pris pour un mur : le toucher dans « Zones », puis « Laisser tel quel ».
3. Dans « Matériaux », choisir une partie de la pièce, puis une couleur ou un matériau. « Où ? », ou un doigt sur la photo, choisit un seul mur ou « Partout ».

Avant la version 0.10, seuls les murs étaient repérés. « Repérer le reste de la pièce » ajoute alors le plafond, le sol et les portes sans toucher aux murs, même corrigés à la main. Il faut une image.

**Voir toute la pièce.** Quand son dossier a au moins deux photos, « Voir toute la pièce », sous les petites photos de « Modifier », en fait une seule, plus large. Les toucher de gauche à droite : deux photos voisines doivent montrer un même morceau de la pièce. Il faut une image du quota et environ une minute. La vue s'ajoute au dossier, et ses murs se détectent et se peignent comme sur une photo. Elle est redessinée par l'IA : un petit objet ou un texte peut avoir changé.

**Comparer des couleurs.** « Comparer plusieurs couleurs », au-dessus du nuancier, montre la même photo dans deux à quatre couleurs, côte à côte. Toucher la bonne pour la garder. Cela marche aussi dehors, et ne coûte rien.

**Toute la pièce d'un coup.** « Mettre toute la pièce pareil », sous la photo, donne les mêmes couleurs aux autres photos de la pièce. Seules les parties changées ici sont reprises : un parquet posé sur une autre photo y reste. S'il faut créer des images, le bouton devient « Appliquer aux autres photos » et dit d'abord combien.

**Peindre ne coûte rien.** Une couleur se pose tout de suite, sans Codex, et cache la précédente. Les ombres et la lumière de la pièce restent : un mur dans un coin sombre reste plus sombre.

**Repeindre sur un ancien papier peint** demande une image, une seule fois : ses motifs se devineraient sous la couleur. Poser d'abord « Peinture mate, blanc cassé », du catalogue. Toutes les couleurs s'essaient ensuite dessus gratuitement.

**Un papier peint demande une image**, comme un enduit dehors. Elle sert à tous les murs de la photo : le poser ensuite sur un autre est immédiat. Le mieux est de partir de la photo du rouleau ou de la page du magasin. Aplomb respecte à peu près la taille des motifs, en la comparant aux portes : l'écrire dans « Détails de pose » (« un motif fait 32 cm de haut ») aide beaucoup. « Nuancier » change ensuite la couleur du fond, sans toucher aux motifs.

**Un sol se teinte ou se remplace.** La teinte garde les lames ou les joints, sans rien coûter. Un autre sol (parquet, carrelage, tomettes, béton ciré) demande une image.

Ce qu'une pièce n'a pas : les fenêtres, les radiateurs et les meubles ne se changent pas ; un sol et un plafond, vus en fuite, ne se mesurent pas ; les m² des murs ne se devinent pas tout seuls (« Estimer les m² », avec une longueur connue, sur un mur vu de face) ; et elle n'entre ni dans « Toute la maison », ni dans la vue 3D, ni dans le dossier pour la mairie. Les consignes générales ne la concernent pas : utiliser ses « Précisions ». Ses changements se reprennent sur les autres photos de la même pièce, pas d'une pièce à l'autre.

## Reprendre les mêmes changements

Sur une photo encore intacte, « Appliquer à cette photo » reprend tout ce qui a été fait sur une autre photo du même côté : zones à changer, matériaux, teintes, éléments ajoutés. Depuis la photo déjà modifiée, « Appliquer aux autres photos » en traite plusieurs d'un coup.

1. Codex repère les zones de la nouvelle photo en regardant celles de la première : un mur laissé de côté là-bas l'est ici aussi.
2. Il pose chaque matériau en regardant le rendu de la première photo, pour retrouver la même teinte et la même texture.
3. Il cherche où se trouve chaque élément ajouté, vu de ce nouvel angle, puis l'intègre.

Quand les bâtiments ne portent pas tous la même chose, Aplomb demande d'abord à Codex de les reconnaître d'une photo à l'autre : une seule question, sans image à créer. Celui qu'il ne reconnaît pas reçoit le matériau le plus présent, et l'appli dit de vérifier.

Ce qui ne se voit pas sur la nouvelle photo est laissé de côté, et signalé. Compter une image par zone à poser et par élément ajouté, plus une si la photo n'a pas encore ses zones ; les teintes ne coûtent rien. Le résultat reste une image de synthèse, à vérifier : « Revenir comme avant » l'annule, et « Corriger », sous une proposition, marche comme sur un rendu ordinaire.

## Retoucher la photo

Dans l'onglet « Retoucher », on entoure l'endroit sur la photo, puis on dit quoi y changer (« enlève la voiture », « ouvre le volet »). Un fil électrique ou une gouttière se suit d'un simple trait. On peut montrer plusieurs endroits, et zoomer avant pour être précis. Ce qui reste sombre ne bougera pas.

Entourer n'est pas obligatoire : une phrase suffit. Aplomb cherche d'abord sur la photo ce que la phrase désigne (une question de quelques secondes, sans image), l'encadre à l'écran, puis n'envoie que ce gros plan : sur une photo large, l'IA retouche sinon le mauvais volet, ou rien. « Annuler cette retouche » revient à la photo d'avant.

## Le nuancier

Sous les matériaux, le nuancier change la couleur d'un enduit, des volets ou du toit tout de suite, sans Codex. L'appli repeint la vraie photo en gardant ses ombres et son grain. Si elle se trompe de couleur de départ, « Choisir sur la photo » désigne ce qu'il faut repeindre. Un écran ne montre jamais une teinte exacte : la choisir sur un vrai nuancier.

## Toute la maison

Dans « Modifier », « Toute la maison » compare jusqu'à trois projets complets côte à côte, avec leur budget : un matériau et une teinte par partie, appliqués à une photo de chaque dossier (la première modifiée). Les pièces n'en font pas partie. Les rendus existants resservent, et un bouton crée ceux qui manquent. « Retenir pour toute la maison » reprend le projet dans le dossier pour la mairie.

Une photo ne montre qu'un versant du toit. Si la maison a une maquette 3D, la surface de la toiture vient donc d'elle, versants cachés compris. Celle des murs vient toujours des photos.

## La vue 3D (essai)

L'onglet « Vue 3D » montre une maquette de la maison. On tourne autour, on touche un mur, un toit, une porte ou le sol, et on change son matériau ou sa couleur, partout ou sur un seul bâtiment. Tout se calcule dans le navigateur : ni attente, ni quota. Les choix sont enregistrés à part et ne changent pas les photos, sauf si on le demande.

**Le budget** des choix faits en 3D s'affiche sous la maquette, avec le détail par matériau et par bâtiment. Toutes les faces d'un bâtiment sont comptées, ouvertures déduites ; un mur caché par le bâtiment d'à côté ne l'est pas. C'est plus que sur les photos, qui ne montrent pas l'arrière.

**« Voir sur les photos »** reporte ces choix sur les vraies photos. Codex reconnaît d'abord quel bâtiment est lequel, une fois pour toutes : une question par photo, sans image à créer. Aplomb pose ensuite les mêmes matériaux ; il faut une image par matériau qui n'a pas encore été créé sur cette photo. Ce qui n'a pas changé en 3D, et ce qui est laissé tel quel sur la photo, ne bouge pas. « Revenir comme avant » annule. Un sol n'est reporté que s'il est partout le même en 3D.

L'onglet n'apparaît que si le projet a une maquette. Elle ne se fabrique pas encore toute seule : ses mesures sont dans un fichier, envoyé à l'appli par une commande. [`examples/maison-3d.ts`](../examples/maison-3d.ts) contient une maison inventée, à essayer telle quelle puis à adapter :

```sh
node examples/maison-3d.ts http://localhost:4173 <id du projet>   # l'identifiant est dans l'adresse de la page
```

Pour une vraie maison en France, les volumes se mesurent sur le relevé laser LiDAR HD de l'IGN et le cadastre, les ouvertures et les textures d'aujourd'hui sur des photos redressées. Les morceaux de mur et de toit partent avec la maquette : supprimer une photo ne la change pas.

Le rendu imite une photo. À l'ouverture, la lumière du ciel est calculée une fois pour toute la maison, en la regardant depuis 224 directions : c'est ce qui assombrit les angles, le dessous des gouttières et le fond des fenêtres (`web/src/light.ts`). Quand la vue s'arrête, vingt images décalées de moins d'un pixel s'ajoutent, puis l'image est développée comme une photo (`web/src/finish.ts`). Le soleil est réglé pour qu'une façade éclairée garde la couleur de l'échantillon, à environ 5 % près ; à l'ombre, elle est plus sombre et plus bleue, comme en vrai. Le ciel ([Poly Haven](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)) et l'herbe ([ambientCG](https://ambientcg.com/view?id=Grass004)) sont des photos libres de droits (CC0), et les haies au loin sont inventées.

## Les surfaces et le budget

L'échelle vient d'une porte de la photo, supposée haute de 2,05 m. Sur une façade vue de face, la surface est juste à 10 ou 20 % près. Vue de biais, elle peut être fausse du simple au double : mesurer alors une longueur sur place et la reporter sur la photo (« Zones », puis « Mesurer »). Seuls les murs à changer sont comptés.

Sans prix saisi dans « Matériaux », l'appli prend une fourchette courante, pose comprise, relevée fin 2026 : [murs en pierre](https://www.habitatpresto.com/mag/maconnerie/prix-renovation-mur-pierre), [joints](https://www.ootravaux.fr/construction-renovation/maconnerie-fondations/maconnerie/joint-de-pierre-prix.html), [enduits](https://www.lamaisonsaintgobain.fr/facades/conseils/avant-de-vous-lancer-dans-les-travaux-de-facades/prix-enduit-m2), [bardage](https://www.lamaisonsaintgobain.fr/facades/conseils/embellissement-de-la-facade/prix-bardage-exterieur-au-m2), toiture ([1](https://www.prix-travaux-m2.com/prix-toiture.php), [2](https://info.fr/toiture-et-charpente/), [3](https://abctravaux.org/prix-m2-toiture/)), [peinture des volets](https://www.prix-travaux-m2.com/prix-peinture-volets-bois.php), [portes de garage](https://abctravaux.org/prix-porte-de-garage-sectionnelle/), fenêtres ([1](https://www.lamaisonsaintgobain.fr/guides-travaux/menuiseries-exterieures/prix-fenetre-pvc), [2](https://www.prix-pose.com/fenetre-porte-veranda)). Elles sont dans `shared/prices.ts`. La fourchette suit le nom du matériau : une « Tuile plate » qui est en fait une plaque de métal est chiffrée trop cher. L'échafaudage, la dépose et les réparations ne sont pas comptés à part.

Pour les murs intérieurs, relevé en décembre 2026, pose comprise : peinture ([1](https://travaux.com/peinture/guide-des-prix/prix-pose-peinture), [2](https://www.habitatpresto.com/mag/revetement/mur/dossier-peinture-interieure)), papier peint ([1](https://www.prix-pose.com/papier-peint/), [2](https://www.ootravaux.fr/construction-renovation/finitions/revetements-muraux-et-plafonds/devis-pose-papier-peint.html)), [lambris](https://www.prix-pose.com/lambris), carrelage ([1](https://www.travaux.com/sols-carrelage/guide-des-prix/carrelage), [2](https://www.lamaisonsaintgobain.fr/guides-travaux/amenagement-interieur/prix-pose-faience-m2)), [enduit décoratif](https://www.lamaisonsaintgobain.fr/salles-de-bain/conseils/decoration-de-la-salle-de-bain/quel-enduit-decoratif-pour-ma-salle-de-bain). Décoller un ancien papier ou reboucher les murs vient en plus.

Pour les sols intérieurs, relevé en décembre 2026, pose comprise : parquet et stratifié ([1](https://www.prix-travaux-m2.com/prix-parquet.php), [2](https://www.lamaisonsaintgobain.fr/guides-travaux/amenagement-interieur/prix-pose-parquet)), carrelage ([1](https://www.travaux.com/sols-carrelage/guide-des-prix/carrelage), [2](https://www.lamaisonsaintgobain.fr/guides-travaux/amenagement-interieur/prix-carrelage)), béton ciré ([1](https://www.lamaisonsaintgobain.fr/guides-travaux/amenagement-interieur/prix-beton-cire), [2](https://blog.trustup.be/fr/prix-beton-cire-au-m2/)), [moquette](https://www.mesdepanneurs.fr/blog/prix-sol-interieur). Les portes et les plinthes se chiffrent à la pièce et au mètre : l'appli ne donne pas de prix.

## Le lien à partager

« Partager » crée une adresse secrète. On y compare avant et après sur les projets complets et les versions retenues, et on laisse un avis, qui revient dans l'appli. Rien ne s'y modifie, et Codex n'y travaille pas. « Arrêter le partage » coupe l'accès aussitôt. Avec `npm run partage`, le lien s'ouvre sur les appareils du même wifi, tant que l'appli tourne.

## Les zones

Elles disent quelle partie de la photo est un mur, un toit, une menuiserie ou un sol (le « calque », dans le code). Ailleurs, la vraie photo reste intacte au pixel près.

Codex les détecte, en séparant chaque mur et chaque toit : une dépendance et le bâtiment derrière elle sont deux parties différentes. L'onglet « Zones » s'ouvre alors tout seul. Toucher une partie de la maison permet de dire ce que c'est, ou de la « Laisser tel quel » : elle est alors hachurée, ne change plus et ne compte plus dans les m². Le choix est enregistré aussitôt, et on peut revenir dessus.

**Aplomb vérifie ensuite les hauteurs, sans Codex.** Là où un toit ou un mur monte ou descend d'un coup, un autre bâtiment commence : c'est une autre partie. Une lucarne, une cheminée ou une fenêtre de toit ne coupe rien. Les zones enregistrées avec une version plus ancienne en profitent aussi : leurs toits et leurs murs apparaissent séparés à l'ouverture. Entre deux bâtiments de même hauteur, ou quand un arbre cache le bord du toit, il n'y a rien à voir : les séparer à la main (plus bas).

**Les autres photos du dossier suivent.** Une fois des zones corrigées sur une photo, la détection s'en sert de modèle sur les autres photos du même dossier : le mur laissé tel quel le reste. Une photo dont les zones existaient déjà ne change pas toute seule : utiliser « Refaire la détection ». Les zones corrigées avec une version plus ancienne servent de modèle après une nouvelle correction.

**Quand deux murs ou deux toits n'en font qu'un**, « Séparer en deux » propose trois gestes :

- toucher l'endroit où ils se rejoignent : la coupe se fait d'aplomb, du haut en bas ;
- tirer un trait dessus, même à peu près, et sans aller jusqu'aux bords : la coupe se cale sur l'arête qu'elle trouve sur la photo ;
- entourer la partie à détacher.

La plus petite partie est ensuite choisie toute seule : il reste à dire quoi en faire. Entre deux murs de la même pierre et dans la même lumière, il n'y a pas d'arête à trouver : la coupe suit alors le trait tel qu'il est tracé. « Revenir en arrière » annule.

**« Toucher » trouve un contour tout seul**, sans Codex et sans quota. Dans « Dessiner », choisir « Toucher », puis montrer la surface sur la photo :

- un toit, un sol, une porte, un mur lisse : les toucher suffit souvent ;
- un mur en pierre : tirer un cadre autour, d'un coin à l'autre. Touché en un seul point, il ne donne parfois qu'une pierre ;
- « Plus petit » et « Plus grand » changent ce qui est pris, par exemple une ardoise, le toit ou la maison ;
- toucher encore ajoute ce qui manque ; avec « Enlever », toucher retire ce qui est en trop.

Il reste à dire ce que c'est, puis « Garder cette partie ». Les portes et les fenêtres déjà connues restent à part. Une surface déjà connue est redessinée et garde son matériau ; un toit confondu avec son voisin devient une partie à lui. L'outil ne sait pas reconnaître un encadrement en pierre de taille : il le prend avec le mur. Deux murs de la même pierre peuvent aussi n'en faire qu'un : « Séparer en deux » les coupe.

La première fois, il se télécharge sur l'appareil (environ 60 Mo), et regarde ensuite chaque photo pendant 1 à 3 secondes. Sur un appareil sans carte graphique récente, compter 10 secondes ou plus par photo. Tout se passe sur l'appareil : la photo n'est envoyée nulle part.

« Dessiner » sert aussi à ajouter ce que Codex a oublié, au pinceau ou point par point avec « Contour ». Tant que le contour n'est pas fermé, un point se déplace en le faisant glisser ; le toucher le choisit, et « Supprimer ce point » l'enlève. Toucher le premier point, en jaune, ferme le contour : pour le supprimer, le faire d'abord glisser un peu. Une fois le contour fermé, « Revenir en arrière » rend ses points.

« Mesurer » estime les m² à partir d'une longueur connue, pour une photo prise de face.

« Choisir son matériau » passe à l'onglet « Matériaux », avec ce mur ou ce toit déjà choisi.

## Ajouter une porte, une fenêtre

Dans « Modifier », « Éléments ajoutés » pose un objet sur la photo avant que Codex ne l'intègre au mur (linteau, encadrement, seuil, ombres) :

1. Prendre un modèle du catalogue, ou une photo d'un vrai produit. « Détourer » en extrait l'objet à partir de ses quatre coins, même si la photo est prise de biais.
2. Régler sa largeur et sa hauteur en mètres, et le glisser à sa place. Les poignées des côtés changent la taille, celles des coins suivent la perspective.
3. Vérifier le repère encadré en jaune : c'est une ouverture existante dont la taille réelle donne l'échelle du mur. Par défaut, l'appli suppose qu'une porte fait 2,05 m de haut.

L'enduit et la toiture déjà créés s'adaptent autour de l'élément sans nouvel appel à Codex. L'IA peut dessiner l'élément à quelques centimètres de la place demandée ; au-delà de 15 cm, l'appli le signale. Percer un mur porteur demande l'avis d'un professionnel : l'image ne dit rien de la solidité.

## Le dossier pour la mairie

L'onglet « Mairie » prépare les pièces à joindre à une déclaration préalable (Cerfa 16702) : plan de situation, façades aujourd'hui et après travaux à l'échelle et cotées, insertion, photos de près et de loin, notice des matériaux en secteur protégé. Il dit lesquelles sont utiles pour ces travaux et ce qu'il manque.

1. Retenir une version par côté de la maison dans « Modifier ». Les pièces n'y entrent pas : la mairie ne regarde que le dehors.
2. Trouver l'adresse, poser la maison sur la carte, toucher les parcelles du terrain.
3. Choisir les deux photos du terrain et placer sur la carte l'endroit d'où elles sont prises.
4. Vérifier les façades redressées, et corriger les coins du mur si une ligne penche.
5. Télécharger le ZIP : un PDF par pièce, un PDF complet à imprimer, et le texte à recopier dans le formulaire.

**Le dossier garde les versions choisies**, même si les photos changent ensuite. Quand une photo montre un changement qui n'y est pas (un toit posé après coup, une porte de garage), l'onglet le dit, côté par côté, et propose de le déclarer. Rien n'est ajouté sans votre accord. Un côté marqué « Ne pas déclarer » n'est plus signalé.

**Les noms des matériaux sont écrits dans le dossier.** « Les matériaux du dossier » les rassemble, avec leur photo et de quoi préciser la teinte et la référence. Si la photo montre autre chose que le nom, Aplomb dit ce qu'il y voit et propose ce nom. Il ne le sait qu'après avoir créé une image avec ce matériau.

Le formulaire se remplit à part. Les dimensions des ouvertures ajoutées sont celles du projet, les autres sont estimées d'après la photo : elles se vérifient sur place. Rien de tout cela ne passe par Codex.

## Arrêter, ou attendre trop longtemps

Pendant qu'Aplomb travaille, « Annuler » est au milieu de la photo, sous le temps qui passe. Tout s'arrête aussitôt et la photo redevient comme avant ; une image arrêtée en route peut quand même compter dans le quota.

Il arrive que Codex ne réponde jamais. Aplomb arrête donc tout seul une demande au bout de deux minutes, alors qu'une image en prend environ une, et propose de relancer. Une simple question (où est ce volet, où va cette porte) est reposée une fois au bout d'une minute. Reprendre les changements d'une autre photo enchaîne plusieurs demandes : chacune a ses deux minutes. Si l'une échoue, ce qui est déjà fait reste en place, et « Relancer » ne refait que ce qui manque.

## Consommation

Un rendu, un repérage, une retouche ou un élément ajouté compte pour une image dans le quota ChatGPT, et prend environ une minute. Le modèle se choisit dans « Réglages », qui affiche aussi le quota déjà utilisé. Par défaut, l'appli prend Luna : le modèle ne fait que transmettre la demande au générateur d'images, le même pour tous. Seules les questions sur ce que montre une photo (où est ce volet, où va cette porte, quel bâtiment est le même, lequel de la maquette il montre) passent par Terra, qui les comprend mieux.

Comparaison du 28 décembre 2026, abonnement Plus, sur les photos d'une même maison en pierre. Le tri automatique des photos a été retiré depuis, mais il montre bien quel modèle a le meilleur œil :

| Modèle | 4 images et un tri, part du quota de 5 h | Images | Façades coupées ou mélangées au tri |
| --- | --- | --- | --- |
| Luna | 3 % | fidèles | 3 fois sur 3 |
| Terra | 4 % | fidèles | jamais sur 4, une petite aile oubliée une fois |
| Sol | 4 % | fidèles, un encadrement effacé une fois sur trois | jamais sur 3 |
| Astra | 6 % | fidèles | jamais sur 2 |

Le quota ne s'affiche qu'à 1 % près. D'après les jetons et les [tarifs officiels](https://learn.chatgpt.com/docs/pricing), une image faite avec Terra coûte environ 10 % de plus qu'avec Luna, 20 % avec Sol, 70 % avec Astra.

Les rendus sont des images de synthèse, et les surfaces des estimations : tout est à vérifier avant une décision ou un devis.

## Données

Tout est dans `data/`, ignoré par git : un dossier par projet, avec `projet.json` et les images, et `reglages.json` pour le modèle et l'entreprise. `data/copies/` contient les sauvegardes de chaque jour, et `data/corbeille/` les projets supprimés. Une sauvegarde partage ses images avec le projet : elle ne prend presque pas de place. Pour se protéger d'une panne, copier le dossier `data/` sur un autre disque. Un projet d'une ancienne version est converti au premier lancement, et son ancien fichier reste à côté (`projet-v2.json`). Les photos perdent leurs métadonnées (dont la position GPS) à l'arrivée. Les images utiles à un travail de Codex sont envoyées à OpenAI. Dans l'onglet « Mairie », l'adresse et la position du terrain sont envoyées aux services de l'IGN (cartes, cadastre, urbanisme), jamais les photos.
