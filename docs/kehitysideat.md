# Paronin kehitysideat

Tavoitteena on kevyt puheohjelma, jossa kaveriporukka pääsee samaan
huoneeseen kutsulla ilman käyttäjätiliä tai omaa huonepalvelinta.
Versionumerot kuvaavat ehdotettua työjärjestystä. Säilytetään kompakti
näkymä, näppäimistöohjaus ja luonnollinen puheääni.

## 1. Alpha.8 – ryhmäpuhelun kuuluvuus (mukana Alpha.9:ssä)

**Ongelma.** A avaa huoneen. B, C ja D liittyvät samaan aikaan. A voi
kuulla kaikki kolme, vaikka B, C ja D kuulevat vain A:n. Myös viestit
kulkevat vain muodostuneita yhteyksiä pitkin. `Connected` kertoo, että
ainakin yksi yhteys toimii. Se ei takaa yhteyttä jokaiseen osallistujaan.

**Toteutettu lähdekoodissa.** Paron uusii osallistujahaun kahdesti
liittymisen jälkeen. Samaan aikaan aloittaneet ehtivät ilmoittaa itsensä
verkkoon. Toimivat yhteydet säilyvät ja lisähaut loppuvat huoneesta
poistuttaessa. [Korjaus](../lib/room.js) läpäisi paikalliset neljän ja
kahdeksan osallistujan kokeet. Kokeet eri verkoissa ovat vielä edessä.

**Hyväksymiskoe.** Avaa yksi huone ja liitä kolme muuta osallistujaa
yhtä aikaa. Kaikkien neljän pitää löytää kolme muuta osallistujaa ilman
käsin tehtyä hakua. Lähetä jokaiselta ääntä ja yksi viesti. Tarkista
jokaisessa vastaanottimessa erikseen kolme eri puhujaa mikseristä ja
kolme eri viestin lähettäjää. Yhden kuuntelijan testi ei havaitse
tulijoiden välisiä puuttuvia yhteyksiä.

- Paikallinen koe sisältyy tiedostoon [network-call.test.js](../test/network-call.test.js).
  Aja projektin juuressa `npm test`. Koe käyttää keinotekoista ääntä ja
  erillistä paikallista testiverkkoa.
- Ennen julkaisua toista koe eri verkoissa kuulokkeilla neljän ja
  kahdeksan hengen ryhmissä. Kokeile myös poistumista ja paluuta.
  Tarkista jokaiselta, ketkä hän kuulee ja kenen viestit saapuvat.

**Jatkoideat.** Näytä puuttuvat yhteydet, kun osallistujien tiedot voidaan
verrata keskenään. Erota pelkällä tekstillä liittynyt käyttäjä mykistetystä
puhujasta ja vältä tarpeetonta ääniliikennettä. Lisää `/doctor`-tarkistus
laitteille, koodekille ja yhteyksille sekä verkkotilastojen aikasarjat.

## 2. Alpha.9 – ääni ja laitteet (toteutettu)

| Toiminto           | Käyttö                                                                                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Äänitasot ja kesto | Osallistujalistassa näkyvät mikrofonin ja puhujien tasot. Kello käynnistyy ensimmäisestä yhteydestä ja nollautuu, kun käyttäjä jää yksin.                                                                                       |
| Mykistysvaroitus   | Jatkuva voimakas ääni mykistetyssä mikrofonissa näyttää paikallisen varoituksen. Mykistettyä ääntä ei lähetetä. Varoitus on pois käytöstä painalluksella toimivissa puhetiloissa.                                               |
| Mikseri            | Avaa **V** tai `/mixer`. Valitse puhuja nuolilla ja säädä tasoa välillä 0–200 %. **F** laskee muiden tasot 30 prosenttiin heidän omista asetuksistaan. Toinen painallus palauttaa tasot.                                        |
| Stereosijainti     | **Tab** tai `/radar` avaa sijaintisäädön. Käytä nuolia tai napsauta palkkia. **A** palauttaa automaattisen sijainnin. Säätö kuuluu stereokuulokkeissa.                                                                          |
| Puhenäppäin        | Windowsissa `/pttkey` vaihtaa näppäintä järjestyksessä F8, F7, F11, F12. Valitse sitten `/ptt` puhumiseen tai `/ptm` tilapäiseen mykistykseen. **M** tai **F9** mykistyksen aikana estää mikrofonin avautumisen vapautettaessa. |
| Ilmoitukset        | `/alerts` kytkee paikalliset liittymis- ja poistumisäänet päälle tai pois. Oletuksena ne ovat pois.                                                                                                                             |
| Laiteprofiilit     | **F5** avaa laitevalinnan. **P** kierrättää kolmea profiilia. **T** tallentaa ja ottaa valitun parin käyttöön.                                                                                                                  |
| Laitteen palautus  | Paron yrittää avata tallennetun laiteparin uudelleen mykistettynä. Jos nimi ja äänirajapinta eivät yksilöi molempia laitteita, valitse laitteet uudelleen painamalla **F5**.                                                    |

**Varmistus.** Automaattikokeet kattavat äänen sijoittelun, vaimennuksen,
mykistyksen, profiilit ja simuloidun laitekatkon. Tarkista vielä oikealla
USB-kuulokemikrofonilla irrotus, takaisin kytkentä ja mykistys sekä
pikanäppäimet toisen sovelluksen ollessa aktiivinen.

## 3. Alpha.10 – identiteetti ja yksityisviestit (katselmoitavana)

Ota tunniste käyttöön aulassa komennolla `/identity on`. Vertaa
`/who`-komennon näyttämää koko avainta kaverin kanssa toisessa kanavassa.
Tunniste ja `/history on` ovat vapaaehtoisia. Yksityisviestejä ei tallenneta.
Äänipuhelun aikana tavallinen chat on edelleen julkinen. [Käyttöohje](../tui/README.md#identity-and-private-messages).

- Vapaaehtoinen pysyvä paikallinen identiteetti, tunnisteen varmistus,
  kaverilista ja henkilökohtaiset ääniasetukset.
- Läsnäolo, poissaolotila, yksityispuhelut, `/dm` ja `/whisper`.
  Tarkista, että vain valittu vastaanottaja saa viestin tai äänen.
- Lainatut vastaukset, mainintailmoitukset, reaktiot, kirjoitusilmaisin,
  viestien muokkaus ja poisto sekä valinnainen paikallinen historia.

## 4. Alpha.11 – huoneet ja oikeudet (katselmoitavana)

Luo hallittu huone aulassa komennolla `/host`. Tavallinen F2-huone
toimii edelleen ilman omistajaa. Hallitussa huoneessa omistajan yhteys
vahvistaa jäsenyyden. Omistajan poistuessa muiden väliset yhteydet
lakkaavat välittämästä huoneen sisältöä, kun katkos havaitaan.
Uusi omistaja ei peri oikeuksia automaattisesti.

Käytä `/lock`, `/requests` ja `/approve nimi` pääsynhallintaan. `/ticket 15`
luo 15 minuutin kutsun. `/channel pelit/sininen` rajaa äänen kanavaan,
chat on yhteinen. `/counts` hakee suosikkien suuntaa antavat määrät
vertaisverkosta. [Kaikki komennot ja rajat](../tui/README.md#hosted-rooms).

- Suunnittele omistajan ja ylläpitäjien oikeuksien tarkistus vertaisverkossa.
  Määrittele myös, mitä tapahtuu omistajan poistuessa.
- Huoneen lukitus, hyväksyttävät liittymispyynnöt, vanhenevat kutsut,
  käyttäjän poistaminen ja esto.
- Puhekanavat, alahuoneet, suosikkien osallistujamäärät, tervetuloviesti,
  huoneen aihe ja kiinnitetyt viestit.

## 5. Beta.1 – tiedostot ja viimeistely (katselmoitavana)

**Toteutettu.** Lähetä enintään 4 MiB:n tiedosto komennolla
`/send nimi absoluuttinen-polku`. Vastaanottaja näkee tiedoston nimen,
koon ja hyväksymistunnuksen. Siirto alkaa komennolla `/accept tunnus`.
Komento `/decline tunnus` hylkää tarjouksen. Paron vertaa SHA-256-tiivisteitä
ja tallentaa tiedoston satunnaisella nimellä hakemistoon `~/.paron/downloads`.
Ohjelma ei avaa vastaanotettuja tiedostoja.

Valitse viesti näppäimellä **B** ja esikatsele HTTPS-linkki painamalla **O**.
Toinen painallus avaa linkin. Kokeile lisäksi komentoja `/code`, `/poll`,
`/vote`, `/results`, `/ready`, `/timer`, `/avatars` ja `/speakers`. Asetuksiin
tulivat Aurora ja Ember. [Käyttöohje ja esimerkit](../tui/README.md#files-and-group-tools).

**Yhteyksien seuranta.** `/doctor` näyttää äänilaitteiston tilan, jonopudotukset
ja yhteydet. Hallitun huoneen jäsenluettelo mahdollistaa puuttuvien yhteyksien
laskemisen. Tavalliselle huoneelle näytetään vain todettu yhteysmäärä.
`/network` näyttää viiveen ja sen vaihtelun aikasarjat. Tekstikäyttäjä
näkyy erikseen ja uusi asiakas jättää äänipaketit lähettämättä hänelle.

### Työpöytäominaisuuksien arvio

| Ehdotus               | Suositus ja kokeen hyväksymisehto                                                                                                                                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Työpöytäilmoitukset   | Kokeile seuraavaksi vapaaehtoisia maininta- ja puheluilmoituksia. Lukitusnäytöllä ei saa näkyä viestiä tai kutsua. Yhdistä peräkkäiset ilmoitukset.                                                                                                             |
| Ilmaisinalue          | Windowsin käynnistin ja terminaali ovat erillisiä prosesseja. Toteutus tarvitsee hallitun paluun samaan istuntoon, näkyvän mikrofonitilan ja varman sulkemisen. Testaa ensin pelin rinnalla `/speakers`.                                                        |
| Paikallinen tekstitys | Vertaa paikallisen suomenkielisen puheentunnistuksen viivettä ja prosessorikuormaa samalla näytteellä ennen mallin valintaa. Käynnistä vain pyynnöstä. Älä säilytä tekstiä oletuksena.                                                                          |
| Tallennus             | Edellytä jokaista osallistujaa koskevaa hyväksyntää ja kaikille jatkuvasti näkyvää merkkiä. Pysäytä, jos joku peruu luvan, yhteys katkeaa tai kokoonpano vaihtuu. Epätäydellinen osallistujalista estää luotettavan suostumusmenettelyn tavallisessa huoneessa. |

Nämä neljä kohtaa ovat suunnitteluarvioita. Katselmoitava versio ei
käynnistä tallennusta, puheentunnistusta eikä työpöydän taustapalvelua.

### Paikallinen kuormituskoe

Aja `npm run test:soak -- 120`. Neljä asiakasta lähettää samassa
prosessissa synteettistä ääntä kaikkiin 12 suuntaan. Kumpikin koe kestää
120 sekuntia. Mittaus alkaa valmiin 20 ms:n PCM-kehyksen syötöstä ja
päättyy vastaanottimen mikseriin. Mukana ovat Opus ja paikalliset
verkkoyhteydet. Mikrofonin, kuulokkeiden ja fyysisen verkon viive jää
mittauksen ulkopuolelle.

| Koe                              |  Mediaani |       P95 | Yli 40 ms:n kehysvälit | Jonopudotukset |     CPU | RSS-huippu |
| -------------------------------- | --------: | --------: | ---------------------: | -------------: | ------: | ---------: |
| Paikallinen verkko               | 105,06 ms | 118,79 ms |                     81 |            132 | 11,41 % |  93,74 MiB |
| Lisäviive 35–47 ms ja 1 % poisto |  74,49 ms |  95,75 ms |                    402 |              0 |  7,80 % |  97,54 MiB |

Ensimmäisellä kierroksella mikserit käsittelivät 71 868 kehystä
72 000:sta. Toisella kierroksella koe poisti 720 kehystä kuljetuksen jälkeen
ennen purkua. Loput 71 280 päätyivät mikseriin. Koe ei siis mittaa
verkkopaketin korjauksen tehoa. Pisin kehysväli oli 68,79 ms ja
71,70 ms. Kehysvälit eivät kerro suoraan kuultavien katkosten määrää.

Ajot jakavat prosessin ja koneella oli muutakin kuormaa. Ensimmäisen
ajon jonopudotukset ja suurempi mediaani vaativat jatkomittausta.
Vertaa ajastimella tahdistettua mikseriä laitekellolla toimivaan toistoon
ennen viivepäätelmiä. Testaa erikseen eri verkkojen väliset puhelut,
mikrofonista kuulokkeisiin kulkeva ääni sekä USB-palautus puhtailla
Windows 10- ja 11-asennuksilla.

### Alkuperäiset tavoitteet

- Suora tiedostonsiirto vastaanottajan hyväksynnällä, avattavat linkit
  ja värilliset koodilohkot.
- Kokeile äänestyksiä, valmiustarkistusta, yhteistä ajastinta, teemoja,
  pieniä käyttäjäkuvia ja pelin rinnalle sopivaa puhujanäkymää.
- Arvioi työpöytäilmoitukset, ilmaisinalueelle pienentäminen, paikallinen
  tekstitys ja osallistujien hyväksymä, kaikille näkyvä tallennus.
- Aja pitkät puhelut eri verkoissa. Mittaa äänen kokonaisviive, katkot,
  prosessorikuorma ja muistinkäyttö. Tarkista myös käynnistys ja laitteiden
  palautuminen puhtailla Windows-asennuksilla.

Tekniset kokeet ja jakelun jatkosuunnitelmat ovat [kehityssuunnitelmassa](../ROADMAP.md).
