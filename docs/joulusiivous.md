# Paronin joulusiivous 26.12.2026

Katselmointi alkoi versiosta `06ddc71`. Korjaukset sovitettiin version
`408afee` päälle, jossa mikseri jo korjaa lyhyitä puhekatkoja Opuksella
ja lyhentää viivettä hallitusti. Alla olevat testit koskevat tätä yhdistelmää,
ellei taulukossa mainita muuta.

## Mitä muuttui

| Alue                         | Tarkistettava käyttäytyminen                                                                                                                  | Regressiokoe                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Windows-välimuisti           | Käynnistin säilyttää vieraat tiedostot, käytössä olevat koosteet ja muiden käynnistysten keskeneräiset purut.                                 | [Käynnistyskoe](../scripts/smoke.js)                                  |
| Yksityisviestit ja tiedostot | Jos Anna ja Anna Maija ovat paikalla, epäselvä vastaanottaja vaatii koko avaimen. Virheellinen kauttaviivakomento pysyy editorissa.           | [Vastaanottaja ja komennot](../test/privacy.test.js)                  |
| Paikallinen historia         | Tallennuksen ollessa pois päältä kirjoitetut viestit ja muokkaukset jäävät arkiston ulkopuolelle myös uudelleenkäynnistyksen jälkeen.         | [Tallennusrajat](../test/privacy.test.js)                             |
| Tekstiasiakas                | Julkinen chat toimii molempiin suuntiin. CLI ei lupaa yksityisviestejä tai tiedostonsiirtoa. Ääntä lähetetään vain kuuntelijoille.            | [CLI ja TUI samassa huoneessa](../test/cli.test.js)                   |
| Yksityispuhelu               | Omistajayhteyden katkos, poisto ja esto katkaisevat keskeneräisen siirron. Paluu ei avaa mikrofonia eikä jatka vanhaa puhelua.                | [Hallittu huone](../test/managed.test.js)                             |
| Pakettihävikki               | Lähettäjä numeroi kehykset vastaanottajittain. Toiselle suunnattu puhe ei kasvata hävikkiä. Ruuhkan ohittama kehys näkyy edelleen laskurissa. | [Kuljetustavat, mykistys ja laskurin kierto](../test/network.test.js) |
| Julkaisu                     | Kehityskooste menee kansioon `out/preview`. Tagin, paketin, lukitustiedoston, muutoslokin ja paketin ohjeiden versioiden pitää täsmätä.       | [Julkaisun ennakkotarkistus](../test/release.test.js)                 |

## Miksi jono täyttyi

Alkuperäinen ajastin siirsi seuraavaakin määräaikaa eteenpäin, jos kutsu
oli vähintään 20 ms myöhässä. Syöte jatkoi alkuperäisessä tahdissa.
Kahdessa minuutissa neljän mikserin kellot jäivät 1,17–1,22 sekuntia
jälkeen. Ennen mikserin päivitystä mitatussa perusajossa 639 kehystä
putosi täydestä jonosta ja 30 vanheni.

[Ajastimen regressiotesti](../test/audio.test.js) lisää joka kahdenteentoista
kutsuun 24 ms viivettä. Korjauksen jälkeen kaikki 240 kehystä toistuvat
järjestyksessä. Ajastin säilyttää 20 ms:n tahdin ja antaa tapahtumasilmukan
tehdä muuta työtä kirjoitusten välillä. PortAudion toisto seuraa edelleen
laitekelloa.

Profiloinnissa näkyi myös tilanne, jossa ajastin oli 129 ms myöhässä,
vaikka pisin mitattu kehysväli oli 106 ms. Usean kutsun viive oli kertynyt.
Ajastin käynnistää kellon uudelleen vasta, kun sekä myöhästyminen että
edellisestä kutsusta kulunut aika ovat vähintään 120 ms. Muulloin se
kirii enintään yhden puskurin verran.

Kuuden kehyksen puskurin ylittävä pysähdys voi edelleen katkaista äänen.
Yhdessä viiveajossa ajastin myöhästyi 306 ms ja koe hylkäsi ajon 291
jonopudotuksen takia. Tarkistimme tämän jälkeen myös vanhentumisen
ennen uuden kehyksen lisäämistä. Yli 140 ms vanhaa ääntä ei käytetä
uuden puheen alkuun eikä katkoksen täyttämiseen.

## Mittausten toistaminen

```sh
npm run test:soak -- 120 --details
npm run test:soak -- 120 --reverse --details
npm run test:soak -- 15 --transfer
```

[Paikalliskoe](../scripts/call-soak.js) muodostaa neljä istuntoa yksityisessä
testiverkossa. Se tarkistaa jokaisen 12 suunnan vastaanotetut, tarkoituksella
poistetut, viiveen lyhentämiseksi ohitetut ja mikserin toistamat kehykset.
Viivekokeessa lisätään kuljetuksen jälkeen 35–47 ms viivettä ja poistetaan
joka sadas kehys ennen purkua. Opuksen tuottamaa korvaavaa ääntä ei lasketa
vastaanotetuksi puheeksi.

Alun perin synteettinen äänilähde loi pitkänkin tauon jälkeen kaikki
tauon aikaiset kehykset peräkkäin. Kahdessa yhdistelmäkokeessa syöte
myöhästyi enimmillään 417 ja 1 007 ms. Jonoista putosi vastaavasti 324
ja 564 kehystä. Taukojen syy jäi avoimeksi. Nyt syöte käyttää samaa
rajattua ajastusta kuin toisto. Mittausaika voi pidentyä, ja
`captureScheduleShiftMs` kertoo siirtymän. Kehysmäärä pysyy samana.
Yksikin ylivuoto tai vanhentuminen hylkää edelleen ajon.

Uuden mikserin ensimmäisessä perusajossa oli 27 ylivuotoa. Seuraava
perusajo toisti kaikki 72 000 kehystä ilman ylivuotoja. Ensimmäisestä
ajosta puuttui ajastimen suurimman myöhästymisen mittaus, joten sen
ylivuotojen tarkkaa syytä ei voitu varmistaa.

Alla olevat vertailut tehtiin ennen viimeistä vanhentumiskorjausta.
Käänteisessä mittauksessa kukin suunta vastaanotti molemmissa ajoissa
6 000 kehystä. Viivekokeessa mikseri lyhensi viivettä 36 kertaa.

| 120 sekunnin ajo     | Toistettuja alkuperäisiä kehyksiä | Poistettu kokeessa | Jonopudotukset |       P95 |
| -------------------- | --------------------------------: | -----------------: | -------------: | --------: |
| Lisäviive ja poistot |                            71 244 |                720 |              0 | 111,07 ms |
| Perusajo             |                            72 000 |                  0 |              0 |  48,73 ms |

Erillinen tiedostokoe piirsi 100 × 30 merkin näkymän 100 ms välein.
Kumpikin puhelu toisti kaikki 9 000 kehystä. Siirretyn tiedoston sisältö
tarkistettiin tavukohtaisesti. Yksi paikallinen koe ei riitä päättelemään
siirron vaikutusta hitaalla levyllä tai eri verkoissa.

| 15 sekunnin ajo            | Pisin kehysväli | Pisin ajastimen viive ja näkymän piirto yhteensä | Jonopudotukset |
| -------------------------- | --------------: | -----------------------------------------------: | -------------: |
| Ilman siirtoa              |        35,36 ms |                                         14,17 ms |              0 |
| 4 MiB siirto, kesto 879 ms |        31,90 ms |                                         13,22 ms |              0 |

## Ennen julkaisua

Paikalliskoe mittaa synteettistä syötettä mikseriin asti. Se ei sisällä
äänilaitteiden kokonaisviivettä eikä päätteen varsinaista tulostusta.
[Julkaisukokeisiin](release.md) jäävät Windows 10 ja 11, oikea
USB-kuulokemikrofoni, puhenäppäimen vapautus ja palautuminen mykistettynä
sekä neljän ja kahdeksan osallistujan puhelut eri verkoissa. Vertaa samalla
kehitysasennuksen ja Windows-paketin virheilmoituksia ja laitteen irrotusta
ennen vanhan naudiodon-korjauksen poistamista.
