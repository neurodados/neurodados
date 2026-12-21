// Confere as bases e os registros: o schema, a ligação entre afirmações e fontes,
// as relações entre registros, as datas e as regras de texto da casa.
// Uso: node scripts/validar.mjs   (sai com código 1 se houver erro)

import { basename } from 'node:path';
import { carregarSchemas, validar } from './lib/esquema.mjs';
import { carregarBases, errosDeTexto, textosDe, hoje, PASTA_SCHEMAS } from './lib/dados.mjs';
import { coletarTextos } from './lib/textos.mjs';
import { carregarObservatorio, EXIBICAO } from './lib/observatorio.mjs';

const schemas = carregarSchemas(PASTA_SCHEMAS);
const dia = hoje();
let totalErros = 0;
let totalAvisos = 0;
const erro = (onde, msg) => { totalErros++; console.log(`ERRO  ${onde}: ${msg}`); };
const aviso = (onde, msg) => { totalAvisos++; console.log(`aviso ${onde}: ${msg}`); };

const bases = carregarBases();
if (!bases.length) erro('bases', 'nenhuma base encontrada em bases/');

const idsPorBase = new Map();
for (const b of bases) idsPorBase.set(b.id, new Set(b.registros.map((r) => r.dados.id)));

for (const b of bases) {
  const onde = `bases/${b.id}/dataset.json`;
  for (const e of validar(b.dataset, schemas.ler('dataset.schema.json'), 'dataset.schema.json', schemas)) erro(onde, e);
  if (b.dataset.id !== b.id) erro(onde, `o id (${b.dataset.id}) tem de ser o nome da pasta (${b.id})`);
  for (const [c, t] of textosDe(b.dataset)) for (const e of errosDeTexto(t)) erro(onde, `${e} em ${c}`);

  const schemaArquivo = `${b.id}.schema.json`;
  let schemaBase;
  try { schemaBase = schemas.ler(schemaArquivo); } catch { erro(onde, `falta o schema ${schemaArquivo}`); continue; }

  const vistos = new Set();
  for (const r of b.registros) {
    const d = r.dados;
    const local = `bases/${b.id}/registros/${r.nomeArquivo}`;
    for (const e of validar(d, schemaBase, schemaArquivo, schemas)) erro(local, e);
    if (typeof d.id !== 'string') continue;

    if (vistos.has(d.id)) erro(local, `id repetido: ${d.id}`);
    vistos.add(d.id);
    if (d.id !== `${b.id}.${d.slug}`) erro(local, `o id tem de ser "${b.id}." mais o slug`);
    if (basename(r.nomeArquivo, '.json') !== d.slug) erro(local, 'o nome do arquivo tem de ser o slug');

    const fontes = new Map();
    for (const f of d.fontes || []) {
      if (fontes.has(f.id)) erro(local, `fonte repetida: ${f.id}`);
      fontes.set(f.id, f);
      if (f.consultado_em > dia) erro(local, `fonte ${f.id} consultada no futuro (${f.consultado_em})`);
      // O DATASUS só abre a CID-10 em http; nos outros endereços, http vira aviso.
      if (/^http:\/\//.test(f.url) && !/^http:\/\/www2\.datasus\.gov\.br\//.test(f.url)) aviso(local, `fonte ${f.id} sem https (${f.url})`);
    }
    const usadas = new Set();
    (d.afirmacoes || []).forEach((a, i) => {
      for (const id of a.fontes || []) {
        usadas.add(id);
        if (!fontes.has(id)) erro(local, `afirmação ${i + 1} cita a fonte ${id}, que não existe`);
      }
    });
    for (const c of d.classificacoes || []) {
      usadas.add(c.fonte);
      if (!fontes.has(c.fonte)) erro(local, `classificação ${c.sistema} ${c.codigo} cita a fonte ${c.fonte}, que não existe`);
    }
    // AvaliaBase: instrumento só com a ficha e a situação no SATEPSI, com fonte.
    if (d.categoria === 'instrumento' && !d.instrumento) erro(local, 'instrumento sem a ficha (campo "instrumento")');
    if (d.instrumento) {
      const s = d.instrumento.satepsi || {};
      usadas.add(s.fonte);
      if (!fontes.has(s.fonte)) erro(local, `a situação no SATEPSI cita a fonte ${s.fonte}, que não existe`);
      if (s.consultado_em > dia) erro(local, 'consulta ao SATEPSI no futuro');
      if ((s.situacao === 'nao_privativo') !== (d.instrumento.uso === 'nao_privativo')) aviso(local, 'o uso e a situação no SATEPSI não combinam');
    }
    // NeuroDireitos: a ficha da norma aponta para o texto oficial, com datas possíveis,
    // e o tipo combina com a categoria.
    if (d.norma) {
      const n = d.norma;
      usadas.add(n.fonte);
      if (!fontes.has(n.fonte)) erro(local, `a ficha da norma cita a fonte ${n.fonte}, que não existe`);
      if (n.data > dia) erro(local, 'norma com data no futuro');
      if ((n.vigencia || {}).conferido_em > dia) erro(local, 'vigência conferida no futuro');
      if (n.vigencia?.situacao === 'revogada' && !n.vigencia.revogada_por) aviso(local, 'norma revogada sem dizer por qual');
      if (n.abrangencia !== 'federal' && !n.uf) erro(local, 'norma estadual ou municipal sem a UF');
      if (n.abrangencia === 'municipal' && !n.municipio) erro(local, 'norma municipal sem o município');
      const tiposDaCategoria = {
        tratado_internacional: ['tratado', 'decreto', 'decreto_legislativo'],
        lei: ['constituicao', 'emenda_constitucional', 'lei_complementar', 'lei', 'medida_provisoria'],
        decreto: ['decreto', 'decreto_legislativo'],
        norma_infralegal: ['portaria', 'portaria_de_consolidacao', 'resolucao', 'resolucao_normativa', 'instrucao_normativa', 'outra'],
      };
      if (!(tiposDaCategoria[d.categoria] || []).includes(n.tipo)) aviso(local, `o tipo da norma (${n.tipo}) não combina com a categoria (${d.categoria})`);
    }
    if (b.id === 'neurodireitos' && !d.norma) erro(local, 'registro do NeuroDireitos sem a ficha da norma (campo "norma")');
    // EvidenciaBase: a publicação aparece entre as fontes.
    if (d.publicacao && !(d.fontes || []).some((f) => f.url === d.publicacao.url || (d.publicacao.doi && f.doi === d.publicacao.doi))) {
      aviso(local, 'a publicação não está entre as fontes');
    }
    for (const id of fontes.keys()) if (!usadas.has(id)) aviso(local, `a fonte ${id} não sustenta nenhuma afirmação`);

    for (const rel of d.relacionados || []) {
      const [baseAlvo] = rel.id.split('.');
      if (rel.id === d.id) erro(local, 'relação com o próprio registro');
      else if (idsPorBase.has(baseAlvo)) {
        if (!idsPorBase.get(baseAlvo).has(rel.id)) erro(local, `relação com registro que não existe: ${rel.id}`);
      } else aviso(local, `relação com base que ainda não existe: ${rel.id}`);
    }

    const rev = d.revisao || {};
    if (rev.situacao === 'revisado' && !(rev.revisores || []).length) erro(local, 'revisado sem revisor nomeado');
    if (rev.situacao !== 'revisado' && (rev.revisores || []).length) aviso(local, 'tem revisor, mas a situação não é "revisado"');
    if (d.criado_em && d.atualizado_em && d.atualizado_em < d.criado_em) erro(local, 'atualizado antes de criado');
    const ultimo = (d.historico || []).at(-1);
    if (ultimo && ultimo.versao !== d.versao) erro(local, `a última linha do histórico (${ultimo.versao}) não é a versão atual (${d.versao})`);

    for (const [c, t] of textosDe(d)) {
      if (c.endsWith('.url') || c.endsWith('.doi') || c === '$.$schema') continue;
      // O que é literal da fonte (trecho de lei, título de documento, título
      // oficial da classificação) fica como está na fonte: só a regra da marca vale.
      const literal = /\.fontes\[\d+\]\.(?:trecho|titulo|autor|referencia)$|\.classificacoes\[\d+\]\.titulo$|\.publicacao\.(?:titulo_original|veiculo|autores\[\d+\])$|\.instrumento\.nome_original$/.test(c);
      // A assinatura da revisão (quem revisou, o conselho e o registro, e a linha do histórico
      // "Revisão de ...") é o único lugar do registro em que o nome da profissional entra.
      const assinatura = /\.revisao\.revisores\[\d+\]\.(?:nome|conselho|registro)$/.test(c) || (/\.historico\[\d+\]\.mudanca$/.test(c) && /^Revisão de /.test(t));
      const erros = errosDeTexto(t, { registro: true })
        .filter((e) => !literal || e.startsWith('nome da clínica'))
        .filter((e) => !assinatura || !e.startsWith('nome da clínica'));
      for (const e of erros) erro(local, `${e} em ${c}`);
    }
  }
}

// O Observatório: as fichas seguem o schema e as regras de texto dos registros, e cada série
// tem o jeito de aparecer nas páginas (EXIBICAO).
{
  const { meta, fichas } = carregarObservatorio();
  const onde = 'observatorio/observatorio.json';
  for (const k of ['id', 'versao', 'coleta_em', 'criado_em', 'atualizado_em']) if (typeof meta[k] !== 'string' || !meta[k]) erro(onde, `falta ${k}`);
  if (meta.id !== 'observatorio') erro(onde, 'o id tem de ser "observatorio"');
  if (meta.doi && !/^10\.\d{4,9}\/\S+$/.test(meta.doi)) erro(onde, `DOI fora do padrão (${meta.doi})`);
  const schemaFicha = schemas.ler('observatorio-indicador.schema.json');
  const numeros = new Set();
  const series = new Set();
  for (const { arquivo, dados: d } of fichas) {
    const local = `observatorio/indicadores/${basename(arquivo)}`;
    for (const e of validar(d, schemaFicha, 'observatorio-indicador.schema.json', schemas)) erro(local, e);
    if (basename(arquivo, '.json') !== d.id) erro(local, 'o nome do arquivo tem de ser o id');
    if (numeros.has(d.numero)) erro(local, `número repetido: ${d.numero}`);
    numeros.add(d.numero);
    if (d.coleta_em !== meta.coleta_em) erro(local, `a coleta (${d.coleta_em}) não é a do Observatório (${meta.coleta_em})`);
    if (d.coleta_em > dia) erro(local, 'coleta no futuro');
    if (d.atualizado_em < d.criado_em) erro(local, 'atualizado antes de criado');
    for (const s of d.series || []) {
      if (series.has(s.id)) erro(local, `série repetida: ${s.id}`);
      series.add(s.id);
      if (!EXIBICAO[s.id]) erro(local, `a série ${s.id} não tem EXIBICAO em scripts/lib/observatorio.mjs`);
    }
    if (!d.como_citar && !d.citacoes) erro(local, 'sem como citar (como_citar, ou citacoes por série)');
    if ((d.series || []).length > 1) {
      for (const s of d.series) {
        if (!d.citacoes?.[s.id]) erro(local, `a série ${s.id} não tem citação própria`);
        if (!d.nomes_das_series?.[s.id]) erro(local, `a série ${s.id} não tem nome próprio`);
      }
    }
    for (const [c, t] of textosDe(d)) {
      if (c === '$.$schema' || /\.series\[\d+\]\.(?:id|niveis|conjuntos)/.test(c)) continue;
      for (const e of errosDeTexto(t, { registro: true })) erro(local, `${e} em ${c}`);
    }
  }
  console.log(`Observatório: ${fichas.length} fichas, ${series.size} séries.`);
}

// Os textos do portal, a Skill e os textos do repositório seguem as mesmas regras. O
// CONTRIBUTING.md fica de fora porque cita as próprias palavras proibidas, e o LICENSE é o MIT.
const DO_REPOSITORIO = ['repositorio.README.md', 'repositorio.CHANGELOG.md', 'repositorio.LICENSE-DADOS.md'];
for (const [k, t] of Object.entries(coletarTextos())) {
  if (!k.startsWith('portal.') && k !== 'skill.SKILL.md' && !DO_REPOSITORIO.includes(k)) continue;
  for (const e of errosDeTexto(t)) erro(k, e);
}

const contagem = {};
for (const b of bases) for (const r of b.registros) {
  const k = `${b.id} · ${r.dados.estado} · ${r.dados.revisao?.situacao}`;
  contagem[k] = (contagem[k] || 0) + 1;
}
console.log('\nRegistros:');
for (const [k, n] of Object.entries(contagem)) console.log(`  ${k}: ${n}`);
console.log(`\n${totalErros} erro(s), ${totalAvisos} aviso(s).`);
process.exit(totalErros ? 1 : 0);
