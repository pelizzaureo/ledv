# 🛣️ Longa Estrada da Vida (LEDV) — Guia de uso

Este guia mostra, passo a passo, como usar o app no dia a dia. A versão 2 cobre a **Região Sul** (Paraná, Santa Catarina e Rio Grande do Sul) com **todas as rodovias federais e estaduais**. Para detalhes técnicos (arquitetura, dados, como gerar novos estados), veja o `README.md`.

---

## 1. Primeiros passos

### Abrir o app
1. **Extraia o ZIP inteiro** para uma pasta fixa do seu computador (ex.: `Documentos\LEDV`).
   Não abra o app de dentro do ZIP: ele precisa das pastas `js`, `data` e `assets` ao lado do `index.html`.
2. Dê dois cliques em **`index.html`**. Ele abre no seu navegador (Edge, Chrome ou Firefox).
3. Pronto. Não precisa de internet, login nem instalação.

> 💡 **Dica:** crie um atalho do `index.html` na área de trabalho ou adicione-o aos favoritos do navegador.

### Onde fica salvo o meu progresso?
Tudo é salvo **automaticamente, na hora**, dentro do próprio navegador. O selo **● Salvo**, no canto superior direito, confirma o salvamento.
Como o progresso fica no navegador, **use sempre o mesmo navegador** e **abra sempre o mesmo `index.html`**. Se for trocar de computador ou de navegador, leve um backup (seção 9).

### Vindo da versão anterior? Seu histórico continua
1. **Antes de trocar**, abra a versão antiga e faça um backup: **Exportar → Exportar JSON → Baixar backup**.
2. Extraia a versão nova **por cima da pasta antiga** (ou no mesmo lugar) e abra o `index.html` **no mesmo navegador**.
3. Pronto: as marcações reaparecem sozinhas. Se você tinha importado estaduais pelo navegador na versão anterior, o app transfere essas marcações para as estaduais novas (com as datas originais) e avisa "Seu histórico foi mantido".
4. Se algo não aparecer (por exemplo, porque abriu em outro navegador), vá em **Exportar → Importar JSON** e escolha o backup do passo 1 com **Substituir tudo**.

---

## 2. Conhecendo a tela do mapa

| Elemento | Para que serve |
|---|---|
| **Resumo** (canto superior esquerdo) | Sua cobertura geral em % e os km percorridos do total monitorado |
| **🔍 Buscar rodovia** | Digite "277", "BR-376" ou a cidade de início/fim (ex.: "Foz") e tecle Enter |
| **≋ Camadas** | Troca o mapa de fundo e liga/desliga placas, cidades e divisas municipais |
| **⛶ Enquadrar** | Volta a mostrar o estado inteiro |
| **Já Passei Aqui** (botão verde) | Liga o modo de marcar trechos |
| **Painel lateral** | Lista de rodovias ou detalhes da rodovia escolhida |
| **Legenda** | Verde = percorrido · cinza = não percorrido · pontilhado = rodovia não monitorada |
| **Cidades e placas** | Mudam com o zoom: de longe, capitais, grandes cidades e placas das BRs; ao aproximar, aparecem as cidades menores e as placas das estaduais (contorno azul). Os nomes nunca se sobrepõem: o app mostra os mais importantes primeiro. |

**Navegar no mapa:** arraste para mover, use a roda do mouse (ou `+` / `−`) para aproximar. Ao passar o mouse sobre uma estrada aparece um balão com a rodovia, o km, o município e a data em que você marcou aquele trecho.

---

## 3. Marcando as estradas por onde você passou

### Modo "Já Passei Aqui" (o jeito mais rápido)
1. Clique em **🖌 Já Passei Aqui** (ou tecle **J**). A borda do mapa fica laranja.
2. **Clique** em uma estrada para marcar aquele trecho de ~10 km. Ele fica **verde**.
3. Ou **segure e arraste** ao longo da estrada, como um pincel, para marcar vários trechos de uma vez.
4. Para **desmarcar**, clique ou arraste sobre um trecho verde.
5. Quando terminar, clique em **Concluir** (o mesmo botão) ou tecle **Esc**.

**Como o pincel decide marcar ou desmarcar:** vale o primeiro trecho que você toca. Se começar num trecho cinza, a pincelada inteira **marca**; se começar num verde, a pincelada inteira **desmarca**.

> 💡 **Dicas**
> - Aproxime o mapa antes de marcar: com zoom maior fica mais fácil acertar o trecho certo.
> - Arrastar **fora** das estradas continua movendo o mapa, mesmo com o modo ligado.
> - Errou? **Ctrl+Z** ou o botão **Desfazer** volta a última pincelada inteira.

### Pela barra da rodovia (precisão total)
Ao abrir uma rodovia no painel aparece uma **barra horizontal**: cada bloco é um trecho de ~10 km, na ordem da estrada (ex.: de Paranaguá a Foz do Iguaçu).
- Clique em um bloco para marcar/desmarcar.
- Arraste sobre vários blocos para marcar em sequência.
- Passe o mouse para ver o km e o município de cada bloco.

### Pela lista de trechos
No painel da rodovia, abra **Trechos (x/y marcados)**. Cada linha tem uma caixinha para marcar e mostra o km e o município. Clicar no nome do trecho leva o mapa até ele.

---

## 4. O painel da rodovia

Clique em qualquer estrada (com o modo Já Passei Aqui desligado) ou em um item da lista. O painel mostra:

- **Nome, apelido e estado** (ex.: BR-277 · Do porto de Paranaguá às Cataratas · Paraná)
- **Extensão, Percorrido e Cobertura** com o anel de progresso
- **🏁 Rodovia completa em dd/mm/aaaa**, quando você termina todos os trechos

E os botões:

| Botão | O que faz |
|---|---|
| **Marcar Rodovia Completa** | Marca todos os trechos da rodovia de uma vez |
| **Adicionar Trecho** | Marca um intervalo: clique no **trecho inicial** e depois no **trecho final** (no mapa ou na barra). Tudo entre os dois fica verde. |
| **Remover Trecho** | Mesmo fluxo, mas desmarca o intervalo |
| **Limpar Rodovia** | Desmarca a rodovia inteira (pede confirmação e pode ser desfeito) |
| **Monitorar esta rodovia** | Liga/desliga a rodovia na sua cobertura geral |

Durante **Adicionar/Remover Trecho**, o intervalo escolhido fica destacado no mapa e na barra antes de você clicar no trecho final. Para desistir, clique em **Cancelar** ou tecle **Esc**.

### Tirar a seleção (limpar o destaque)
A rodovia escolhida fica destacada em amarelo e as demais ficam mais apagadas. Para voltar ao mapa limpo:
- clique numa **área vazia do mapa**; ou
- clique no **✕** no topo do painel (ou em **‹ Rodovias**); ou
- tecle **Esc**.

Depois de **Adicionar Trecho** ou **Remover Trecho**, o destaque sai sozinho para você ver o resultado; o painel continua mostrando a rodovia. O botão **👁** do painel liga e desliga o destaque quando quiser.

### Rodovias "monitoradas"
A cobertura geral considera as rodovias **monitoradas**. Na versão 2, **todas** começam monitoradas (federais e estaduais dos três estados).
- Para tirar uma do cálculo, abra a rodovia e desligue **Monitorar esta rodovia**. Ela passa a aparecer **pontilhada**.
- Se você marcar um trecho de uma rodovia não monitorada, ela volta a ser monitorada automaticamente (o app avisa).
- No painel, os filtros **Monitoradas / Todas**, **Federais / Estaduais** e **PR / SC / RS** organizam a lista. Ela mostra 60 rodovias por vez; use **Mostrar mais** ou a busca.

### Trechos compartilhados
Algumas estradas são **a mesma pista para duas rodovias** (ex.: BR-277 e BR-376 entre Curitiba e Balsa Nova). Ao marcar esse trecho, ele conta para as duas rodovias, mas **só uma vez** no total geral. O balão do mapa avisa "Coincide com BR-…".

---

## 5. Dashboard

Resumo do seu progresso:

- **Anel de cobertura geral**, nível e título atual
- **Indicadores:** Total monitorado · Total percorrido · Total restante · Cobertura geral · Rodovias · Rodovias completadas · Trechos registrados
- **Progresso por rodovia:** barras ordenadas da mais completa para a menos completa (clique para abrir no mapa)
- **Atividade recente:** o que você marcou e quando
- **Próximas conquistas:** as que estão mais perto de serem desbloqueadas

> A cobertura é sempre calculada por **quilômetro**, nunca pela quantidade de rodovias.

---

## 6. Estatísticas

- **Cobertura por estado:** km monitorados, percorridos e % de cada estado ativo. Estados ainda desligados aparecem com o botão **Ativar**.
- **Ranking de rodovias:** 🥇🥈🥉 das mais percorridas (em %).
- **Rodovias completadas:** nome, extensão e **data de conclusão**.
- **Todas as rodovias:** tabela completa. Clique no título de uma coluna para ordenar, use o filtro de texto e de tipo, ligue/desligue o monitoramento e use o ícone de mapa para ir até a rodovia.

---

## 7. Conquistas e Meu Progresso

### Conquistas
Conquistas desbloqueiam sozinhas enquanto você marca trechos, com um aviso animado na tela. Cada uma vale pontos (**G**):

| Nível | Pontos | Exemplos |
|---|---:|---|
| Bronze | 10 G | 🚗 Primeira Viagem (100 km) · 🏁 Linha de Chegada (1ª rodovia completa) |
| Prata | 25 G | 🚚 Estradeiro (1.000 km) · 🖌️ Mão no Pincel (100 trechos) |
| Ouro | 50 G | 🏆 Explorador Paranaense (50% do PR) · 🌊 Do Mar às Cataratas (BR-277 completa) |
| Platina | 100 G | 👑 Mestre do Paraná (90% do PR) · 🔺 Anel de Integração (BR-277, 369 e 376) · 🏔️ Mestre do Sul (90% da região) |

Também há conquistas por estado (Explorador Catarinense, Mestre do Rio Grande do Sul…), da região (Desbravador do Sul, Rota do Sul) e de rodovias famosas (Serra do Rio do Rastro, Rota do Sol, BR-116 de Ponta a Ponta).

As bloqueadas mostram uma barra com quanto falta. Ao ativar outro estado, as conquistas dele aparecem automaticamente.

### Nível e título
- O **nível** sobe com os km percorridos (o app mostra quantos km faltam para o próximo).
- O **título** depende da sua cobertura: Recém-Habilitado → Viajante (1%) → Estradeiro (10%) → Explorador Rodoviário (25%) → Desbravador (50%) → Lenda das Estradas (75%) → **Mestre do Asfalto (90%)**.

### Compartilhar seu card
Na aba **Meu Progresso**:
1. Escolha o formato:
   - **Story 9:16:** Instagram Stories e status do WhatsApp
   - **Quadrado 1:1:** WhatsApp e feed do Instagram
   - **Paisagem:** LinkedIn (1200×627)
2. Confira a prévia (mapa, cobertura, km, rodovias concluídas e ranking).
3. Clique em **Baixar Card**. O PNG vai para a sua pasta de Downloads.

Em navegadores compatíveis (principalmente no celular) aparece também o botão **Compartilhar**, que abre o menu de compartilhamento do sistema (WhatsApp, Instagram etc.).

---

## 8. Turma: ranking e mapa dos amigos

A aba **Turma** junta até uns 20 amigos. Ela só funciona pelo **endereço do site** (GitHub Pages), não abrindo o arquivo direto do computador.

1. Abra o link do LEDV no **Chrome** ou no **Safari** (se o link abrir dentro do Instagram ou do Facebook, use "Abrir no navegador").
2. Toque em **Turma** → **Entrar com Google** e escolha a conta que foi convidada.
3. Pronto: suas marcações sobem para a conta e aparecem no ranking. Se você já usava o app, nada se perde; as marcações de outros aparelhos também são somadas.

| Na aba Turma | O que faz |
|---|---|
| **Ranking** | Ordena por quilômetros, % do Sul, rodovias concluídas ou conquistas |
| **Ver mapa** | Mostra no mapa as rotas daquele amigo, na cor dele |
| **Mapa da turma** | Pinta cada trecho pela quantidade de amigos que já passaram (amarelo = 1, vermelho = 8 ou mais) |
| **Voltar ao meu mapa** | Botão no aviso azul do mapa; volta às suas marcações (Esc também funciona) |

- Ao marcar, a sincronização é automática (alguns segundos depois).
- **"Seu e-mail ainda não está na lista"**: mande o e-mail para quem administra o LEDV incluir nas regras.
- Em computador compartilhado, use uma janela anônima: ao entrar, as marcações daquele navegador vão para a conta.

---

## 9. Backup, restauração e reset (aba Exportar)

> ⚠️ **Faça backup de vez em quando.** Limpar os dados de navegação ou trocar de navegador apaga o progresso salvo nele.

| Ação | Como |
|---|---|
| **Fazer backup** | **Exportar JSON → Baixar backup**. Salva um arquivo `estradas-backup-AAAA-MM-DD_HHMM.json`. Guarde no OneDrive, por exemplo. |
| **Restaurar** | **Importar JSON → Escolher arquivo…** e escolha:<br>• **Mesclar:** soma o backup ao que já está marcado<br>• **Substituir tudo:** troca o progresso atual pelo do arquivo |
| **Recomeçar do zero** | **Resetar dados → Resetar…**, digite `RESETAR` e confirme. Marque a opção abaixo se quiser apagar também as estaduais importadas. |

**Levar para outro computador:** exporte o backup → copie a pasta do app e o arquivo de backup → abra o app no outro computador → importe com **Substituir tudo**.

---

## 10. Estados e rodovias estaduais

- **Paraná, Santa Catarina e Rio Grande do Sul** já vêm ligados, com todas as rodovias federais (traçado e km oficiais do DNIT) e estaduais (PR-, SC-, ERS-, RSC- etc., do OpenStreetMap).
- Em **Exportar → Estados** você pode desligar um estado para deixar o mapa mais leve. Desligar não apaga o que você marcou nele.
- Nas estaduais, o km é **aproximado** (aparece como "~km 20–30") e a placa tem **contorno azul**.
- Quando uma estadual usa a mesma pista de uma BR (ou de outra estadual), o trecho é um só e conta para as duas rodovias, mas uma única vez no total geral.
- Para atualizar os dados no futuro (rodovias novas ou corrigidas no mapa), veja o `README.md`, seção 6B. Seu progresso é preservado.

---

## 11. Personalizar a visualização

- **Tema claro/escuro:** botão ☀/🌙 no canto superior direito.
- **Mapa de fundo** (botão ≋):
  - **Offline (vetorial):** padrão, funciona sempre
  - **CARTO** ou **OpenStreetMap:** mapas detalhados com ruas, que precisam de internet
- **Exibir** (botão ≋): rodovias não monitoradas, placas das rodovias, cidades, divisas municipais.
- **Recolher o painel** (computador): seta **›** na borda esquerda do painel.

---

## 12. No celular

- Para usar no celular, a forma mais simples é a versão em arquivo único, `dist/LEDV.html`: copie para o aparelho e abra com o navegador (Chrome, Edge ou Safari).
- As abas ficam na **barra inferior**: Mapa · Painel · Stats · Conquistas · Eu · Dados.
- O painel de rodovias fica embaixo: **toque na alça** (tracinho) para expandir ou recolher.
- No modo Já Passei Aqui, **toque** nas estradas para marcar ou **arraste o dedo** ao longo delas. Use dois dedos para dar zoom.

> O progresso do celular é separado do computador. Use **Exportar/Importar JSON** para levar de um para o outro.

---

## 13. Atalhos de teclado

| Tecla | Ação |
|---|---|
| **J** | Liga/desliga o modo Já Passei Aqui (na tela do mapa) |
| **Ctrl + Z** | Desfaz a última marcação |
| **Esc** | Sai do modo atual, cancela Adicionar/Remover Trecho ou fecha a rodovia aberta |
| **↑ ↓ Enter** | Navegam nos resultados da busca |

---

## 14. Dúvidas e problemas comuns

**A tela fica em "Não foi possível iniciar".**
O app foi aberto sem as pastas ao lado. Extraia o ZIP inteiro e abra o `index.html` da pasta extraída.

**Meu progresso sumiu.**
- Confira se é o **mesmo navegador** e o **mesmo `index.html`** de antes (abrir uma cópia em outra pasta pode iniciar um progresso vazio).
- Alguns computadores corporativos **apagam os dados do navegador ao fechar**. Nesse caso, exporte o backup ao terminar ou use o app num navegador/computador pessoal.
- Restaure o último backup em **Exportar → Importar JSON**.

**O mapa online (CARTO/OpenStreetMap) não aparece.**
Sem internet ou com bloqueio da rede, o app avisa e você pode voltar para **Offline**. As rodovias e o progresso continuam funcionando.

**Não aparece o nome de uma cidade ou a placa de uma estadual.**
Aproxime o mapa. Os nomes aparecem por importância conforme o zoom e nunca se sobrepõem; em áreas cheias, alguns só surgem bem de perto.

**A rodovia ficou amarela e o resto do mapa apagado.**
É o destaque da rodovia escolhida. Clique numa área vazia do mapa, no ✕ do painel ou tecle Esc.

**Cliquei e marcou o trecho errado.**
**Ctrl+Z** desfaz. Para precisão, aproxime o mapa ou use a barra da rodovia no painel.


**Por que a extensão da rodovia é um pouco diferente da que eu conhecia?**
As federais usam os marcos oficiais de km do DNIT (SNV) dentro de cada estado; extensões divulgadas em outras fontes podem incluir acessos ou trechos de outros estados.

**Quanto espaço o app ocupa no navegador?**
Veja em **Exportar → Armazenamento**. O progresso ocupa poucos KB; as estaduais importadas, algumas centenas de KB. O limite típico do navegador é 5 MB.

---

Boas viagens e bons quilômetros! 🛣️
