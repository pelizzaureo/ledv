# 🛣️ Longa Estrada da Vida — LEDV

<img src="assets/logo/A-escudo-horizontal.png" alt="Longa Estrada da Vida" width="420">

Aplicação para marcar no mapa as rodovias por onde você já passou e acompanhar a cobertura **por quilômetro**, com dashboard, estatísticas, conquistas, cards para compartilhar e a aba **Turma** (ranking e mapas de até ~20 amigos com login Google). Antes se chamava *Estradas que Já Percorri*; as marcações e os backups antigos continuam valendo.

**Turma (opcional):** publicada no GitHub Pages e ligada a um projeto Firebase gratuito (login Google + Firestore). Sem essa configuração, o app funciona sozinho no navegador, como sempre. Veja `js/firebase-config.js` e `firestore.rules`.

**Versão 2 — Região Sul:** Paraná, Santa Catarina e Rio Grande do Sul, com **todas as rodovias federais e estaduais**: 628 rodovias (53 federais e 575 estaduais), 4.983 trechos e **44.239 km** de rede física.

| Estado | Federais | Estaduais | Rede física (sem duplicar) |
|---|---:|---:|---:|
| Paraná | 16 · 4.848 km | 213 · 13.599 km | 17.114 km |
| Santa Catarina | 17 · 2.874 km | 80 · 6.462 km | 8.895 km |
| Rio Grande do Sul | 20 · 6.925 km | 282 · 12.885 km | 18.230 km |

A soma por rodovia é maior que a rede física porque um trecho compartilhado (ex.: BR-277 e BR-376 entre Curitiba e Balsa Nova) conta em cada rodovia, mas uma vez só no total.

> 📘 **Guia de uso passo a passo:** [`COMO-USAR.md`](COMO-USAR.md)
>
> **Como abrir:** dê dois cliques em `index.html` (uso individual, offline) ou use o endereço do GitHub Pages (necessário para a aba Turma). O progresso fica salvo automaticamente no navegador (localStorage) e, com login, também na conta da turma.

---

## 1. Arquitetura recomendada e justificativa

| Opção | Prós | Contras |
|---|---|---|
| **GeoJSON puro** | Formato aberto e padrão (RFC 7946), legível, versionável, sem dependências | É só dado e não desenha nada: projeção, zoom/pan, clique, rótulos e mapa base teriam de ser escritos do zero |
| **Mapbox GL JS** | WebGL, vector tiles, desempenho altíssimo, estilos bonitos | Exige token/conta e é cobrado por carregamento (v2+); ~1 MB de JS; estilos, glyphs e sprites precisam de HTTP, então **não roda bem em `file://`**; offline é complexo |
| **Leaflet + GeoJSON** ✅ | ~42 KB, licença BSD, **roda em `file://`**, renderizador Canvas com clique nativo em milhares de linhas, tiles online opcionais, ecossistema enorme | Sem WebGL (limite prático de dezenas de milhares de linhas, bem acima do necessário); o mapa base offline precisa de camada própria |
| **SVG customizado** | Controle visual total, animações e exportação fáceis | Um nó DOM por trecho trava com mais de 2.000 segmentos no zoom/pan; projeção, zoom e clique feitos à mão; escala mal |

**Escolha: Leaflet + GeoJSON**, porque atende aos cinco critérios (offline, gratuito, leve, escalável e fácil de manter). As decisões que fazem a diferença:

1. **Renderizador Canvas** (`preferCanvas`): todos os trechos são desenhados em um único `<canvas>`, então milhares de trechos continuam leves (números na seção 7).
2. **Dados em `.js`, não em `.json`.** O Chrome e o Edge bloqueiam `fetch()` de arquivos locais (`file://`) por CORS, e `<script>` funciona. Cada arquivo de dados chama `EQP.registerState({...GeoJSON...})`. O `roads.json` continua como fonte canônica e legível.
3. **Lazy loading por estado.** O `data/manifest.js` lista as UFs, e o pacote de cada estado só é injetado quando o estado é ativado. As divisas municipais carregam depois do primeiro desenho (`requestIdleCallback`).
4. **Trechos de ~10 km alinhados aos marcos oficiais de km do DNIT** (BR-277 km 120–130). Os IDs são estáveis (`BR-277/PR/120`), então o progresso sobrevive a atualizações dos dados.
5. **Rede física sem duplicidade.** Onde duas BRs coincidem (BR-277 e BR-376 entre Curitiba e Balsa Nova, por exemplo), existe **um único trecho** que pertence às duas. Ele conta uma vez no total geral e uma vez em cada rodovia.
6. **O localStorage guarda só o que é seu:** IDs marcados + data, conquistas e preferências. Com milhares de marcações, ocupa poucas dezenas de KB.
7. **Mapa base vetorial offline** (contornos das UFs e divisas municipais do IBGE), com CARTO ou OpenStreetMap como opção quando houver internet.
8. **Rótulos por zoom com anti-colisão.** Cidades e placas ficam numa única camada que, a cada movimento do mapa, posiciona os rótulos por prioridade e omite os que se sobrepõem. De longe aparecem as capitais, as grandes cidades e as placas federais; ao aproximar entram as cidades menores (até as 1.191 sedes municipais do Sul) e as placas estaduais.
9. **Federais oficiais + traçado real.** A quilometragem e os IDs vêm do SNV/DNIT; o desenho de cada trecho é "encaixado" no traçado da BR no OpenStreetMap, para as curvas baterem com o mapa. As **estaduais** vêm do OpenStreetMap (todas as vias com ref PR, PRC, SC, ERS, RSC, VRS…), com pistas duplas unificadas e ramais mantidos.

---

## 2. Estrutura de pastas

```
LEDV/
├── index.html                  interface (estrutura + sprite de ícones SVG)
├── styles.css                  design system (tema escuro/claro, responsivo)
├── script.js                   inicialização: liga os módulos
├── manifest.webmanifest        instalação na tela inicial (PWA)
├── firestore.rules             regras da Turma: lista de e-mails convidados
├── roads.json                  MODELO CANÔNICO (Fase 1: Paraná) — GeoJSON
├── README.md                   documentação técnica
├── COMO-USAR.md                guia de uso para o dia a dia
├── js/
│   ├── core.js                 núcleo: registro de dados, eventos, utilitários
│   ├── store.js                PERSISTÊNCIA: localStorage, desfazer, backup
│   ├── data.js                 DADOS: manifesto, lazy loading, índices em memória
│   ├── stats.js                ESTATÍSTICAS e CONQUISTAS (tudo por km)
│   ├── map.js                  MAPA: Leaflet/Canvas, modo "Já Passei Aqui", intervalos
│   ├── share.js                CARD PNG (Story, Quadrado, LinkedIn), desenhado em canvas
│   ├── osm.js                  IMPORTADOR de estaduais (OpenStreetMap/Overpass)
│   ├── ui.js                   INTERFACE: painel, telas, toasts, modais
│   ├── turma.js                TURMA: login Google, sincronização, ranking, mapas dos amigos
│   └── firebase-config.js      configuração do projeto Firebase (vazia = sem turma)
├── data/
│   ├── manifest.js             lista de estados disponíveis
│   ├── base/brasil-ufs.js      contorno das 27 UFs (mapa offline)
│   └── states/
│       ├── PR.js  PR-base.js   Paraná: federais + estaduais + cidades | divisas municipais
│       ├── SC.js  SC-base.js   Santa Catarina
│       └── RS.js  RS-base.js   Rio Grande do Sul
├── assets/
│   ├── icons/                  favicon e ícones do app (192, 512, Apple)
│   ├── logo/                   logos do LEDV: A (escudo), B (emblema), C (marco de km)
│   └── vendor/                 Leaflet 1.9.4 e Firebase 13.4 (compat), locais
├── tools/
│   ├── coletar-dados-sul.html  baixa do OpenStreetMap as vias e cidades do Sul (no navegador)
│   ├── gerar_dados.py          gera roads.json e data/states/*.js (SNV + IBGE + OSM)
│   ├── rede_osm.py             processamento do OSM: eixos, pistas duplas, coincidências
│   └── gerar_arquivo_unico.py  gera dist/LEDV.html (tudo em 1 arquivo)
└── dist/
    └── LEDV.html               versão em arquivo único (opcional, ~5 MB, sem a Turma)
```

> **Arquivo único:** `dist/LEDV.html` traz CSS, JS, Leaflet e todos os estados embutidos. É útil para levar no pendrive ou no OneDrive. A pasta completa continua sendo a versão "fonte", mais fácil de manter.

---

## 3. Modelo de dados

### `roads.json` (e `data/states/<UF>.js`)

```json
{
  "formato": "eqp-estado/1",
  "uf": "PR", "nome": "Paraná", "gentilico": "Paranaense",
  "versao": "SNV 202610A",
  "cidades": [{ "nome": "Curitiba", "lat": -25.4284, "lon": -49.2733, "nivel": 1 }],
  "rodovias": [
    {
      "id": "BR-277_PR",
      "nome": "BR-277",
      "estado": "PR",
      "tipo": "federal",
      "extensaoKm": 741,
      "descricao": "Paranaguá → Foz do Iguaçu",
      "apelido": "Do porto de Paranaguá às Cataratas",
      "monitoradaPadrao": true,
      "segmentos": ["BR-277/PR/0", "BR-277/PR/10", "BR-277/PR/20", "…"]
    }
  ],
  "trechos": {
    "type": "FeatureCollection",
    "features": [
      {
        "type": "Feature", "id": "BR-277/PR/120",
        "properties": {
          "id": "BR-277/PR/120", "dono": "BR-277_PR", "rodovias": ["BR-277_PR", "BR-376_PR"],
          "kmInicio": 120, "kmFim": 130, "extensaoKm": 10, "municipios": ["Campo Largo"]
        },
        "geometry": { "type": "LineString", "coordinates": [[-49.47953, -25.44721], "…"] }
      }
    ]
  }
}
```

- `id` da rodovia é `<nome>_<UF>`, porque a mesma BR existe em vários estados.
- Trechos vindos do OSM têm `"origem": "osm"` e `"kmAproximado": true` (km medido na geometria). Os IDs das estaduais seguem o mesmo padrão: `PR-445/PR/120`.
- `cidades` traz todas as sedes municipais com população (`pop`) e faixa de zoom (`tier` 0–5).
- `temEstaduais: true` indica pacote completo; `aliases` (opcional) mapeia IDs antigos para novos quando uma atualização de dados muda algum trecho — o app transfere as marcações sozinho.
- `segmentos` lista, **em ordem**, os IDs dos trechos. Trechos coincidentes aparecem em mais de uma rodovia.
- `monitoradaPadrao`: na v2 todas as rodovias vêm monitoradas (100%). Você pode desligar qualquer uma em "Monitorar esta rodovia"; ela passa a aparecer pontilhada e sai do cálculo.

### localStorage (`eqp.v1`)

```json
{
  "v": 1,
  "marks":   { "BR-277/PR/120": 1763913600000 },
  "ach":     { "estradeiro": 1763913600000 },
  "monitor": { "BR-373_PR": true },
  "states":  { "SC": true },
  "settings": { "theme": "dark", "basemap": "offline", "showUnmonitored": true }
}
```

Estaduais importadas do OSM ficam em `eqp.osm.<UF>` (chave separada).

---

## 4. Como a cobertura é calculada

- **Total monitorado** = soma dos km de todos os trechos que pertencem a pelo menos uma rodovia monitorada (trecho compartilhado conta **uma vez**).
- **Total percorrido** = soma dos km desses trechos que estão marcados.
- **Cobertura** = percorrido ÷ monitorado. Nunca é calculada pela quantidade de rodovias.
- **Por rodovia** = km marcados da rodovia ÷ extensão da rodovia.
- **Rodovia completa** = todos os seus trechos marcados. A data de conclusão é a do último trecho marcado.

O exemplo do enunciado (732 + 500 + 100 = 1.332 de 1.817 km) dá **73,3%**, exatamente como o app calcula.

---

## 5. Usando o app

| Ação | Como |
|---|---|
| Marcar trechos | Botão **Já Passei Aqui** (ou tecla `J`), depois clique ou **arraste** sobre as estradas. Arrastar fora das estradas move o mapa. |
| Desmarcar | No modo Já Passei Aqui, clique ou arraste sobre um trecho verde. |
| Desfazer | `Ctrl+Z` ou botão Desfazer. Uma pincelada inteira volta de uma vez. |
| Ver uma rodovia | Clique nela (fora do modo) ou busque por "BR-277". |
| Marcar a rodovia toda | Painel → **Marcar Rodovia Completa** |
| Marcar um intervalo | Painel → **Adicionar Trecho** → clique no trecho inicial e depois no final (no mapa ou na barra linear) |
| Remover um intervalo | Painel → **Remover Trecho** (mesmo fluxo) |
| Limpar a rodovia | Painel → **Limpar Rodovia** (pede confirmação e pode ser desfeito) |
| Barra linear | No painel, cada bloco é um trecho de ~10 km. Clique ou arraste para marcar. |
| Tirar a seleção de uma rodovia | Clique numa área vazia do mapa, no **✕** do painel ou tecle `Esc`. Depois de **Adicionar/Remover Trecho**, o destaque sai sozinho. O botão 👁 do painel liga/desliga o destaque. |
| Ver mais cidades e placas | Aproxime o mapa: as cidades menores e as placas das estaduais aparecem conforme o zoom. |
| Sair de um modo | `Esc` |

---

## 6. Guia: atualizar os dados ou incluir novos estados

### A) Ligar e desligar estados
Em **Exportar & Dados → Estados**, cada estado (PR, SC, RS) tem uma chave. Desligar só esconde: as marcações continuam guardadas.

### B) Atualizar os dados do Sul (ex.: uma vez por ano)
1. Abra `tools/coletar-dados-sul.html` no navegador e clique em **Baixar tudo**. Ele consulta a Overpass API (OpenStreetMap) e salva `osm-sul-PR.json.gz`, `osm-sul-SC.json.gz` e `osm-sul-RS.json.gz`.
2. Copie os três arquivos para `tools/fontes/`.
3. Rode:
   ```bash
   pip install shapely networkx scipy numpy
   python tools/gerar_dados.py
   ```
O script também baixa sozinho as fontes do DNIT/IBGE e as sedes municipais. Ele compara com a versão anterior dos dados e grava `aliases` para os trechos que mudaram, então **o seu progresso é preservado**.

### C) Um estado novo (ex.: São Paulo)
1. Em `tools/gerar_dados.py`, acrescente o estado a `ESTADOS`, `UF_COD` e `ARTIGO`; em `tools/rede_osm.py`, os prefixos das estaduais em `PREFIXOS` (ex.: `"SP": {"SP", "SPA", "SPI"}`).
2. No coletor (`coletar-dados-sul.html`), inclua a UF na lista `STATES` e o prefixo na expressão da consulta.
3. Rode o gerador. Ele cria `data/states/SP.js` + `SP-base.js` e atualiza o `manifest.js`. Nenhuma linha do app muda: conquistas, estatísticas e filtros do novo estado aparecem sozinhos.

### D) Dados próprios (GeoJSON qualquer)
Qualquer arquivo no formato da seção 3 funciona. Basta envolvê-lo em `EQP.registerState( … );`, salvar como `data/states/XX.js` e acrescentar uma entrada no `manifest.js`.

---

## 6.1 Histórico preservado entre versões

O progresso fica no localStorage com a chave `eqp.v1`, que não muda entre versões. Ao abrir uma versão nova no mesmo navegador:
- **Federais:** os IDs (`BR-277/PR/120`) seguem os marcos oficiais de km e não mudam, então as marcações continuam valendo.
- **Estaduais importadas na v1** (pelo importador do navegador): o app encontra os trechos estaduais novos no mesmo lugar e transfere as marcações, com as datas originais. Em seguida, apaga a cópia antiga. Um aviso "Seu histórico foi mantido" informa quantos trechos foram transferidos.
- **Atualizações futuras de dados:** usam o mapa `aliases` gerado pelo script.

Por segurança, exporte um backup (**Exportar JSON**) antes de trocar de versão. Se trocar de navegador ou computador, importe o backup na versão nova.

---

## 7. Desempenho medido

| Cenário | Trechos | Recalcular estatísticas | Restilizar mapa | Reconstruir camadas | Abertura |
|---|---:|---:|---:|---:|---:|
| Região Sul (PR + SC + RS) | 4.983 | 1–5 ms | ~8 ms | ~95 ms | ~1,3 s |

Medido no Chromium, abrindo direto do disco. O recálculo completo é tão barato que não há cache incremental, o que elimina uma classe inteira de bugs. Os dados somam ~4,7 MB (PR 1,7 · SC 1,1 · RS 1,8) e carregam só os estados ligados.

---

## 8. Fontes e licenças

- **Rodovias federais:** DNIT, Sistema Nacional de Viação (marcos de km, eixo principal construído, versão 202610A), via cópia versionada do projeto [Sabiá](https://github.com/murkiriel/sabia).
- **Limites e municípios:** IBGE (malha municipal e cadastro de municípios).
- **Estaduais e traçado fino das BRs:** © colaboradores do OpenStreetMap, licença ODbL (via Overpass API).
- **Sedes municipais:** [kelvins/municipios-brasileiros](https://github.com/kelvins/municipios-brasileiros) (coordenadas das sedes, base IBGE); população: OpenStreetMap.
- **Leaflet 1.9.4:** licença BSD-2 (`assets/vendor/leaflet/LICENSE`).
- **Mapas online opcionais:** CARTO (uso pessoal e não comercial) e OpenStreetMap.

### Limitações conhecidas
- Trechos federais que o encaixe no OSM não validou (raros) mantêm o desenho do SNV, com 1 ponto por km.
- Nas estaduais, os km são aproximados (medidos na geometria) e a numeração segue o que está cadastrado no OpenStreetMap.
- Rodovias municipais e estradas vicinais sem numeração estadual ou federal não entram.
- O localStorage é por navegador e por computador. Faça backups em **Exportar JSON**.

---

## 9. Roadmap — próximas versões

1. **Heatmap de utilização:** intensidade por número de passagens (marcar o mesmo trecho várias vezes).
2. **Histórico anual:** km e trechos novos por ano, com gráfico de barras.
3. **Meta de quilômetros:** "conhecer 5.000 km em 2027", com barra e previsão de conclusão.
4. **Linha do tempo de viagens:** agrupar marcações em viagens com nome, data e foto.
5. **Upload GPX:** importar o rastro do celular ou GPS e marcar os trechos a menos de 100 m da trilha.
6. **Integração OpenStreetMap ampliada:** municipais e vicinais, e atualização periódica do traçado.
7. **Importação do Google Maps Timeline** (Takeout, `Records.json`): converte o histórico de localização em trechos percorridos.
8. **Comparativo entre estados:** radar ou ranking de cobertura por UF e por região.
9. **Badges de regiões concluídas:** Litoral, Campos Gerais, Norte Pioneiro, Oeste, Sudoeste.
10. **Ranking pessoal por ano:** a rodovia "do ano" e recordes (maior viagem, mais trechos em um dia).
11. **Extras:** PWA instalável no celular, sincronização por arquivo no OneDrive, modo "próximos alvos" (trechos não percorridos mais perto de você) e agregação nacional por BR (BR-116 de ponta a ponta).
