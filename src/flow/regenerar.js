/**
 * Regenera o ECM30 e o SVG de um .process, como a extensão Fluiggers faz ao salvar (passo 5.2):
 *   <projeto>/workflow/diagrams/<nome>.process  →  <projeto>/workflow/.resources/<nome>.ecm30.xml
 *                                                  <projeto>/workflow/.resources/<nome>.processimage.svg
 * ECM30 = gerador TS da Fluiggers e SVG = renderizador do fork (vendor/fluiggers-fork, sem Java nem Studio). Sob pedido: conversor oficial
 * do Studio (Ecm30Bridge, Java), usado na conferência final da importação, ou o plano B (gerador próprio).
 * O .process nunca é escrito.
 */
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { ErroFluxo } from './erro.js';
import { VERSOES_ALVO } from './spec.js';
import { carregarFluiggers, conferirPonte } from './fluiggers.js';
import { carregarGeradorEcm30, carregarRenderizadorSvg, VERSAO_GERADOR } from './fluiggers-fork.js';
import { CONVERSORES, conferirConversor, dirCache, studioParaVersao } from './conversor.js';
import { argumentosJava, executarPadrao, OPCOES_EXECUCAO, resolverJava, versaoJava } from './java.js';
import { lerProcess } from './process.js';
import { gerarXmlProcesso } from './gerar.js';

export { ErroFluxo };

/** auto = fluiggers (gerador TS); oficial = Java + Studio; proprio = plano B. */
export const CONVERSORES_REGENERAR = Object.freeze(['auto', 'fluiggers', 'oficial', 'proprio']);

const RE_SVG = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg(?:\s|>)/;
const DICA_INSTALAR = 'Rode: fluig-mcp instalar-conversor --de <pasta plugins do Studio | zip>  (ou --baixar 1.8.2.0)';
const LINHA_IGNORADA = 'FILE_NOT_FOUND_IN_CLASSLOADER';

const ehIgual = (a, b) => a.length === b.length && a.equals(b);

function validarCaminho(caminho) {
  const abs = resolve(caminho);
  const dirDiagramas = dirname(abs);
  const ok =
    /\.process$/i.test(abs) &&
    basename(dirDiagramas).toLowerCase() === 'diagrams' &&
    basename(dirname(dirDiagramas)).toLowerCase() === 'workflow';
  if (!ok) {
    throw new ErroFluxo('E_CAMINHO', `O .process precisa estar em <projeto>/workflow/diagrams/ e ter extensão .process (recebido: ${caminho}).`);
  }
  return abs;
}

/** Cada atividade manual (type 85) precisa de exatamente 1 fluxo de saída. */
function conferirPreCondicao(parsed) {
  const ruins = [];
  for (const e of parsed.elements) {
    if (e.tag === 'BpmnTask' && String(e.attributes.type) === '85') {
      const n = String(e.attributes.outgoing || '').split(/\s+/).filter(Boolean).length;
      if (n !== 1) ruins.push(`${e.id} (${n} fluxos de saida)`);
    }
  }
  if (ruins.length) {
    throw new ErroFluxo(
      'E_PRECONDICAO',
      `O conversor do Fluig Studio exige exatamente um fluxo de saida em cada atividade manual. Corrija: ${ruins.join(', ')}`
    );
  }
}

function avisosDoStderr(stderr) {
  const avisos = [];
  for (const linha of String(stderr || '').split(/\r?\n/)) {
    const t = linha.trim();
    if (!t.startsWith('WARN ')) continue;
    if (t.includes(LINHA_IGNORADA)) continue;
    avisos.push({ codigo: 'W_CONVERSOR', mensagem: t.slice(5) });
  }
  return avisos;
}

async function lerEventos(dirScripts, nomeBase) {
  let nomes;
  try {
    nomes = await readdir(dirScripts);
  } catch {
    return [];
  }
  const prefixo = `${nomeBase}.`;
  const eventos = [];
  for (const n of nomes.sort()) {
    if (!n.startsWith(prefixo) || !n.endsWith('.js')) continue;
    const id = n.slice(prefixo.length, -3);
    eventos.push({ id, codigo: await readFile(join(dirScripts, n), 'utf8') });
  }
  return eventos;
}

async function planoB({ texto, versao, dirWorkflow, nomeBase }) {
  const leitura = lerProcess(texto);
  const recusas = leitura.avisos.map((a) => `${a.codigo}: ${a.mensagem}`);
  if (recusas.length) {
    throw new ErroFluxo(
      'E_PLANO_B_RECUSADO',
      `O gerador próprio recusa este processo porque a leitura perderia comportamento:\n- ${recusas.join('\n- ')}\nInstale o conversor oficial (${DICA_INSTALAR.replace('Rode: ', '')}) e use --oficial.`
    );
  }
  const eventos = await lerEventos(join(dirWorkflow, 'scripts'), nomeBase);
  const r = await gerarXmlProcesso(leitura.spec, { versaoAlvo: versao, origem: leitura.origem, eventos });
  if (!r.ok) {
    throw new ErroFluxo(
      'E_PLANO_B_RECUSADO',
      `O gerador próprio recusa este processo:\n- ${r.erros.map((e) => `${e.codigo}: ${e.mensagem}`).join('\n- ')}\nInstale o conversor oficial e use --oficial.`
    );
  }
  const avisos = [
    { codigo: 'W_ECM30_NAO_OFICIAL', mensagem: 'ECM30 gerado pelo plano B (gerador próprio), não pelo conversor oficial do Studio; confira antes de publicar.' },
  ];
  const perdas = new Map();
  for (const i of leitura.ignorados) {
    if (i.codigo === 'I_CAPTURA_ERRO_REGERADA') continue;
    perdas.set(i.codigo, (perdas.get(i.codigo) || 0) + 1);
  }
  for (const [codigo, n] of perdas) {
    avisos.push({ codigo: 'W_PLANO_B_PERDA', mensagem: `${codigo}: ${n} ${n === 1 ? 'ocorrência' : 'ocorrências'} — informação do .process que não vai para o ECM30 do plano B.` });
  }
  for (const a of r.avisos) avisos.push({ codigo: a.codigo, mensagem: a.mensagem });
  try {
    const lit = await readdir(join(dirWorkflow, 'literals'));
    if (lit.some((n) => n.startsWith(`${nomeBase}_`))) {
      avisos.push({ codigo: 'W_PLANO_B_LITERAIS', mensagem: 'Os literais (workflow/literals) do processo não entram no ECM30 do plano B.' });
    }
  } catch {
    /* sem pasta de literais */
  }
  return { xml: r.xml, avisos };
}

async function oficial({ abs, parsed, versao, studio, tabela, opcoes, nomeBase }) {
  conferirPreCondicao(parsed);
  let classesPonte;
  try {
    classesPonte = conferirPonte(opcoes._dirPonte ? { dir: opcoes._dirPonte } : {});
  } catch (e) {
    throw new ErroFluxo('E_PONTE', e.message);
  }
  const { classpath, xstream } = await conferirConversor(studio.dir, studio.versaoStudio, { tabela });
  const executar = opcoes.executar || executarPadrao;
  const caminhoJava = resolverJava({ java: opcoes.java });
  const major = await versaoJava(caminhoJava, { executar });
  const tmp = await mkdtemp(join(tmpdir(), 'fluig-ecm30-'));
  try {
    const saida = join(tmp, `${nomeBase}.ecm30.xml`);
    const args = argumentosJava({ major, classpath: [classesPonte, ...classpath, xstream], entrada: abs, saida, versao });
    let r;
    try {
      r = await executar(caminhoJava, args, OPCOES_EXECUCAO);
    } catch (e) {
      throw new ErroFluxo(
        'E_CONVERSOR_FALHOU',
        `O conversor do Studio falhou: ${e && e.message}\n${(e && e.stderr) || ''}\n${(e && e.stdout) || ''}`.trimEnd() +
          '\nConfira o Java (8 ou superior) e o .process; rode de novo com --proprio para usar o gerador próprio.'
      );
    }
    let buf;
    try {
      buf = await readFile(saida);
    } catch {
      throw new ErroFluxo('E_ECM30_INVALIDO', 'O conversor terminou sem gravar o ECM30. Confira o .process e o Java.');
    }
    const texto = buf.toString('utf8');
    if (!/^\s*<list/.test(texto) || !texto.includes('<ProcessDefinition>') || !texto.includes('<ProcessDefinitionVersion>')) {
      throw new ErroFluxo('E_ECM30_INVALIDO', 'A saída do conversor não parece um ECM30 de processo (esperado <list> com ProcessDefinition e ProcessDefinitionVersion). Confira o .process.');
    }
    return { buf, java: { caminho: caminhoJava, major }, avisos: avisosDoStderr(r && r.stderr) };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** ECM30 pelo gerador TS da Fluiggers (vendor/fluiggers-fork): sem Java nem Fluig Studio. */
function geradorFluiggers({ abs, texto, versao, nomeBase }) {
  let G;
  try {
    G = carregarGeradorEcm30();
  } catch (e) {
    throw new ErroFluxo('E_VENDOR', e.message);
  }
  let r;
  try {
    r = G.generateEcm30({ processText: texto, baseName: nomeBase, events: G.readEcm30Events(abs) }, VERSAO_GERADOR[versao]);
  } catch (e) {
    throw new ErroFluxo('E_GERADOR_FALHOU', `O gerador de ECM30 recusou o .process: ${e && e.message}`);
  }
  const xml = String(r && r.xml);
  if (!/^\s*<list/.test(xml) || !xml.includes('<ProcessDefinition>') || !xml.includes('<ProcessDefinitionVersion>')) {
    throw new ErroFluxo('E_ECM30_INVALIDO', 'O gerador não devolveu um ECM30 de processo (esperado <list> com ProcessDefinition e ProcessDefinitionVersion).');
  }
  const avisos = (r.warnings || []).map((w) => ({ codigo: 'W_GERADOR', mensagem: String(w) }));
  return { buf: Buffer.from(xml, 'utf8'), commit: G.commit, avisos };
}

export async function gravarAtomico(destino, buf) {
  const tmp = `${destino}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    await writeFile(tmp, buf);
    await rename(tmp, destino);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

async function lerSeExiste(caminho) {
  try {
    return await readFile(caminho);
  } catch {
    return null;
  }
}

/**
 * @param {string} caminhoProcess caminho do .process
 * @param {{versao?: '1.8.2'|'2.0', conversor?: 'auto'|'fluiggers'|'oficial'|'proprio', cache?: string, java?: string,
 *          gravar?: boolean, svgOpcional?: boolean, executar?: Function, agora?: Function}} opcoes
 */
export async function regenerar(caminhoProcess, opcoes = {}) {
  const { versao = '1.8.2', conversor = 'auto', cache, gravar = true, agora = () => new Date() } = opcoes;
  const tabela = opcoes._tabela || CONVERSORES;

  const abs = validarCaminho(caminhoProcess);
  if (!VERSOES_ALVO.includes(versao)) {
    throw new ErroFluxo('E_VERSAO', `Versão "${versao}" inválida; use 1.8.2 ou 2.0.`);
  }
  if (!CONVERSORES_REGENERAR.includes(conversor)) {
    throw new ErroFluxo('E_VERSAO', `Conversor "${conversor}" inválido; use ${CONVERSORES_REGENERAR.join(', ')}.`);
  }
  try {
    if (!(await stat(abs)).isFile()) throw new Error();
  } catch {
    throw new ErroFluxo('E_CAMINHO', `Arquivo não encontrado: ${abs}.`);
  }

  const nomeBase = basename(abs).replace(/\.process$/i, '');
  const dirWorkflow = dirname(dirname(abs));
  const dirRecursos = join(dirWorkflow, '.resources');
  const texto = await readFile(abs, 'utf8');

  const F = carregarFluiggers();
  const parsed = F.parseProcess(texto);
  if (!parsed || parsed.supported === false) {
    throw new ErroFluxo('E_PROCESS_INVALIDO', `${abs} não é um .process suportado (formato do Fluig Studio / Fluiggers 3.0.1).`);
  }
  const avisos = [];
  const validacao = F.validateProcess(parsed);
  for (const e of validacao.errors || []) {
    avisos.push({ codigo: 'W_PROCESS_POS', mensagem: `${e.code}: ${e.message || e.title || ''}`.trim() });
  }

  // auto = gerador TS da Fluiggers (sem Java nem Studio). oficial (Java + Studio) fica para quem pede, como a
  // conferência final da importação; proprio é o gerador antigo da spec v1.
  const base = cache ? resolve(cache) : dirCache();
  const studio = conversor === 'oficial' ? studioParaVersao(versao, { cache: base }) : null;
  if (conversor === 'oficial' && !studio) {
    throw new ErroFluxo(
      'E_CONVERSOR_AUSENTE',
      `Conversor do Studio ${versao === '2.0' ? '2.0.0.2' : '1.8.2.0'} não instalado. ${DICA_INSTALAR}`
    );
  }

  let ecm30Buf;
  let infoConversor;
  if (conversor === 'auto' || conversor === 'fluiggers') {
    const r = geradorFluiggers({ abs, texto, versao, nomeBase });
    ecm30Buf = r.buf;
    infoConversor = { tipo: 'fluiggers', commit: r.commit };
    avisos.push(...r.avisos);
  } else if (studio) {
    if (studio.aviso) avisos.push(studio.aviso);
    const r = await oficial({ abs, parsed, versao, studio, tabela, opcoes, nomeBase });
    ecm30Buf = r.buf;
    infoConversor = { tipo: 'oficial', versaoStudio: studio.versaoStudio, java: r.java };
    avisos.push(...r.avisos);
  } else {
    const r = await planoB({ texto, versao, dirWorkflow, nomeBase });
    ecm30Buf = Buffer.from(r.xml, 'utf8');
    infoConversor = { tipo: 'proprio' };
    avisos.push(...r.avisos);
  }

  // SVG pelo renderizador do fork (svg.cjs), que aceita espaço e acento no código do processo; o do vendor 3.0.1
  // recusava. Com svgOpcional (importação), uma falha vira aviso e o ECM30 segue; sem ela, recusa.
  let svgTexto;
  try {
    // _renderizarSvg: só para teste (simula falha do renderizador)
    svgTexto = (opcoes._renderizarSvg || carregarRenderizadorSvg().renderProcessImageSvg)(texto);
  } catch (e) {
    svgTexto = new ErroFluxo('E_SVG_INVALIDO', `O renderizador do SVG recusou o .process: ${(e && e.message) || e}`);
  }
  if (!(svgTexto instanceof ErroFluxo) && (typeof svgTexto !== 'string' || !RE_SVG.test(svgTexto))) {
    svgTexto = new ErroFluxo('E_SVG_INVALIDO', 'O renderizador do SVG não devolveu um SVG válido. Confira o .process.');
  }
  let svgBuf = null;
  if (svgTexto instanceof ErroFluxo) {
    if (!opcoes.svgOpcional) throw svgTexto;
    avisos.push({ codigo: 'W_SVG_FALHOU', mensagem: `${svgTexto.message} O ECM30 foi gerado; o SVG não.` });
  } else {
    svgBuf = Buffer.from(svgTexto, 'utf8');
  }

  const { ecm30, svg } = await gravarRecursos(dirRecursos, nomeBase, ecm30Buf, svgBuf, { gravar, agora, avisos });
  return { processo: abs, conversor: infoConversor, ecm30, svg, avisos };
}

/**
 * Move um recurso que não corresponde mais ao .process para <dirRecursos>/.backups/. Devolve o caminho do backup,
 * ou null se o arquivo não existe.
 */
export async function moverParaBackup(dirRecursos, caminho, nome, agora = () => new Date()) {
  if ((await lerSeExiste(caminho)) === null) return null;
  const dirBackups = join(dirRecursos, '.backups');
  await mkdir(dirBackups, { recursive: true });
  const destino = join(dirBackups, `${nome}.${agora().toISOString().replace(/[:.]/g, '-')}.bak`);
  await rename(caminho, destino);
  return destino;
}

/**
 * Grava <dirRecursos>/<nomeBase>.ecm30.xml e .processimage.svg: só o que mudou, com backup do ECM30
 * anterior em .backups/. Com svgBuf null (o SVG não pôde ser gerado), o SVG anterior não corresponde ao .process:
 * vai para .backups/ e entra W_SVG_ANTERIOR_REMOVIDO em `avisos`. Com gravar=false só devolve a descrição.
 * Usado por regenerar e importar.
 */
export async function gravarRecursos(dirRecursos, nomeBase, ecm30Buf, svgBuf, { gravar = true, agora = () => new Date(), avisos = [] } = {}) {
  const caminhoEcm = join(dirRecursos, `${nomeBase}.ecm30.xml`);
  const caminhoSvg = join(dirRecursos, `${nomeBase}.processimage.svg`);
  const ecm30 = { caminho: caminhoEcm, conteudo: ecm30Buf.toString('utf8'), bytes: ecm30Buf.length, alterado: false, backup: null };
  // svgBuf null: só o ECM30 (o SVG não pôde ser gerado; o anterior, se houver, vai para .backups)
  const svg = svgBuf ? { caminho: caminhoSvg, conteudo: svgBuf.toString('utf8'), bytes: svgBuf.length, alterado: false } : null;

  if (gravar) {
    await mkdir(dirRecursos, { recursive: true });
    const atualEcm = await lerSeExiste(caminhoEcm);
    if (!atualEcm || !ehIgual(atualEcm, ecm30Buf)) {
      if (atualEcm) {
        const dirBackups = join(dirRecursos, '.backups');
        await mkdir(dirBackups, { recursive: true });
        const carimbo = agora().toISOString().replace(/[:.]/g, '-');
        const destinoBackup = join(dirBackups, `${nomeBase}.ecm30.xml.${carimbo}.bak`);
        await copyFile(caminhoEcm, destinoBackup);
        ecm30.backup = destinoBackup;
      }
      await gravarAtomico(caminhoEcm, ecm30Buf);
      ecm30.alterado = true;
    }
    if (svgBuf) {
      const atualSvg = await lerSeExiste(caminhoSvg);
      if (!atualSvg || !ehIgual(atualSvg, svgBuf)) {
        await gravarAtomico(caminhoSvg, svgBuf);
        svg.alterado = true;
      }
    } else {
      const backup = await moverParaBackup(dirRecursos, caminhoSvg, `${nomeBase}.processimage.svg`, agora);
      if (backup) {
        avisos.push({
          codigo: 'W_SVG_ANTERIOR_REMOVIDO',
          mensagem: `O SVG anterior (${caminhoSvg}) não corresponde ao .process gravado e foi movido para ${backup}.`,
        });
      }
    }
  }
  return { ecm30, svg };
}
