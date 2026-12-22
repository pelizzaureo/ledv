/* =====================================================================
   Longa Estrada da Vida (LEDV) — inicialização
   ---------------------------------------------------------------------
   Arquitetura (todos os arquivos são scripts clássicos, sem módulos ES,
   para funcionar abrindo o index.html direto do disco — file://):

     js/core.js    núcleo: registro de dados, eventos, utilitários
     js/store.js   PERSISTÊNCIA  (localStorage, desfazer, backup)
     js/data.js    DADOS         (manifesto, lazy loading por estado)
     js/stats.js   ESTATÍSTICAS  (km, cobertura, ranking, conquistas)
     js/map.js     MAPA          (Leaflet + Canvas, modo Já Passei Aqui)
     js/share.js   CARD PNG      (canvas próprio, offline)
     js/osm.js     IMPORTADOR    (estaduais via OpenStreetMap)
     js/ui.js      INTERFACE     (painel, telas, toasts, modais)
     js/turma.js   TURMA         (login Google + Firestore, opcional)
     script.js     este arquivo: liga tudo
   ===================================================================== */
(function (EQP) {
  'use strict';

  function fatal(msg) {
    const l = document.getElementById('loading');
    l.classList.remove('hide');
    l.classList.add('error');
    l.innerHTML = `<div><b>Não foi possível iniciar</b><p>${EQP.util.esc(msg)}</p>
      <p class="small">Confira se a pasta do projeto está completa (assets/, data/, js/) e abra o <code>index.html</code> pelo navegador.</p></div>`;
  }

  async function boot() {
    if (!window.L) return fatal('A biblioteca Leaflet (assets/vendor/leaflet/leaflet.js) não foi encontrada.');
    if (!EQP.manifest) return fatal('O arquivo data/manifest.js não foi encontrado.');
    try {
      EQP.Map.init();
      EQP.UI.init();
      await EQP.Data.init();          // carrega só os estados ativos (lazy)
      EQP.Map.fitActive();
      EQP.UI.go(location.hash.slice(1) || 'map');
      EQP.UI.hideLoading();
      if (EQP.Turma) EQP.Turma.init();       // grupo de amigos (só se houver configuração do Firebase)
      EQP.util.idle(() => EQP.Map.loadBases());   // divisas municipais depois do 1º desenho
    } catch (e) {
      console.error(e);
      fatal(e.message || String(e));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.EQP);
