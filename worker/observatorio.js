// O Observatório no Worker: a API /api/v1/indicadores e a ferramenta consultar_indicador do MCP.
// As fichas vêm em DADOS.observatorio; os números de cada território ficam nos arquivos do site,
// em dados/observatorio/t/{código}.json, e a lista dos nomes em dados/observatorio/territorios.json.

const fmt = (modelo, vars) => modelo.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Os filtros aceitos: o que não casa com o padrão volta 400, sem consultar os arquivos.
const PADROES = {
  periodo: /^\d{4}(-\d{4})?$/,
  idade: /^(total|\d{1,3}(-\d{1,3}|\+)?)$/,
  sexo: /^(total|masculino|feminino)$/,
  recorte: /^[a-z0-9_.=;-]{1,80}$/i,
};

// A lista dos territórios fica na memória do isolado depois da 1ª busca pelo nome.
let listaTerritorios = null;

async function arquivo(env, origem, D, caminho) {
  const r = await env.ASSETS.fetch(new Request(origem + D.prefixo + '/dados/observatorio/' + caminho));
  if (r.status !== 200) return null;
  return r.json();
}

export function indicadorPorId(D, id) {
  return D.observatorio.indicadores.find((f) => f.id === id || f.numero.toLowerCase() === String(id).toLowerCase()) || null;
}

// O território pelo código do IBGE, pela sigla da UF, por BR ou pelo nome ("Niterói/RJ", "Niterói - RJ", "Niterói (RJ)").
// Devolve { codigo } ou { erro, candidatos }.
export async function resolverTerritorio(env, origem, D, texto) {
  const O = D.observatorio;
  const t = String(texto || '').trim().slice(0, 80);
  if (!t) return { erro: 'nao' };
  if (/^(br|brasil)$/i.test(t)) return { codigo: 'BR' };
  if (/^\d{1,7}$/.test(t)) return { codigo: t };
  const porSigla = Object.entries(O.siglas).find(([, s]) => s === t.toUpperCase());
  if (/^[a-z]{2}$/i.test(t) && porSigla) return { codigo: porSigla[0] };
  if (!listaTerritorios) listaTerritorios = await arquivo(env, origem, D, 'territorios.json');
  if (!listaTerritorios) return { erro: 'nao' };
  // O nome inteiro (as regiões de saúde já trazem a UF, como "Zona da Mata - RO") ou o nome com a UF.
  const inteiro = semAcento(t);
  const m = t.match(/^(.+?)\s*(?:\/|\s-\s|\()\s*([a-z]{2})\)?$/i);
  const nome = m ? semAcento(m[1]) : null;
  const uf = m ? m[2].toUpperCase() : '';
  const achados = listaTerritorios.filter(([, , n, u]) => semAcento(n) === inteiro || (nome && semAcento(n) === nome && u === uf));
  if (!achados.length) return { erro: 'nao' };
  if (achados.length > 1) return { erro: 'ambiguo', candidatos: achados.map(([codigo, nivel, n, u]) => ({ codigo, nivel, nome: n, uf: u })) };
  return { codigo: achados[0][0] };
}

// Confere os filtros. Devolve { filtros } ou { erro }.
export function lerFiltros(D, origem) {
  const filtros = {};
  for (const k of Object.keys(PADROES)) {
    const v = origem(k);
    if (v === undefined || v === null || v === '') continue;
    const s = String(v).trim();
    if (!PADROES[k].test(s)) return { erro: k };
    filtros[k] = s;
  }
  return { filtros };
}

const partes = (recorte) => (recorte === 'total' ? [] : String(recorte).split(';'));

// As linhas de uma série num território, com os filtros e os textos dos motivos e dos anos parciais.
function linhasDaSerie(D, serieId, brutas, filtros) {
  const O = D.observatorio;
  const conj = O.conjuntos[serieId] || [];
  const parcial = O.parciais[serieId];
  const preliminar = O.preliminares[serieId];
  const pedidas = filtros.recorte ? partes(filtros.recorte) : null;
  const saida = [];
  for (const b of brutas) {
    const l = Object.fromEntries(O.colunas.map((k, i) => [k, b[i]]));
    if (filtros.periodo && l.periodo !== filtros.periodo) continue;
    if (filtros.idade && l.idade !== filtros.idade) continue;
    if (filtros.sexo && l.sexo !== filtros.sexo) continue;
    if (pedidas) {
      const tem = partes(l.recorte);
      if (pedidas.length ? !pedidas.every((p) => tem.includes(p)) : tem.length) continue;
    }
    l.suprimido = Boolean(l.suprimido);
    l.conjunto = conj[l.conjunto] ?? null;
    if (l.motivo) l.motivo_texto = O.motivos[l.motivo] || l.motivo;
    if (parcial?.periodos.includes(l.periodo)) l.nota = parcial.texto;
    else if (preliminar?.periodos.includes(l.periodo)) l.nota = preliminar.texto;
    saida.push(l);
  }
  return saida;
}

// Os números de um indicador num território: { territorio, series } ou null se o território não existe.
export async function numeros(env, origem, D, f, codigo, filtros) {
  const t = await arquivo(env, origem, D, `t/${encodeURIComponent(codigo)}.json`);
  if (!t) return null;
  return {
    territorio: { codigo: t.codigo, nivel: t.nivel, nome: t.nome, uf: t.uf || '' },
    series: f.series.map((s) => ({ id: s.id, unidade: s.unidade, linhas: linhasDaSerie(D, s.id, t.series[s.id] || [], filtros) })),
  };
}

export function resumoDoIndicador(f) {
  return {
    id: f.id, numero: f.numero, nome: f.nome, tema: f.tema, tipo_medida: f.tipo_medida, aviso: f.aviso,
    series: f.series.map((s) => ({ id: s.id, unidade: s.unidade, niveis: s.niveis })),
    url: f.url, api_url: f.api_url,
  };
}

// ---- API ----

export async function responderIndicadores(request, url, D, env, { json, chave, resto }) {
  const O = D.observatorio;
  const M = O.mensagens;
  const envelope = (dados, extra = {}) => ({
    fonte: D.mensagens.fonte,
    observatorio: { versao: O.versao, coleta_em: O.coleta_em, url: O.url, ...(O.doi ? { doi: O.doi } : {}) },
    licenca: O.licenca,
    ...extra,
    aviso: D.aviso,
    dados,
  });
  if (!chave) return json(envelope(O.indicadores.map(resumoDoIndicador)));
  if (resto.length) return json({ erro: M.naoEncontrado, documentacao: D.urlBase + '/documentacao' }, 404);
  const f = indicadorPorId(D, decodeURIComponent(chave));
  if (!f) return json({ erro: M.naoEncontrado, documentacao: D.urlBase + '/documentacao' }, 404);
  const p = url.searchParams;
  const territorio = p.get('territorio');
  if (!territorio) return json(envelope(f, { citar_como: f.citar_como }));
  const { filtros, erro } = lerFiltros(D, (k) => p.get(k));
  if (erro) return json({ erro: D.mensagens.filtroDesconhecido, parametro: erro }, 400);
  const achado = await resolverTerritorio(env, url.origin, D, territorio);
  if (achado.erro === 'ambiguo') return json({ erro: fmt(M.territorioAmbiguo, { territorio }), candidatos: achado.candidatos }, 400);
  const r = achado.erro ? null : await numeros(env, url.origin, D, f, achado.codigo, filtros);
  if (!r) return json({ erro: fmt(M.territorioNaoEncontrado, { territorio }) }, 404);
  const total = r.series.reduce((n, s) => n + s.linhas.length, 0);
  return json(envelope({
    indicador: resumoDoIndicador(f),
    territorio: r.territorio,
    filtros,
    series: r.series,
    ...(total ? {} : { mensagem: fmt(M.semNumeros, { nome: r.territorio.nome }) }),
  }, { citar_como: f.citar_como }));
}

// ---- MCP ----

export function definicaoMcp(D) {
  const M = D.observatorio.mensagens;
  const ids = D.observatorio.indicadores.map((f) => f.id);
  const texto = (description, pattern) => ({ type: 'string', maxLength: 80, ...(pattern ? { pattern } : {}), description });
  return {
    name: 'consultar_indicador', title: 'consultar_indicador', description: D.ferramentas.consultar_indicador,
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        indicador: { type: 'string', enum: ids, description: M.parametroIndicador },
        territorio: texto(M.parametroTerritorio),
        periodo: texto(M.parametroPeriodo, PADROES.periodo.source),
        idade: texto(M.parametroIdade, PADROES.idade.source),
        sexo: { type: 'string', enum: ['total', 'masculino', 'feminino'], description: M.parametroSexo },
        recorte: texto(M.parametroRecorte),
      },
    },
    annotations: { title: 'consultar_indicador', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  };
}

const LIMITE_MCP = 60;

function textoDaFicha(D, f) {
  const O = D.observatorio;
  const linhas = [`${f.numero}. ${f.nome} [${f.id}]`];
  for (const [k, rotulo] of Object.entries(O.rotulos)) {
    if (!f[k]) continue;
    if (Array.isArray(f[k])) linhas.push('', `${rotulo}:`, ...f[k].map((l) => `- ${l}`));
    else linhas.push('', `${rotulo}: ${f[k]}`);
  }
  const citar = typeof f.citar_como === 'string' ? [f.citar_como] : Object.values(f.citar_como || {});
  linhas.push('', `${O.mensagens.mcpCitar}:`, ...citar.map((c) => `- ${c}`), '', f.url, O.mensagens.mcpFicha, '', D.aviso);
  return linhas.join('\n');
}

function linhaDeNumero(l) {
  const campos = [l.periodo, `idade=${l.idade}`, `sexo=${l.sexo}`, `recorte=${l.recorte}`];
  if (l.suprimido) campos.push(`suprimido: ${l.motivo_texto || l.motivo || ''}`.trim());
  else {
    for (const k of ['valor', 'numerador', 'denominador', 'cv', 'precisao']) if (l[k] !== null && l[k] !== undefined && l[k] !== '') campos.push(`${k}=${l[k]}`);
    if (l.motivo_texto) campos.push(l.motivo_texto);
  }
  if (l.nota) campos.push(l.nota);
  return '- ' + campos.join(' | ');
}

export async function chamarIndicador(D, env, origem, args, resultado) {
  const O = D.observatorio;
  const M = O.mensagens;
  if (!args.indicador) {
    const texto = O.indicadores.map((f) => fmt(M.mcpLista, { numero: f.numero, nome: f.nome, id: f.id, aviso: f.aviso, url: f.url })).join('\n') + `\n\n${D.aviso}`;
    return resultado(texto, { fonte: D.mensagens.fonte, indicadores: O.indicadores.map(resumoDoIndicador) });
  }
  const f = indicadorPorId(D, args.indicador);
  if (!f) return resultado(M.naoEncontrado, { encontrado: false }, true);
  if (!args.territorio) return resultado(textoDaFicha(D, f), { fonte: D.mensagens.fonte, licenca: O.licenca, indicador: f });
  const { filtros, erro } = lerFiltros(D, (k) => args[k]);
  if (erro) return resultado(`${D.mensagens.filtroDesconhecido} (${erro})`, { encontrado: false }, true);
  const achado = await resolverTerritorio(env, origem, D, args.territorio);
  if (achado.erro === 'ambiguo') {
    const texto = fmt(M.territorioAmbiguo, { territorio: args.territorio }) + '\n' + achado.candidatos.map((c) => `- ${c.codigo}: ${c.nome}${c.uf ? `/${c.uf}` : ''} (${c.nivel})`).join('\n');
    return resultado(texto, { encontrado: false, candidatos: achado.candidatos }, true);
  }
  const r = achado.erro ? null : await numeros(env, origem, D, f, achado.codigo, filtros);
  if (!r) return resultado(fmt(M.territorioNaoEncontrado, { territorio: args.territorio }), { encontrado: false }, true);
  const total = r.series.reduce((n, s) => n + s.linhas.length, 0);
  const qs = new URLSearchParams({ territorio: r.territorio.codigo, ...filtros }).toString();
  const apiUrl = `${f.api_url}?${qs}`;
  const linhas = [`${f.numero}. ${f.nome} [${f.id}]`, f.aviso, fmt(M.mcpTerritorio, { nome: r.territorio.uf && r.territorio.nivel !== 'uf' ? `${r.territorio.nome}/${r.territorio.uf}` : r.territorio.nome, nivel: r.territorio.nivel, coleta: O.coleta_em })];
  if (!total) linhas.push('', fmt(M.semNumeros, { nome: r.territorio.nome }));
  let mostradas = 0;
  for (const s of r.series) {
    if (!s.linhas.length) continue;
    linhas.push('', `${s.id} (${s.unidade}):`);
    for (const l of s.linhas) {
      if (mostradas >= LIMITE_MCP) break;
      linhas.push(linhaDeNumero(l));
      mostradas++;
    }
  }
  if (total > mostradas) linhas.push('', fmt(M.mcpMais, { n: total - mostradas, url: apiUrl }));
  const citar = typeof f.citar_como === 'string' ? [f.citar_como] : Object.values(f.citar_como || {});
  linhas.push('', `${O.rotulos.fonte}: ${f.fonte}`, '', `${M.mcpCitar}:`, ...citar.map((c) => `- ${c}`), '', f.url, '', D.aviso);
  return resultado(linhas.join('\n'), {
    fonte: D.mensagens.fonte, licenca: O.licenca, indicador: resumoDoIndicador(f), territorio: r.territorio, filtros, total, api_url: apiUrl,
    series: r.series.map((s) => ({ ...s, linhas: s.linhas.slice(0, LIMITE_MCP) })),
  });
}
