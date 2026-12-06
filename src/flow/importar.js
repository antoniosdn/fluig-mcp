/**
 * Importa um processo do servidor como o Fluig Studio faz (plano-importador-studio.md, Fase 1, e
 * plano-importador-ts.md, Etapa 5):
 *   XML ECM30  →  <projeto>/workflow/diagrams/<processId>.process   (ids = números do servidor)
 *                 <projeto>/workflow/scripts/*.js, workflow/literals/*
 *                 <projeto>/workflow/.resources/<processId>.ecm30.xml e .processimage.svg (regenerar)
 *
 * Dois importadores, escolhidos por `importador`:
 *   - oficial: o importador do próprio Studio (ImportFromEcm3ToBpmn2FileReader), pela ponte Java de
 *     src/flow/ponte-importador. Exige o cache do Studio e um Java x64;
 *   - fluiggers: o importador em TypeScript do fork da Fluiggers (`fluig-bpmn import`, vendor/fluiggers-fork), sem
 *     Java nem Studio. Os portões dele (validação do editor, ids e ida e volta pelo gerador TS) rodam na CLI;
 *   - comparar (padrão durante o período comparando, 6.1 do plano): roda os dois, compara
 *     (comparar-importador.js) e grava o do Studio; sem Studio ou Java, grava o TS com W_IMPORTADOR_SEM_GABARITO.
 * Antes de gravar no projeto, o .process passa pela validação do vendor 3.0.1 e pela conferência de que todo número
 * de atividade e de ligação do ECM30 aparece num id do .process.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroFluxo } from './erro.js';
import { VERSOES_ALVO } from './spec.js';
import { carregarFluiggers } from './fluiggers.js';
import { CONVERSORES, IMPORTADORES, conferirConversor, conferirImportador, dirCache, importadorParaVersao } from './conversor.js';
import { OPCOES_EXECUCAO, argumentosImportador, conferirJavaImportador, executarPadrao, resolverJavaImportador } from './java.js';
import { gravarAtomico, gravarRecursos, moverParaBackup, regenerar } from './regenerar.js';
import { caminhoCliImportador, carregarGeradorEcm30, VERSAO_GERADOR } from './fluiggers-fork.js';
import { categoriasDe, compararImportacoes, raiasNaOrdemDe } from './comparar-importador.js';

export { ErroFluxo };

export const DIR_PONTE_IMPORTADOR = join(dirname(fileURLToPath(import.meta.url)), 'ponte-importador');
// gerado por `node scripts/compilar-ponte-importador.mjs` (javac 1.8.0_492)
export const HASHES_PONTE_IMPORTADOR = Object.freeze({
  'ImportadorBridge.java': 'e1558e7b74f1dd9162e1aa6a0a0588d0815041bbec2a27c0db38ffd5a45315a1',
  'classes/ImportadorBridge$1.class': '2e9023becafe5cecd37c0d019514be26d14433c6afc542bc18d7a0a350166f84',
  'classes/ImportadorBridge$2.class': 'b3803dd63a663d39d0560adf0d83fcb4422e28b94c6aee480b4273a3b4e35cc9',
  'classes/ImportadorBridge.class': '430f0160d9167e2396b1773a98fafb937d4a968fa6767bbd99f69b423d463741',
  'classes/com/fluig/bpm/utils/ProjectUtils.class': 'c4eeeae61026f7b564a9343da4cf63f96127fc0f03fca88726d5b8adae524d81',
  'classes/com/totvs/tds/ecm/designer/eclipse/preferences/BpmnPreferencesUtil.class': '34b19444a0d451af1f6587eff54b0d553118d44c3d928f7a619087ee84c4f8d7',
  'com/fluig/bpm/utils/ProjectUtils.java': '139e2050a4ae2daf53264303bfe0271d92a72e46c0e6590eaa5c708cb61b6e4c',
  'com/totvs/tds/ecm/designer/eclipse/preferences/BpmnPreferencesUtil.java': '5960c0a949bb7cf5a0d32a7e2efe63104c2932036ce2e2b8f89d7ac1e3b2cadf',
});

// o Fluig aceita espaço no processId ("Emissao cracha") e o Studio grava "Emissao cracha.process":
// aqui só se recusa o que é perigoso num nome de arquivo
const RE_PROCESS_ID_RUIM = /[/\\:*?"<>|\u0000-\u001f]|^\s|\s$|^\.+$/;
const DICA_INSTALAR = 'fluig-mcp instalar-conversor --baixar 1.8.2.0 (instala o conversor e o importador)  ou  --de <pasta plugins | zip> de um Studio';

/** Confere o SHA-256 das fontes e classes da ponte e devolve o caminho de `classes/`. */
export function conferirPonteImportador({ dir = DIR_PONTE_IMPORTADOR, hashes = HASHES_PONTE_IMPORTADOR } = {}) {
  const nomes = Object.keys(hashes);
  if (!nomes.some((n) => n.startsWith('classes/'))) {
    throw new ErroFluxo('E_PONTE', 'Ponte do importador sem classes compiladas na tabela de hashes. Rode: node scripts/compilar-ponte-importador.mjs');
  }
  for (const nome of nomes) {
    let bytes;
    try {
      bytes = readFileSync(join(dir, ...nome.split('/')));
    } catch {
      bytes = null;
    }
    const obtido = bytes ? createHash('sha256').update(bytes).digest('hex') : 'ausente';
    if (obtido !== hashes[nome]) {
      throw new ErroFluxo(
        'E_PONTE',
        `Ponte do importador: ${nome} não confere (SHA-256 esperado ${hashes[nome]}, obtido ${obtido}). Restaure o arquivo do Git ou recompile com node scripts/compilar-ponte-importador.mjs.`
      );
    }
  }
  return join(dir, 'classes');
}

/** processId do <ProcessDefinition>. */
export function processIdDoXml(xml) {
  const m = /<processDefinitionPK>[\s\S]*?<processId>([^<]+)<\/processId>/.exec(xml);
  return m ? m[1].trim() : null;
}

/** Números das atividades (ProcessState) e das ligações (ProcessLink) do ECM30. */
export function numerosDoXml(xml) {
  const estados = [...xml.matchAll(/<processStatePK>[\s\S]*?<sequence>(\d+)<\/sequence>[\s\S]*?<\/processStatePK>/g)].map((m) => Number(m[1]));
  const ligacoes = [...xml.matchAll(/<processLinkPK>[\s\S]*?<linkSequence>(\d+)<\/linkSequence>[\s\S]*?<\/processLinkPK>/g)].map((m) => Number(m[1]));
  return { estados: [...new Set(estados)].sort((a, b) => a - b), ligacoes: [...new Set(ligacoes)].sort((a, b) => a - b) };
}

/** bpmnType dos eventos intermediários de link: o par "envia" → "recebe" não vira fluxo desenhado no .process. */
const LINK_ENVIA = '36';
const LINK_RECEBE = '42';

/** Ligações do ECM30 entre um evento de link "envia" e um "recebe" (o Studio guarda o par no evento, não num fluxo). */
export function ligacoesDeLink(xml) {
  const tipo = new Map();
  for (const m of xml.matchAll(/<ProcessState>([\s\S]*?)<\/ProcessState>/g)) {
    const seq = /<processStatePK>[\s\S]*?<sequence>(\d+)<\/sequence>/.exec(m[1]);
    const t = /<bpmnType>(\d+)<\/bpmnType>/.exec(m[1]);
    if (seq && t) tipo.set(seq[1], t[1]);
  }
  const saida = new Set();
  for (const m of xml.matchAll(/<ProcessLink>([\s\S]*?)<\/ProcessLink>/g)) {
    const l = /<linkSequence>(\d+)<\/linkSequence>/.exec(m[1]);
    const de = /<initialStateSequence>(\d+)<\/initialStateSequence>/.exec(m[1]);
    const para = /<finalStateSequence>(\d+)<\/finalStateSequence>/.exec(m[1]);
    if (l && de && para && tipo.get(de[1]) === LINK_ENVIA && tipo.get(para[1]) === LINK_RECEBE) saida.add(Number(l[1]));
  }
  return saida;
}

/**
 * Portão final: o ECM30 que o conversor oficial gera do .process importado tem exatamente os números de
 * atividades e de ligações do servidor.
 */
export function conferirNumerosRegenerados(xmlServidor, xmlRegenerado) {
  const a = numerosDoXml(xmlServidor);
  const b = numerosDoXml(xmlRegenerado);
  const dif = (x, y) => x.filter((n) => !y.includes(n));
  const partes = [
    ['atividades só no servidor', dif(a.estados, b.estados)],
    ['atividades só no regenerado', dif(b.estados, a.estados)],
    ['ligações só no servidor', dif(a.ligacoes, b.ligacoes)],
    ['ligações só no regenerado', dif(b.ligacoes, a.ligacoes)],
  ].filter(([, l]) => l.length);
  if (partes.length) {
    throw new ErroFluxo(
      'E_IMPORTADOR_IDS',
      `O ECM30 gerado do .process importado não tem os mesmos números do servidor (${partes.map(([r, l]) => `${r}: ${l.join(', ')}`).join('; ')}). Nada foi gravado no projeto.`
    );
  }
}

/** Tags do .process que viram ProcessState no ECM30, e as que nunca viram (numeração própria). */
const TAGS_ATIVIDADE = new Set(['BpmnStartEvent', 'BpmnTask', 'BpmnEndEvent', 'BpmnGateway', 'BpmnIntermediateEvent', 'BpmnSubProcess']);
const TAGS_SEM_ATIVIDADE = new Set(['BpmnProcess', 'BpmnSwimLane', 'BpmnPool']);

const digitos = (id) => {
  const m = /(\d+)$/.exec(String(id || ''));
  return m ? Number(m[1]) : null;
};

/**
 * Portões do .process importado: o vendor lê e valida sem erro, e cada número do ECM30 vira um id
 * (menos as ligações entre eventos de link, que não têm fluxo; essas valem null e são conferidas pelo
 * portão final, conferirNumerosRegenerados). Devolve { atividades: {número: id}, ligacoes: {número: id|null} }.
 * Com `tolerarAusentes` (importador TS, cujos portões de ids já rodaram na CLI do fork com as exceções dela: estado
 * que o Studio não cria, ligação descartada), o que falta vale null em vez de recusar.
 */
export function conferirImportado(texto, xml, { tolerarAusentes = false } = {}) {
  const F = carregarFluiggers();
  const parsed = F.parseProcess(texto);
  if (!parsed || parsed.supported === false) {
    throw new ErroFluxo('E_IMPORTADOR_PROCESS_INVALIDO', 'O .process importado não é um .process suportado pela Fluiggers 3.0.1.');
  }
  const erros = F.validateProcess(parsed).errors || [];
  if (erros.length) {
    throw new ErroFluxo(
      'E_IMPORTADOR_PROCESS_INVALIDO',
      `O .process importado não passou na validação da Fluiggers:\n- ${erros.map((e) => `${e.code}: ${e.message || e.title || ''}`.trim()).join('\n- ')}`
    );
  }
  const { estados, ligacoes } = numerosDoXml(xml);
  const porNumero = (lista) => {
    const m = new Map();
    for (const e of lista) {
      const n = digitos(e.id);
      if (n !== null && !m.has(n)) m.set(n, e.id);
    }
    return m;
  };
  // raias e pools têm numeração própria (bpmnswimlane3 não é a atividade 3): primeiro os tipos que viram
  // atividade no Fluig, depois os demais elementos (documento, anotação, grupo)
  const elementosDoTipo = (tags) => porNumero((parsed.elements || []).filter((e) => tags(e.tag)));
  const atividadesDiretas = elementosDoTipo((t) => TAGS_ATIVIDADE.has(t));
  const outros = elementosDoTipo((t) => !TAGS_ATIVIDADE.has(t) && !TAGS_SEM_ATIVIDADE.has(t));
  const elementos = new Map([...outros, ...atividadesDiretas]);
  const fluxos = porNumero(parsed.flows || []);
  const deLink = ligacoesDeLink(xml);
  const faltaAtividade = estados.filter((n) => !elementos.has(n));
  const faltaLigacao = ligacoes.filter((n) => !fluxos.has(n) && !deLink.has(n));
  if ((faltaAtividade.length || faltaLigacao.length) && !tolerarAusentes) {
    throw new ErroFluxo(
      'E_IMPORTADOR_IDS',
      `O .process importado não manteve os números do servidor. ${faltaAtividade.length ? `Atividades sem id com o número: ${faltaAtividade.join(', ')}. ` : ''}${faltaLigacao.length ? `Ligações sem id com o número: ${faltaLigacao.join(', ')}.` : ''}`.trim()
    );
  }
  return {
    atividades: Object.fromEntries(estados.map((n) => [n, elementos.has(n) ? elementos.get(n) : null])),
    ligacoes: Object.fromEntries(ligacoes.map((n) => [n, fluxos.has(n) ? fluxos.get(n) : null])),
  };
}

async function lerSeExiste(caminho) {
  try {
    return await readFile(caminho);
  } catch {
    return null;
  }
}

async function listarArquivos(dir) {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name).sort();
  } catch {
    return [];
  }
}

/** Última linha não vazia do stdout da ponte, como JSON. Processo sem atividades → E_IMPORTADOR_VAZIO. */
function lerResultadoPonte(stdout, processId) {
  const linhas = String(stdout || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let r = null;
  try {
    r = JSON.parse(linhas[linhas.length - 1]);
  } catch {
    r = null;
  }
  if (r && r.ok === true) return r;
  if (r && r.ok === false && r.codigo === 'vazio') {
    throw new ErroFluxo('E_IMPORTADOR_VAZIO', `O processo ${processId} não tem nenhuma atividade no servidor; não há o que importar.`);
  }
  throw new ErroFluxo('E_IMPORTADOR_STUDIO_FALHOU', `A ponte do importador não devolveu o resultado esperado. Saída: ${String(stdout || '').slice(-500)}`);
}

// Recusa do Studio: o importador lançou uma exceção ao ler o ECM30 (o conteúdo não serve para ele) →
// E_IMPORTADOR_FALHOU. Qualquer outra coisa é falha do Studio, não do conteúdo → E_IMPORTADOR_STUDIO_FALHOU:
// timeout ou processo morto, saída sem código numérico (spawn, maxBuffer), erro da JVM ou de classe (…Error,
// ClassNotFoundException), saída sem exceção no main.
const RE_EXCECAO_MAIN = /Exception in thread "main" ([\w.$]+)/;
const RE_EXCECAO_AMBIENTE = /(Error|ClassNotFoundException)$/;
export function studioRecusou(e) {
  if (!e || e.killed || e.signal || typeof e.code !== 'number') return false;
  const m = RE_EXCECAO_MAIN.exec(String(e.stderr || ''));
  return Boolean(m) && !RE_EXCECAO_AMBIENTE.test(m[1]);
}

const carimboDe = (d) => d.toISOString().replace(/[:.]/g, '-');

/**
 * Copia scripts ou literais da importação para o projeto. Novo: cria. Igual: nada. Diferente: mantém
 * o local e avisa; com `sobrescrever`, faz backup em .resources/.backups e troca. `conteudo` é sempre a
 * versão do servidor.
 */
async function copiarPasta({ origem, destino, dirBackups, sobrescrever, carimbo, rotulo, avisos }) {
  const saida = [];
  for (const nome of await listarArquivos(origem)) {
    const buf = await readFile(join(origem, nome));
    const alvo = join(destino, nome);
    const atual = await lerSeExiste(alvo);
    if (atual === null) {
      await mkdir(destino, { recursive: true });
      await gravarAtomico(alvo, buf);
      saida.push({ arquivo: alvo, acao: 'criado', conteudo: buf.toString('utf8') });
    } else if (atual.equals(buf)) {
      saida.push({ arquivo: alvo, acao: 'igual', conteudo: buf.toString('utf8') });
    } else if (sobrescrever) {
      await mkdir(dirBackups, { recursive: true });
      const backup = join(dirBackups, `${nome}.${carimbo}.bak`);
      await copyFile(alvo, backup);
      await gravarAtomico(alvo, buf);
      saida.push({ arquivo: alvo, acao: 'substituido', backup, conteudo: buf.toString('utf8') });
    } else {
      saida.push({ arquivo: alvo, acao: 'mantido', conteudo: buf.toString('utf8') });
      avisos.push({
        codigo: 'W_SCRIPT_LOCAL_DIFERENTE',
        mensagem: `${rotulo} ${nome}: a versão local difere da do servidor e foi mantida (use sobrescrever=true para trocar, com backup).`,
        caminho: alvo,
      });
    }
  }
  return saida;
}

/** Importadores de `importarEcm30` (plano-importador-ts.md, 6.1). `comparar` é o padrão até a Etapa 7. */
export const IMPORTADORES_MODO = Object.freeze(['comparar', 'fluiggers', 'oficial']);
export const IMPORTADOR_PADRAO = 'comparar';

/**
 * Código da CLI `fluig-bpmn import` → código do mcp-fluig (tabela da seção 5.5 do plano). Os demais `E_IMPORTADOR_*`,
 * `E_PROCESS_ID` e `E_VERSAO` são os mesmos; o que não estiver aqui vira E_IMPORTADOR_FALHOU.
 */
const CODIGOS_CLI = Object.freeze({
  E_IMPORTADOR_ECM30: 'E_ECM30_INVALIDO',
  E_ECM30_INVALIDO: 'E_ECM30_INVALIDO',
  E_IMPORTADOR_VAZIO: 'E_IMPORTADOR_VAZIO',
  E_IMPORTADOR_PROCESS_INVALIDO: 'E_IMPORTADOR_PROCESS_INVALIDO',
  E_IMPORTADOR_IDS: 'E_IMPORTADOR_IDS',
  E_IMPORTADOR_IDA_E_VOLTA: 'E_IMPORTADOR_IDA_E_VOLTA',
  E_IMPORTADOR_NOME_INVALIDO: 'E_IMPORTADOR_NOME_INVALIDO',
  E_PROCESS_ID: 'E_PROCESS_ID',
  E_VERSAO: 'E_VERSAO',
});
export const codigoDaCli = (code) => CODIGOS_CLI[code] || 'E_IMPORTADOR_FALHOU';

/** Falhas de ambiente do Studio (sem cache, sem Java x64, ponte ou cache adulterados): no `comparar`, viram "sem gabarito". */
const CODIGOS_SEM_GABARITO = new Set(['E_IMPORTADOR_AUSENTE', 'E_IMPORTADOR_CACHE', 'E_IMPORTADOR_PLATAFORMA', 'E_PONTE', 'E_CONVERSOR_AUSENTE', 'E_CONVERSOR_CACHE', 'E_HASH', 'E_FONTE']);
export const ehFaltaDeGabarito = (codigo) => /^E_JAVA_/.test(String(codigo)) || CODIGOS_SEM_GABARITO.has(codigo);

// eventId do ECM30 vira nome de arquivo (<processId>.<eventId>.js): sem pasta, "..", controle ou proibido no Windows
const RE_NOME_EVENTO_RUIM = /[/\\:*?"<>|\u0000-\u001f\u007f]|^\s|\s$/;
const ENTIDADES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decodificar = (t) =>
  t.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTIDADES[e] ?? m
  );

/** Recusa, antes de qualquer importador rodar, evento cujo id não serve como nome de arquivo. */
export function conferirNomesEventos(xml) {
  for (const m of xml.matchAll(/<workflowProcessEventPK>[\s\S]*?<eventId>([^<]*)<\/eventId>/g)) {
    const id = decodificar(m[1]);
    if (!id || RE_NOME_EVENTO_RUIM.test(id) || id.includes('..')) {
      throw new ErroFluxo(
        'E_IMPORTADOR_NOME_INVALIDO',
        `Evento "${id}" do ECM30 não serve como nome de arquivo (pasta, "..", caractere de controle ou caractere proibido). Nada foi gravado.`
      );
    }
  }
}

const lerPasta = async (dir) => Promise.all((await listarArquivos(dir)).map(async (nome) => ({ nome, conteudo: await readFile(join(dir, nome), 'utf8') })));

/** Importador do Studio, pela ponte Java, num temporário: `<dir>/workflow/{diagrams,scripts,literals}`. */
async function produzirStudio(xml, { dir, processId, versaoAlvo, base, servidor, opcoes, executar, plataforma }) {
  const sel = importadorParaVersao(versaoAlvo, { cache: base });
  if (!sel) {
    throw new ErroFluxo('E_IMPORTADOR_AUSENTE', `Importador do Studio ${versaoAlvo === '2.0' ? '2.0.0.2' : '1.8.2.0'} não instalado. Rode: ${DICA_INSTALAR}`);
  }
  const avisos = sel.aviso ? [sel.aviso] : [];
  const classesPonte = conferirPonteImportador(opcoes._dirPonteImportador ? { dir: opcoes._dirPonteImportador, hashes: opcoes._hashesPonteImportador } : {});
  const conv = await conferirConversor(sel.dirStudio, sel.versaoStudio, { tabela: opcoes._tabela || CONVERSORES });
  const imp = await conferirImportador(sel.dirImportador, sel.versaoStudio, { tabela: opcoes._tabelaImportador || IMPORTADORES, plataforma });
  const caminhoJava = await resolverJavaImportador({ javaImportador: opcoes.javaImportador, plataforma, executar });
  const infoJava = await conferirJavaImportador(caminhoJava, { executar });

  await mkdir(dir, { recursive: true });
  const entrada = join(dir, `${processId}.ecm30.xml`);
  // o decoder do Studio exige que o texto comece em <list>: sem prólogo nem comentário antes
  await writeFile(entrada, xml.replace(/^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*/, ''), 'utf8');
  const pasta = join(dir, 'saida');
  await mkdir(pasta, { recursive: true });
  const args = argumentosImportador({
    major: infoJava.major,
    plataforma,
    classpath: [classesPonte, ...conv.classpath, ...imp.classpath, conv.xstream],
    entrada,
    pastaSaida: pasta,
    processId,
    servidor,
  });
  let r;
  try {
    r = await executar(caminhoJava, args, { ...OPCOES_EXECUCAO, cwd: dir });
  } catch (e) {
    const stderr = String((e && e.stderr) || '');
    if (studioRecusou(e)) throw new ErroFluxo('E_IMPORTADOR_FALHOU', `O importador do Studio recusou o ECM30: ${e.message}\n${stderr.slice(-2000)}`.trimEnd());
    const como = e && (e.killed || e.signal) ? ` (interrompido${e.signal ? ` por ${e.signal}` : ''}; o limite é ${OPCOES_EXECUCAO.timeout / 1000} s)` : '';
    throw new ErroFluxo('E_IMPORTADOR_STUDIO_FALHOU', `O importador do Studio falhou${como}: ${e && e.message}\n${stderr.slice(-2000)}`.trimEnd());
  }
  const resultado = lerResultadoPonte(r && r.stdout, processId);
  const dirWf = join(pasta, 'workflow');
  const processBuf = await lerSeExiste(join(dirWf, 'diagrams', `${processId}.process`));
  if (!processBuf) throw new ErroFluxo('E_IMPORTADOR_STUDIO_FALHOU', 'O importador terminou sem gravar o .process.');
  if (resultado.desconhecidos && resultado.desconhecidos.length) {
    avisos.push({
      codigo: 'W_IMPORTADOR_ITENS_DESCONHECIDOS',
      mensagem: `O Studio ${sel.versaoStudio} não reconhece ${resultado.desconhecidos.join(', ')}; esses itens não vão para o .process e se perdem se a versão for publicada a partir dele.`,
    });
  }
  if (resultado.subprocessos && resultado.subprocessos.length) {
    avisos.push({ codigo: 'W_IMPORTADOR_SUBPROCESSOS', mensagem: `Subprocessos referenciados (não importados junto): ${resultado.subprocessos.join(', ')}.` });
  }
  return {
    origem: 'studio',
    dirWf,
    processBuf,
    texto: processBuf.toString('utf8'),
    formId: resultado.formId,
    avisos,
    versaoStudio: sel.versaoStudio,
    java: { caminho: caminhoJava, ...infoJava },
  };
}

/**
 * Importador TS do fork (`fluig-bpmn import`, sem --project: devolve os textos e não grava), num temporário com o
 * mesmo arranjo do Studio. Sempre com --fluig-version e --server-id: os padrões da CLI (2.0 e fluig-bpmn) não são
 * os do mcp-fluig.
 */
async function produzirTs(xml, { dir, processId, versaoAlvo, servidor, opcoes }) {
  const executar = opcoes._executarTs || executarPadrao;
  await mkdir(dir, { recursive: true });
  const entrada = join(dir, 'entrada.ecm30.xml');
  await writeFile(entrada, xml, 'utf8');
  let cli;
  try {
    cli = caminhoCliImportador();
  } catch (e) {
    throw new ErroFluxo('E_VENDOR', e.message);
  }
  const args = [cli, 'import', entrada, '--fluig-version', versaoAlvo, '--server-id', servidor];
  let stdout;
  try {
    stdout = (await executar(process.execPath, args, { ...OPCOES_EXECUCAO, cwd: dir })).stdout;
  } catch (e) {
    stdout = e && e.stdout; // a CLI sai com código 1 em erro e o JSON vem no stdout
    if (!stdout) throw new ErroFluxo('E_IMPORTADOR_FALHOU', `O importador TS falhou: ${e && e.message}\n${String((e && e.stderr) || '').slice(-2000)}`.trimEnd());
  }
  let j;
  try {
    j = JSON.parse(String(stdout));
  } catch {
    throw new ErroFluxo('E_IMPORTADOR_FALHOU', `O importador TS não devolveu JSON. Saída: ${String(stdout).slice(-500)}`);
  }
  if (!j || j.ok !== true) {
    throw new ErroFluxo(codigoDaCli(j && j.code), `Importador TS${j && j.code ? ` (${j.code})` : ''}: ${(j && j.error) || 'falhou sem mensagem'}`);
  }
  if (j.processId !== processId) throw new ErroFluxo('E_PROCESS_ID', `O importador TS leu o processo "${j.processId}", não "${processId}".`);
  if (typeof j.process !== 'string' || !Array.isArray(j.scripts) || !Array.isArray(j.literals)) {
    throw new ErroFluxo('E_IMPORTADOR_FALHOU', 'O importador TS devolveu um resultado sem process, scripts ou literals.');
  }
  const dirWf = join(dir, 'workflow');
  const gravarEm = async (sub, nome, conteudo) => {
    const pasta = join(dirWf, sub);
    const alvo = resolve(pasta, nome);
    if (dirname(alvo) !== resolve(pasta) || RE_NOME_EVENTO_RUIM.test(nome)) {
      throw new ErroFluxo('E_IMPORTADOR_NOME_INVALIDO', `"${nome}" sairia da pasta ${sub}. Nada foi gravado.`);
    }
    await mkdir(pasta, { recursive: true });
    await writeFile(alvo, conteudo, 'utf8');
  };
  const processBuf = Buffer.from(j.process, 'utf8');
  await gravarEm('diagrams', `${processId}.process`, processBuf);
  for (const s of j.scripts) await gravarEm('scripts', s.name, s.content);
  for (const l of j.literals) await gravarEm('literals', l.name, l.content);
  const avisos = (j.warnings || []).map((w) => (typeof w === 'string' ? { codigo: 'W_IMPORTADOR', mensagem: w } : { codigo: w.code || 'W_IMPORTADOR', mensagem: w.message }));
  if (j.subprocesses && j.subprocesses.length) {
    avisos.push({ codigo: 'W_IMPORTADOR_SUBPROCESSOS', mensagem: `Subprocessos referenciados (não importados junto): ${j.subprocesses.join(', ')}.` });
  }
  return { origem: 'fluiggers', dirWf, processBuf, texto: j.process, formId: j.formId, avisos, gates: j.gates || null };
}

/** ECM30 que o gerador TS faz de um .process (texto) com os eventos da pasta dele; erro vira { erro }. */
function gerarEcm30Ts(texto, caminhoProcess, processId, versaoAlvo) {
  try {
    const G = carregarGeradorEcm30();
    return { xml: String(G.generateEcm30({ processText: texto, baseName: processId, events: G.readEcm30Events(caminhoProcess) }, VERSAO_GERADOR[versaoAlvo]).xml) };
  } catch (e) {
    return { erro: String((e && e.message) || e) };
  }
}

/**
 * Uma linha por comparação em <cache>/importador-comparacoes.jsonl (ou em `registro`; `false` desliga): sem nome de
 * processo, o hash do ECM30 basta para recontar.
 */
async function registrarComparacao(base, registro, linha) {
  if (registro === false) return;
  const arquivo = typeof registro === 'string' && registro ? resolve(registro) : join(base, 'importador-comparacoes.jsonl');
  try {
    await mkdir(dirname(arquivo), { recursive: true });
    await appendFile(arquivo, `${JSON.stringify(linha)}\n`, 'utf8');
  } catch {
    /* o registro é auxiliar: falha ao gravar não impede a importação */
  }
}

/** Modo comparar: roda os dois importadores, compara e escolhe o que gravar (o do Studio, havendo). */
async function compararImportadores(xml, ctx) {
  const { tmp, processId, versaoAlvo, base, raiz, agora } = ctx;
  const t0 = Date.now();
  let ts = null;
  let erroTs = null;
  try {
    ts = await produzirTs(xml, { ...ctx, dir: join(tmp, 'fluiggers') });
  } catch (e) {
    // no comparar, nenhuma falha do TS pode impedir a importação pelo Studio
    erroTs = e instanceof ErroFluxo ? e : new ErroFluxo('E_IMPORTADOR_FALHOU', `O importador TS falhou: ${(e && e.message) || e}`);
  }
  const t1 = Date.now();
  let st = null;
  let erroSt = null;
  try {
    st = await produzirStudio(xml, { ...ctx, dir: join(tmp, 'studio') });
  } catch (e) {
    // no comparar, nenhuma falha do Studio derruba a importação pelo TS
    erroSt = e instanceof ErroFluxo ? e : new ErroFluxo('E_IMPORTADOR_STUDIO_FALHOU', `O importador do Studio falhou: ${(e && e.message) || e}`);
  }
  const tempoMs = { fluiggers: t1 - t0, studio: Date.now() - t1 };
  const semGabarito = Boolean(erroSt) && ehFaltaDeGabarito(erroSt.codigo);
  // o Studio caiu (timeout, JVM, ambiente): não há gabarito nesta rodada, e não conta como divergência
  const studioFalhou = Boolean(erroSt) && erroSt.codigo === 'E_IMPORTADOR_STUDIO_FALHOU';
  const linha = {
    data: agora().toISOString(),
    versaoAlvo,
    ecm30Sha256: createHash('sha256').update(xml).digest('hex'),
    igual: null,
    categorias: [],
    gravado: null,
    codigos: { fluiggers: erroTs ? erroTs.codigo : null, studio: erroSt ? erroSt.codigo : null },
    tempoMs,
  };

  if (!ts && !st) {
    // sem gabarito ou com o Studio fora do ar, vale o erro do TS; os dois recusando, o do Studio (o padrão)
    const semComparar = semGabarito || studioFalhou;
    linha.igual = semComparar ? null : erroTs.codigo === erroSt.codigo;
    if (!semComparar && !linha.igual) linha.categorias = ['erro'];
    await registrarComparacao(base, ctx.opcoes.registro, linha);
    throw semComparar ? erroTs : erroSt;
  }

  let comparacao;
  const avisos = [];
  let escolhido;
  if (ts && st) {
    const caminho = (p) => join(p.dirWf, 'diagrams', `${processId}.process`);
    const studioOrdenado = raiasNaOrdemDe(st.texto, ts.texto);
    const eA = gerarEcm30Ts(studioOrdenado, caminho(st), processId, versaoAlvo);
    const eB = gerarEcm30Ts(ts.texto, caminho(ts), processId, versaoAlvo);
    const lado = async (p) => ({ process: p.texto, scripts: await lerPasta(join(p.dirWf, 'scripts')), literais: await lerPasta(join(p.dirWf, 'literals')), formId: p.formId });
    const ecm30 = eA.erro || eB.erro ? (eA.erro && eB.erro ? null : { erro: `o gerador TS recusou o .process ${eA.erro ? 'do Studio' : 'do TS'}: ${eA.erro || eB.erro}` }) : { studio: eA.xml, ts: eB.xml };
    comparacao = { ...compararImportacoes({ studio: await lado(st), ts: await lado(ts), ecm30 }), tempoMs };
    escolhido = st;
  } else if (ts) {
    escolhido = ts;
    if (semGabarito) {
      comparacao = { igual: null, bytesIguais: null, diferencas: [], semGabarito: `${erroSt.codigo}: ${erroSt.message}`, tempoMs };
      avisos.push({
        codigo: 'W_IMPORTADOR_SEM_GABARITO',
        mensagem: `Sem o importador do Studio para comparar (${erroSt.codigo}). Gravado o resultado do importador TS, que passou nos portões dele.`,
      });
    } else if (studioFalhou) {
      comparacao = { igual: null, bytesIguais: null, diferencas: [], studioFalhou: erroSt.message, tempoMs };
      avisos.push({
        codigo: 'W_IMPORTADOR_STUDIO_FALHOU',
        mensagem: `O importador do Studio falhou sem julgar o ECM30 (${erroSt.message.split('\n')[0]}). Gravado o resultado do importador TS, que passou nos portões dele; não conta como divergência.`,
      });
    } else {
      comparacao = { igual: false, bytesIguais: false, diferencas: [{ categoria: 'erro', detalhe: `o Studio recusou (${erroSt.codigo}): ${erroSt.message}` }], tempoMs };
    }
  } else {
    escolhido = st;
    comparacao = { igual: false, bytesIguais: false, diferencas: [{ categoria: 'erro', detalhe: `o importador TS recusou (${erroTs.codigo}): ${erroTs.message}` }], tempoMs };
  }

  if (comparacao.igual === false) {
    const categorias = categoriasDe(comparacao.diferencas);
    avisos.push({
      codigo: 'W_IMPORTADOR_DIVERGE',
      mensagem: `O importador TS e o do Studio divergem (${categorias.join(', ')}): ${comparacao.diferencas
        .slice(0, 3)
        .map((d) => d.detalhe)
        .join('; ')}${comparacao.diferencas.length > 3 ? '; …' : ''}. Gravado o do ${escolhido.origem === 'studio' ? 'Studio' : 'importador TS (o Studio recusou)'}.`,
    });
    if (raiz !== null) comparacao.pasta = await guardarComparacao(raiz, processId, agora(), { st, ts, comparacao });
  }
  linha.igual = comparacao.igual;
  linha.categorias = categoriasDe(comparacao.diferencas);
  linha.gravado = escolhido.origem;
  await registrarComparacao(base, ctx.opcoes.registro, linha);
  return { escolhido, comparacao, avisos, studio: st };
}

/** Guarda os dois .process e as diferenças em workflow/.resources/.comparacao/<processId>.<carimbo>/ (fora do git). */
async function guardarComparacao(raiz, processId, quando, { st, ts, comparacao }) {
  const dirComp = join(raiz, 'workflow', '.resources', '.comparacao');
  const dir = join(dirComp, `${processId}.${carimboDe(quando)}`);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dirComp, '.gitignore'), '*\n', 'utf8');
    if (st) await writeFile(join(dir, `${processId}.studio.process`), st.processBuf);
    if (ts) await writeFile(join(dir, `${processId}.fluiggers.process`), ts.processBuf);
    await writeFile(join(dir, 'diferencas.json'), `${JSON.stringify(comparacao.diferencas, null, 2)}\n`, 'utf8');
    return dir;
  } catch {
    return null;
  }
}

/**
 * @param {string} xml ECM30 do processo (fluig_flow_read / exportProcessXml)
 * @param {{versaoAlvo?: '1.8.2'|'2.0', processId?: string, projeto?: string, sobrescrever?: boolean,
 *          importador?: 'comparar'|'fluiggers'|'oficial', registro?: string|false, servidor?: string, cache?: string,
 *          javaImportador?: string, java?: string, executar?: Function, agora?: Function, plataforma?: string}} opcoes
 */
export async function importarEcm30(xml, opcoes = {}) {
  const { versaoAlvo = '1.8.2', projeto, sobrescrever = false, servidor = 'fluig-mcp', cache, java, agora = () => new Date() } = opcoes;
  const importador = opcoes.importador || IMPORTADOR_PADRAO;
  const executar = opcoes.executar || executarPadrao;
  const plataforma = opcoes.plataforma || process.platform;
  if (!VERSOES_ALVO.includes(versaoAlvo)) throw new ErroFluxo('E_VERSAO', `versaoAlvo "${versaoAlvo}" inválida; use 1.8.2 ou 2.0.`);
  if (!IMPORTADORES_MODO.includes(importador)) {
    throw new ErroFluxo('E_IMPORTADOR_MODO', `importador "${importador}" inválido; use ${IMPORTADORES_MODO.join(', ')}.`);
  }
  if (typeof xml !== 'string' || !/^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<list/.test(xml) || !xml.includes('<ProcessDefinition>')) {
    throw new ErroFluxo('E_ECM30_INVALIDO', 'A entrada não parece um ECM30 de processo (esperado <list> com ProcessDefinition).');
  }
  const doXml = processIdDoXml(xml);
  const processId = opcoes.processId || doXml;
  if (!processId || RE_PROCESS_ID_RUIM.test(processId) || processId.includes('..')) {
    throw new ErroFluxo('E_PROCESS_ID', `processId "${processId}" não serve como nome de arquivo (tem / \\ : * ? " < > |, caractere de controle, .. ou espaço nas pontas).`);
  }
  if (doXml && doXml !== processId) {
    throw new ErroFluxo('E_PROCESS_ID', `O ECM30 é do processo "${doXml}", não de "${processId}".`);
  }
  conferirNomesEventos(xml);

  let raiz = null;
  if (projeto !== undefined && projeto !== null && projeto !== '') {
    if (typeof projeto !== 'string' || !isAbsolute(projeto)) {
      throw new ErroFluxo('E_PROJETO', `projeto precisa ser um caminho absoluto (recebido: ${String(projeto)}).`);
    }
    raiz = resolve(projeto);
    let ehPasta = false;
    try {
      ehPasta = (await stat(raiz)).isDirectory();
    } catch {
      ehPasta = false;
    }
    if (!ehPasta) throw new ErroFluxo('E_PROJETO', `A pasta do projeto não existe: ${raiz}.`);
  }

  const base = cache ? resolve(cache) : dirCache();
  const tmp = await mkdtemp(join(tmpdir(), 'fluig-importar-'));
  try {
    const ctx = { tmp, processId, versaoAlvo, base, servidor, opcoes, executar, plataforma, raiz, agora };
    let escolhido;
    let comparacao = null;
    let studio = null;
    const avisos = [];
    if (importador === 'oficial') {
      escolhido = studio = await produzirStudio(xml, { ...ctx, dir: join(tmp, 'studio') });
    } else if (importador === 'fluiggers') {
      escolhido = await produzirTs(xml, { ...ctx, dir: join(tmp, 'fluiggers') });
    } else {
      const c = await compararImportadores(xml, ctx);
      ({ escolhido, comparacao, studio } = c);
      avisos.push(...c.avisos);
    }
    avisos.unshift(...escolhido.avisos);
    const { dirWf: dirSaidaWf, processBuf, texto } = escolhido;
    const caminhoTmp = join(dirSaidaWf, 'diagrams', `${processId}.process`);
    const doStudio = escolhido.origem === 'studio';
    const ids = conferirImportado(texto, xml, { tolerarAusentes: !doStudio });

    const carimbo = agora();
    const regen = (caminho) =>
      regenerar(caminho, {
        versao: versaoAlvo,
        // o do Studio confere com o conversor oficial (como sempre); o do TS, com o gerador TS
        conversor: doStudio ? 'oficial' : 'fluiggers',
        cache: base,
        java,
        executar,
        agora: () => carimbo,
        // o SVG não é portão: falha do renderizador vira W_SVG_FALHOU e a importação segue
        svgOpcional: true,
        _renderizarSvg: opcoes._renderizarSvg,
        _tabela: opcoes._tabela,
        _dirPonte: opcoes._dirPonte,
      });

    // portão final, ainda no temporário. Studio: o conversor oficial devolve os números do servidor. TS: a CLI já
    // conferiu a ida e volta pelo gerador TS; processo sem evento final (roundTrip "aviso") não tem ECM30 nem SVG.
    let rg = null;
    if (doStudio) {
      rg = await regen(caminhoTmp);
      conferirNumerosRegenerados(xml, rg.ecm30.conteudo);
    } else if (!(escolhido.gates && escolhido.gates.roundTrip === 'aviso')) {
      rg = await regen(caminhoTmp);
    }

    const comum = {
      ok: true,
      processId,
      importador,
      gravado: escolhido.origem,
      versaoStudio: studio ? studio.versaoStudio : null,
      java: studio ? studio.java : null,
      formId: escolhido.formId,
      ids,
    };
    if (comparacao) comum.comparacao = comparacao;

    if (raiz === null) {
      return {
        ...comum,
        process: { caminho: null, conteudo: texto, bytes: processBuf.length, alterado: false, backup: null },
        scripts: (await listarArquivos(join(dirSaidaWf, 'scripts'))).map((nome) => ({ nome, conteudo: readFileSync(join(dirSaidaWf, 'scripts', nome), 'utf8') })),
        literais: (await listarArquivos(join(dirSaidaWf, 'literals'))).map((nome) => ({ nome, conteudo: readFileSync(join(dirSaidaWf, 'literals', nome), 'utf8') })),
        ecm30: rg ? { caminho: null, conteudo: rg.ecm30.conteudo, bytes: rg.ecm30.bytes } : null,
        svg: rg && rg.svg ? { caminho: null, conteudo: rg.svg.conteudo, bytes: rg.svg.bytes } : null,
        conversor: rg ? rg.conversor : null,
        avisos: [...avisos, ...(rg ? rg.avisos : [])],
      };
    }

    // grava no projeto: .process com a mesma política do gerarArtefatos
    const dirWf = join(raiz, 'workflow');
    const dirBackups = join(dirWf, '.resources', '.backups');
    const caminhoProcess = join(dirWf, 'diagrams', `${processId}.process`);
    const atual = await lerSeExiste(caminhoProcess);
    const igual = atual !== null && atual.equals(processBuf);
    if (atual !== null && !igual && !sobrescrever) {
      throw new ErroFluxo(
        'E_PROCESS_EXISTE',
        `${caminhoProcess} já existe e é diferente do importado. Nada foi gravado. Use sobrescrever=true (o atual vai para workflow/.resources/.backups).`
      );
    }
    const proc = { caminho: caminhoProcess, conteudo: texto, bytes: processBuf.length, alterado: false, backup: null };
    if (!igual) {
      await mkdir(dirname(caminhoProcess), { recursive: true });
      if (atual !== null) {
        await mkdir(dirBackups, { recursive: true });
        proc.backup = join(dirBackups, `${processId}.process.${carimboDe(carimbo)}.bak`);
        await copyFile(caminhoProcess, proc.backup);
      }
      await gravarAtomico(caminhoProcess, processBuf);
      proc.alterado = true;
    }
    const comuns = { dirBackups, sobrescrever, carimbo: carimboDe(carimbo), avisos };
    const scripts = await copiarPasta({ origem: join(dirSaidaWf, 'scripts'), destino: join(dirWf, 'scripts'), rotulo: 'Script', ...comuns });
    const literais = await copiarPasta({ origem: join(dirSaidaWf, 'literals'), destino: join(dirWf, 'literals'), rotulo: 'Literal', ...comuns });

    if (rg === null) {
      // sem ECM30 nem SVG para este .process (TS, processo sem evento final): os do projeto, se houver, são de um
      // .process anterior. Com o .process trocado, vão para .backups; igual ao gravado, ficam, com aviso.
      const dirRecursos = join(dirWf, '.resources');
      const anteriores = [`${processId}.ecm30.xml`, `${processId}.processimage.svg`];
      if (proc.alterado) {
        const movidos = [];
        for (const nome of anteriores) {
          const backup = await moverParaBackup(dirRecursos, join(dirRecursos, nome), nome, () => carimbo);
          if (backup) movidos.push(`${nome} → ${backup}`);
        }
        if (movidos.length) {
          avisos.push({
            codigo: 'W_RECURSOS_ANTERIORES_REMOVIDOS',
            mensagem: `Sem ECM30 nem SVG para o .process importado; os anteriores não correspondem a ele e foram para .backups: ${movidos.join('; ')}.`,
          });
        }
      } else {
        const existentes = [];
        for (const nome of anteriores) if ((await lerSeExiste(join(dirRecursos, nome))) !== null) existentes.push(nome);
        if (existentes.length) {
          avisos.push({
            codigo: 'W_RECURSOS_ANTERIORES_MANTIDOS',
            mensagem: `O .process importado é igual ao do projeto e não foi regenerado: ${existentes.join(' e ')} ficaram como estavam, de uma geração anterior.`,
          });
        }
      }
      return { ...comum, process: proc, scripts, literais, ecm30: null, svg: null, conversor: null, avisos };
    }
    // o conversor embute os scripts da pasta do projeto: se todos ficaram iguais aos do servidor, o ECM30 e o
    // SVG já conferidos no temporário valem para o projeto; com algum local mantido, gera de novo no projeto
    let rgProjeto;
    try {
      if ([...scripts, ...literais].every((a) => a.acao !== 'mantido')) {
        const avisosGravar = [];
        const g = await gravarRecursos(join(dirWf, '.resources'), processId, Buffer.from(rg.ecm30.conteudo, 'utf8'), rg.svg ? Buffer.from(rg.svg.conteudo, 'utf8') : null, { agora: () => carimbo, avisos: avisosGravar });
        rgProjeto = { ...g, conversor: rg.conversor, avisos: [...rg.avisos, ...avisosGravar] };
      } else {
        rgProjeto = await regen(caminhoProcess);
      }
    } catch (e) {
      if (e instanceof ErroFluxo) {
        throw new ErroFluxo(e.codigo, `${e.message}\nO .process ficou gravado em ${caminhoProcess}; depois de corrigir, rode: fluig-mcp regenerar "${caminhoProcess}" ${versaoAlvo}`);
      }
      throw e;
    }
    return {
      ...comum,
      process: proc,
      scripts,
      literais,
      ecm30: { caminho: rgProjeto.ecm30.caminho, conteudo: rgProjeto.ecm30.conteudo, bytes: rgProjeto.ecm30.bytes, alterado: rgProjeto.ecm30.alterado, backup: rgProjeto.ecm30.backup },
      svg: rgProjeto.svg ? { caminho: rgProjeto.svg.caminho, conteudo: rgProjeto.svg.conteudo, bytes: rgProjeto.svg.bytes, alterado: rgProjeto.svg.alterado } : null,
      conversor: rgProjeto.conversor,
      avisos: [...avisos, ...rgProjeto.avisos],
    };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
