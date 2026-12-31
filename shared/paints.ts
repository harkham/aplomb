import type { Zone } from './types.ts'

/** Teintes proposées. Les RAL n'ont pas de valeur officielle à l'écran : ce sont des équivalents approchés. */
const list = (text: string): { color: string; name: string }[] => text.trim().split('\n').map((l) => ({ color: l.trim().slice(0, 7), name: l.trim().slice(8) }))

const WALLS = list(`
  #ece6d8 blanc cassé
  #e0cfae sable clair
  #d9c7a3 ton pierre
  #cfb78c sable
  #d3a85f ocre jaune
  #d9bfa6 rosé
  #d0a084 rose ocré
  #b39572 terre
  #c9c6be gris clair
  #a8a69f gris moyen
`)
export const PAINTS: Record<Zone, { color: string; name: string }[]> = {
  mur: WALLS,
  soubassement: WALLS,
  toit: list(`
    #3b424b bleu-noir
    #383e42 anthracite
    #5a5f66 gris ardoise
    #8b9196 gris zinc
    #5c4034 brun
    #7d4636 rouge vieilli
    #9c4a32 rouge
    #b8936a paille
  `),
  menuiserie: list(`
    #f1ece1 RAL 9010 blanc pur
    #e6d2b5 RAL 1015 ivoire clair
    #cbd0cc RAL 7035 gris clair
    #b5b0a1 RAL 7032 gris silex
    #6b665e RAL 7039 gris quartz
    #383e42 RAL 7016 gris anthracite
    #0a0a0d RAL 9005 noir foncé
    #637d96 RAL 5014 bleu pigeon
    #6093ac RAL 5024 bleu pastel
    #004f7c RAL 5010 bleu gentiane
    #1f3855 RAL 5003 bleu saphir
    #8a9977 RAL 6021 vert pâle
    #0f4336 RAL 6005 vert mousse
    #27352a RAL 6009 vert sapin
    #6b1c23 RAL 3004 rouge pourpre
    #59191f RAL 3005 rouge vin
    #5a3a29 RAL 8011 brun noisette
    #442f29 RAL 8017 brun chocolat
  `),
  sol: list(`
    #cdbd9c beige
    #c9a76a doré
    #9a6a55 terre cuite
    #8d8f8e gris
    #3a3b3c noir
  `),
  interieur: list(`
    #f6f5f1 blanc
    #efe9dc blanc cassé
    #e4d9c5 lin
    #d6c6ac beige
    #b9a68e taupe clair
    #857567 taupe
    #dcdddb gris perle
    #a9adad gris clair
    #6c7376 gris ardoise
    #3a4045 anthracite
    #cfdbe0 bleu ciel
    #8ba5b3 bleu gris
    #2f5d6b bleu canard
    #22384d bleu nuit
    #c3ccb6 vert tilleul
    #98a68b vert sauge
    #5d6b4c vert olive
    #2f4a3e vert sapin
    #ecd8cd rose poudré
    #cf9f8d vieux rose
    #b3654a terracotta
    #6b2b35 bordeaux
    #f0dfae jaune paille
    #cf9f45 jaune ocre
  `),
  plafond: list(`
    #f6f5f1 blanc
    #efe9dc blanc cassé
    #e4d9c5 lin
    #dcdddb gris perle
    #cfdbe0 bleu ciel
    #8ba5b3 bleu gris
    #22384d bleu nuit
    #c3ccb6 vert tilleul
    #ecd8cd rose poudré
    #3a4045 anthracite
  `),
  plancher: list(`
    #d8c9ad bois blanchi
    #bf9a68 chêne clair
    #9c7044 chêne doré
    #7a5334 noyer
    #4a3226 bois foncé
    #a39b8e bois grisé
    #a9583c terre cuite
    #b9b7b1 gris clair
    #6f7072 gris
    #37393b anthracite
  `),
  boiserie: list(`
    #f6f5f1 blanc
    #efe9dc blanc cassé
    #e4d9c5 lin
    #b9a68e taupe clair
    #dcdddb gris perle
    #a9adad gris clair
    #6c7376 gris ardoise
    #3a4045 anthracite
    #17181a noir
    #8ba5b3 bleu gris
    #2f5d6b bleu canard
    #22384d bleu nuit
    #98a68b vert sauge
    #2f4a3e vert sapin
    #b3654a terracotta
    #6b2b35 bordeaux
  `),
}
