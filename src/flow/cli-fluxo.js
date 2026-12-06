/**
 * Subcomandos locais do `fluig-mcp` (passos 5.2 e 5.3 e importador): `regenerar`, `gerar` e `importar`, sem Java.
 *   fluig-mcp regenerar <arquivo.process> [1.8.2|2.0] [--proprio] [--nao-gravar]
 *   fluig-mcp gerar <spec.json> --projeto <pasta> [1.8.2|2.0] [--sobrescrever] [--proprio]
 *   fluig-mcp importar <arquivo.ecm30.xml> --projeto <pasta> [1.8.2|2.0] [--sobrescrever] [--servidor <nome>]
 *   fluig-mcp bpmn <comando> [...]   (repassa para a CLI fluig-bpmn embutida: describe, catalog, ops, apply, render, validate, new)
 * `executarCli` devolve o código de saída: 0 ok, 1 erro de execução (ErroFluxo), 2 uso errado.
 */
import { ErroFluxo, regenerar } from './regenerar.js';
import { gerarArtefatos } from './artefatos.js';
import { importarEcm30 } from './importar.js';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { caminhoCliBpmn, COMMIT_FORK } from './fluiggers-fork.js';
import { isAbsolute, resolve } from 'node:path';

const USO = `Uso:
  fluig-mcp regenerar <arquivo.process> [1.8.2|2.0] [--proprio] [--nao-gravar]
  fluig-mcp gerar <spec.json> --projeto <pasta> [1.8.2|2.0] [--sobrescrever] [--proprio]
  fluig-mcp importar <arquivo.ecm30.xml> --projeto <pasta> [1.8.2|2.0] [--sobrescrever] [--servidor <nome>]
  fluig-mcp bpmn <comando> [...]   (CLI fluig-bpmn embutida; fluig-mcp bpmn help)`;

class UsoErrado extends Error {}

/**
 * `fluig-mcp bpmn ...`: roda a CLI fluig-bpmn do vendor (hash conferido) com o Node atual, repassando
 * argumentos, saída e código de saída. Não precisa de VS Code nem de credencial.
 */
export function executarBpmn(args, { executar = spawnSync, erro = console.error } = {}) {
  let cli;
  try {
    cli = caminhoCliBpmn();
  } catch (e) {
    erro(`erro E_VENDOR: ${e.message}`);
    return 1;
  }
  const r = executar(process.execPath, [cli, ...args], { stdio: 'inherit' });
  if (r.error) {
    erro(`erro: não foi possível rodar a CLI fluig-bpmn: ${r.error.message}`);
    return 1;
  }
  return typeof r.status === 'number' ? r.status : 1;
}

/** Separa posicionais de opções. `comValor` lista as opções que levam um valor. */
function analisar(args, comValor, sinalizadores) {
  const pos = [];
  const op = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) {
      pos.push(a);
    } else if (comValor.includes(a)) {
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) throw new UsoErrado(`A opção ${a} precisa de um valor.`);
      op[a] = args[++i];
    } else if (sinalizadores.includes(a)) {
      op[a] = true;
    } else {
      throw new UsoErrado(`Opção desconhecida: ${a}.`);
    }
  }
  return { pos, op };
}

function descreverConversor(c) {
  if (c.tipo === 'fluiggers') return `gerador da Fluiggers (fork ${c.commit}, sem Java)`;
  return 'gerador próprio (plano B)';
}

export async function executarCli(argv, { saida = console.log, erro = console.error } = {}) {
  const [comando, ...resto] = argv;
  try {
    if (comando === 'regenerar') {
      const { pos, op } = analisar(resto, [], ['--proprio', '--nao-gravar']);
      if (pos.length < 1 || pos.length > 2) throw new UsoErrado('Informe o arquivo .process e, se quiser, a versão (1.8.2 ou 2.0).');
      const r = await regenerar(pos[0], {
        versao: pos[1] || '1.8.2',
        conversor: op['--proprio'] ? 'proprio' : 'auto',
        gravar: !op['--nao-gravar'],
      });
      saida(`conversor: ${descreverConversor(r.conversor)}`);
      const gravar = !op['--nao-gravar'];
      const estado = (alterado) => (!gravar ? 'não gravado' : alterado ? 'gravado' : 'sem mudança');
      saida(`ecm30: ${r.ecm30.caminho} (${r.ecm30.bytes} bytes, ${estado(r.ecm30.alterado)})`);
      if (r.ecm30.backup) saida(`backup: ${r.ecm30.backup}`);
      saida(`svg: ${r.svg.caminho} (${r.svg.bytes} bytes, ${estado(r.svg.alterado)})`);
      for (const a of r.avisos) saida(`aviso ${a.codigo}: ${a.mensagem}`);
      return 0;
    }
    if (comando === 'gerar') {
      const { pos, op } = analisar(resto, ['--projeto'], ['--sobrescrever', '--proprio']);
      if (pos.length < 1 || pos.length > 2) throw new UsoErrado('Informe o arquivo spec.json e, se quiser, a versão (1.8.2 ou 2.0).');
      if (!op['--projeto']) throw new UsoErrado('Informe --projeto <pasta> (raiz do projeto Fluig, onde fica workflow/).');
      let spec;
      try {
        spec = JSON.parse(await readFile(pos[0], 'utf8'));
      } catch (e) {
        throw new ErroFluxo('E_SPEC', `Não foi possível ler a spec ${pos[0]}: ${e && e.message}`);
      }
      const projeto = isAbsolute(op['--projeto']) ? op['--projeto'] : resolve(op['--projeto']);
      const r = await gerarArtefatos(spec, {
        versaoAlvo: pos[1] || '1.8.2',
        projeto,
        sobrescrever: !!op['--sobrescrever'],
        conversor: op['--proprio'] ? 'proprio' : 'auto',
      });
      if (!r.ok) {
        for (const e of r.erros) erro(`erro ${e.codigo}: ${e.mensagem}`);
        for (const a of r.avisos) saida(`aviso ${a.codigo}: ${a.mensagem}`);
        return 1;
      }
      saida(`conversor: ${descreverConversor(r.conversor)}`);
      const estado = (alterado) => (alterado ? 'gravado' : 'sem mudança');
      saida(`process: ${r.process.caminho} (${r.process.bytes} bytes, ${estado(r.process.alterado)})`);
      if (r.process.backup) saida(`backup: ${r.process.backup}`);
      saida(`ecm30: ${r.ecm30.caminho} (${r.ecm30.bytes} bytes, ${estado(r.ecm30.alterado)})`);
      if (r.ecm30.backup) saida(`backup: ${r.ecm30.backup}`);
      saida(`svg: ${r.svg.caminho} (${r.svg.bytes} bytes, ${estado(r.svg.alterado)})`);
      for (const a of r.avisos) saida(`aviso ${a.codigo}: ${a.mensagem}`);
      return 0;
    }
    if (comando === 'importar') {
      const { pos, op } = analisar(resto, ['--projeto', '--servidor'], ['--sobrescrever']);
      if (pos.length < 1 || pos.length > 2) throw new UsoErrado('Informe o arquivo .ecm30.xml e, se quiser, a versão (1.8.2 ou 2.0).');
      if (!op['--projeto']) throw new UsoErrado('Informe --projeto <pasta> (raiz do projeto Fluig, onde fica workflow/).');
      let xml;
      try {
        xml = await readFile(pos[0], 'utf8');
      } catch (e) {
        throw new ErroFluxo('E_ECM30_INVALIDO', `Não foi possível ler ${pos[0]}: ${e && e.message}`);
      }
      const r = await importarEcm30(xml, {
        versaoAlvo: pos[1] || '1.8.2',
        projeto: isAbsolute(op['--projeto']) ? op['--projeto'] : resolve(op['--projeto']),
        sobrescrever: !!op['--sobrescrever'],
        servidor: op['--servidor'] || 'fluig-mcp',
      });
      const estado = (alterado) => (alterado ? 'gravado' : 'sem mudança');
      saida(`importador: TS do fork da Fluiggers (${COMMIT_FORK}, sem Java)`);
      saida(`process: ${r.process.caminho} (${r.process.bytes} bytes, ${estado(r.process.alterado)})`);
      if (r.process.backup) saida(`backup: ${r.process.backup}`);
      for (const s of [...r.scripts, ...r.literais]) saida(`${s.acao}: ${s.arquivo}${s.backup ? ` (backup ${s.backup})` : ''}`);
      if (r.ecm30) saida(`ecm30: ${r.ecm30.caminho} (${r.ecm30.bytes} bytes, ${estado(r.ecm30.alterado)})`);
      if (r.svg) saida(`svg: ${r.svg.caminho} (${r.svg.bytes} bytes, ${estado(r.svg.alterado)})`);
      saida(`ids: ${Object.keys(r.ids.atividades).length} atividades e ${Object.keys(r.ids.ligacoes).length} ligações com o número do servidor`);
      for (const a of r.avisos) saida(`aviso ${a.codigo}: ${a.mensagem}`);
      return 0;
    }
    if (comando === 'instalar-conversor') {
      throw new UsoErrado('instalar-conversor saiu: o mcp-fluig não usa mais Java nem o Fluig Studio (importar, gerar e regenerar rodam pelo TS da Fluiggers). O cache em ~/.fluig-mcp/studio e ~/.fluig-mcp/importador pode ser apagado.');
    }
    throw new UsoErrado(`Subcomando desconhecido: ${comando || '(nenhum)'}.`);
  } catch (e) {
    if (e instanceof UsoErrado) {
      erro(`erro de uso: ${e.message}`);
      erro(USO);
      return 2;
    }
    if (e instanceof ErroFluxo) {
      erro(`erro ${e.codigo}: ${e.message}`);
      return 1;
    }
    erro(`erro: ${e && e.message ? e.message : e}`);
    return 1;
  }
}
