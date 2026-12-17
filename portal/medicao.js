/* Medição das páginas do NeuroDados Brasil pelo container exclusivo do domínio da clínica,
   o GTM-53KHZW5R (regra canônica de 24/11/2026: um container por site; o NeuroDados fica em
   clinicaneurobee.com.br/neurodados e usa o container do site da Clínica NeuroBee). Dentro
   dele estão o GA4 G-77EPG3EWRK, com o Google Signals e a personalização de anúncios
   desligados, o Microsoft Clarity zamdf6a4tu e as tags dos eventos neurodados_quadro,
   neurodados_download e, desde a versão 3 do container (29/11/2026), neurodados_ponte (o conteúdo
   fica no repositório do site da clínica, gtm/GTM-53KHZW5R.json).
   Exceção só do NeuroDados (decisão de 24/11/2026):
   sem tarja de cookies, a medição fica liberada desde a 1ª página, em toda visita, mesmo de
   quem recusou na tarja que o site da clínica tinha, e o container carrega na hora. Os sinais
   de anúncio ficam sempre negados. A chave antiga da escolha (neurobee_consent) é apagada,
   como no site da clínica, porque a política de privacidade de 24/11/2026 não diz mais que o
   navegador guarda a escolha.
   O NeuroDados não tem formulário; os eventos próprios são o download de uma base (o nome do
   arquivo, mais nada) e o clique num botão do quadro "Quem faz o NeuroDados" (o destino), que vale também
   para os links do bloco "Para profissionais e pesquisadores" da AvaliaBase (destino prof-*).
   O Cloudflare Web Analytics não passa por aqui: a zona injeta o beacon sozinha. */
(function () {
  'use strict';
  var script = document.currentScript;
  var GTM = (script && script.getAttribute('data-gtm')) || '';
  var robo = /bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse|gptbot|claudebot|perplexity|ccbot|dotbot|petalbot|semrush|ahrefs|mj12/i.test(navigator.userAgent);
  try { localStorage.removeItem('neurobee_consent'); } catch (e) { /* sem armazenamento, nada a apagar */ }
  if (!GTM || robo) return;

  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  // A medição liberada desde a 1ª página; os anúncios, sempre negados.
  window.gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
    functionality_storage: 'granted',
    security_storage: 'granted',
  });
  window.clarity = window.clarity || function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
  window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' });

  // Eventos para o container. No Clarity, o nome do evento vai pela fila.
  function evento(nome, parametros, nomeClarity) {
    try {
      var d = { event: nome };
      for (var k in parametros) d[k] = parametros[k];
      window.dataLayer.push(d);
      window.clarity('event', nomeClarity || nome);
    } catch (e) { /* medição nunca derruba a navegação */ }
  }
  document.addEventListener('click', function (ev) {
    var q = ev.target && ev.target.closest ? ev.target.closest('a[data-quadro]') : null;
    if (q) {
      var destino = q.getAttribute('data-quadro');
      evento('neurodados_quadro', { destino: destino }, 'neurodados_quadro_' + destino);
      return;
    }
    // A ponte para a página da clínica do mesmo tema (desde 29/11/2026): o tema, mais nada.
    var p = ev.target && ev.target.closest ? ev.target.closest('a[data-ponte]') : null;
    if (p) {
      evento('neurodados_ponte', { destino: p.getAttribute('data-ponte') });
      return;
    }
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href*="/neurodados/dados/"]') : null;
    if (!a) return;
    var arquivo = a.getAttribute('href').split('/').pop().split('?')[0];
    evento('neurodados_download', { arquivo: arquivo });
  });

  // O container carrega na hora, para contar também a visita curta.
  window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
  var g = document.createElement('script');
  g.async = true;
  g.src = 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(GTM);
  document.head.appendChild(g);
})();
