/**
 * Importa um processo do servidor como o Fluig Studio faz (plano-importador-ts.md):
 *   XML ECM30  →  <projeto>/workflow/diagrams/<processId>.process   (ids = números do servidor)
 *                 <projeto>/workflow/scripts/*.js, workflow/literals/*
 *                 <projeto>/workflow/.resources/<processId>.ecm30.xml e .processimage.svg (regenerar)
 *
 * O importador é o do fork da Fluiggers em TypeScript (`fluig-bpmn import`, vendor/fluiggers-fork), sem Java nem
 * Studio. Os portões dele (validação do editor, ids e ida e volta pelo gerador TS) rodam na CLI. Antes de gravar no
 * projeto, o .process passa pela validação do vendor 3.0.1 e pela conferência de que todo número de atividade e de
 * ligação do ECM30 aparece num id do .process (ou fica null, quando a CLI o descarta com aviso).
 */
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { ErroFluxo } from './erro.js';
import { VERSOES_ALVO } from './spec.js';
import { carregarFluiggers } from './fluiggers.js';
import { OPCOES_EXECUCAO, executarPadrao } from './executar.js';
import { gravarAtomico, gravarRecursos, moverParaBackup, regenerar } from './regenerar.js';
import { caminhoCliImportador } from './fluiggers-fork.js';

export { ErroFluxo };

// o Fluig aceita espaço no processId ("Emissao cracha") e o Studio grava "Emissao cracha.process":
// aqui só se recusa o que é perigoso num nome de arquivo
const RE_PROCESS_ID_RUIM = /[/\\:*?"<>|\u0000-\u001f]|^\s|\s$|^\.+$/;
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

/** Tags do .process que viram ProcessState no ECM30, e as que nunca viram (numeração própria). */
const TAGS_ATIVIDADE = new Set(['BpmnStartEvent', 'BpmnTask', 'BpmnEndEvent', 'BpmnGateway', 'BpmnIntermediateEvent', 'BpmnSubProcess']);
const TAGS_SEM_ATIVIDADE = new Set(['BpmnProcess', 'BpmnSwimLane', 'BpmnPool']);

const digitos = (id) => {
  const m = /(\d+)$/.exec(String(id || ''));
  return m ? Number(m[1]) : null;
};

/**
 * Portões do .process importado: o vendor lê e valida sem erro, e cada número do ECM30 vira um id
 * (menos as ligações entre eventos de link, que não têm fluxo; essas valem null).
 * Devolve { atividades: {número: id}, ligacoes: {número: id|null} }. Com `tolerarAusentes` (o importador TS, cujos
 * portões de ids já rodaram na CLI do fork com as exceções dela: estado que o Studio não cria, ligação descartada),
 * o que falta vale null em vez de recusar.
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

/**
 * Importador TS do fork (`fluig-bpmn import`, sem --project: devolve os textos e não grava), num temporário com o
 * arranjo `<dir>/workflow/{diagrams,scripts,literals}`. Sempre com --fluig-version e --server-id: os padrões da CLI
 * (2.0 e fluig-bpmn) não são os do mcp-fluig.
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

/**
 * @param {string} xml ECM30 do processo (fluig_flow_read / exportProcessXml)
 * @param {{versaoAlvo?: '1.8.2'|'2.0', processId?: string, projeto?: string, sobrescrever?: boolean,
 *          servidor?: string, agora?: Function}} opcoes
 */
export async function importarEcm30(xml, opcoes = {}) {
  const { versaoAlvo = '1.8.2', projeto, sobrescrever = false, servidor = 'fluig-mcp', agora = () => new Date() } = opcoes;
  if (!VERSOES_ALVO.includes(versaoAlvo)) throw new ErroFluxo('E_VERSAO', `versaoAlvo "${versaoAlvo}" inválida; use 1.8.2 ou 2.0.`);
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

  const tmp = await mkdtemp(join(tmpdir(), 'fluig-importar-'));
  try {
    const escolhido = await produzirTs(xml, { dir: join(tmp, 'fluiggers'), processId, versaoAlvo, servidor, opcoes });
    const avisos = [...escolhido.avisos];
    const { dirWf: dirSaidaWf, processBuf, texto } = escolhido;
    const caminhoTmp = join(dirSaidaWf, 'diagrams', `${processId}.process`);
    const ids = conferirImportado(texto, xml, { tolerarAusentes: true });

    const carimbo = agora();
    const regen = (caminho) =>
      regenerar(caminho, {
        versao: versaoAlvo,
        conversor: 'fluiggers',
        agora: () => carimbo,
        // o SVG não é portão: falha do renderizador vira W_SVG_FALHOU e a importação segue
        svgOpcional: true,
        _renderizarSvg: opcoes._renderizarSvg,
      });

    // ainda no temporário: a CLI já conferiu a ida e volta pelo gerador TS; processo sem evento final (roundTrip
    // "aviso") não tem ECM30 nem SVG.
    const rg = escolhido.gates && escolhido.gates.roundTrip === 'aviso' ? null : await regen(caminhoTmp);

    const comum = { ok: true, processId, importador: 'fluiggers', formId: escolhido.formId, ids };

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
