/**
 * Subcomandos locais do `fluig-mcp` (passos 5.2 e 5.3 e importador): `regenerar`, `gerar`, `instalar-conversor` e `importar`.
 *   fluig-mcp regenerar <arquivo.process> [1.8.2|2.0] [--proprio | --oficial] [--nao-gravar] [--cache <pasta>] [--java <caminho>]
 *   fluig-mcp gerar <spec.json> --projeto <pasta> [1.8.2|2.0] [--sobrescrever] [--oficial | --proprio] [--cache <pasta>] [--java <caminho>]
 *   fluig-mcp instalar-conversor --de <pasta plugins | raiz do Eclipse | studio.zip> [--versao 1.8.2.0|2.0.0.2|todas] [--cache <pasta>] [--forcar] [--sem-importador]
 *   fluig-mcp instalar-conversor --baixar 1.8.2.0 [--cache <pasta>] [--forcar] [--sem-importador]
 *   fluig-mcp importar <arquivo.ecm30.xml> --projeto <pasta> [1.8.2|2.0] [--importador comparar|fluiggers|oficial | --oficial | --fluiggers] [--sobrescrever] [--servidor <nome>] [--cache <pasta>] [--java-importador <caminho>] [--java <caminho>]
 *   fluig-mcp bpmn <comando> [...]   (repassa para a CLI fluig-bpmn embutida: describe, catalog, ops, apply, render, validate, new)
 * `executarCli` devolve o código de saída: 0 ok, 1 erro de execução (ErroFluxo), 2 uso errado.
 */
import { ErroFluxo, regenerar } from './regenerar.js';
import { instalarConversor } from './conversor.js';
import { gerarArtefatos } from './artefatos.js';
import { importarEcm30, IMPORTADORES_MODO, IMPORTADOR_PADRAO } from './importar.js';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { caminhoCliBpmn, COMMIT_IMPORTADOR } from './fluiggers-fork.js';
import { isAbsolute, resolve } from 'node:path';

const USO = `Uso:
  fluig-mcp regenerar <arquivo.process> [1.8.2|2.0] [--proprio | --oficial] [--nao-gravar] [--cache <pasta>] [--java <caminho>]
  fluig-mcp gerar <spec.json> --projeto <pasta> [1.8.2|2.0] [--sobrescrever] [--oficial | --proprio] [--cache <pasta>] [--java <caminho>]
  fluig-mcp instalar-conversor --de <pasta plugins | raiz do Eclipse | studio.zip> [--versao 1.8.2.0|2.0.0.2|todas] [--cache <pasta>] [--forcar] [--sem-importador]
  fluig-mcp instalar-conversor --baixar 1.8.2.0 [--cache <pasta>] [--forcar] [--sem-importador]
  fluig-mcp importar <arquivo.ecm30.xml> --projeto <pasta> [1.8.2|2.0] [--importador comparar|fluiggers|oficial | --oficial | --fluiggers] [--sobrescrever] [--servidor <nome>] [--cache <pasta>] [--java-importador <caminho>] [--java <caminho>]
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
  if (c.tipo === 'oficial') return `oficial (Studio ${c.versaoStudio}, Java ${c.java.major})`;
  return 'gerador próprio (plano B)';
}

const MB = (n) => `${(n / 1048576).toFixed(1)} MB`;

export async function executarCli(argv, { saida = console.log, erro = console.error } = {}) {
  const [comando, ...resto] = argv;
  try {
    if (comando === 'regenerar') {
      const { pos, op } = analisar(resto, ['--cache', '--java'], ['--proprio', '--oficial', '--nao-gravar']);
      if (pos.length < 1 || pos.length > 2) throw new UsoErrado('Informe o arquivo .process e, se quiser, a versão (1.8.2 ou 2.0).');
      if (op['--proprio'] && op['--oficial']) throw new UsoErrado('Use --proprio ou --oficial, não os dois.');
      const r = await regenerar(pos[0], {
        versao: pos[1] || '1.8.2',
        conversor: op['--proprio'] ? 'proprio' : op['--oficial'] ? 'oficial' : 'auto',
        cache: op['--cache'],
        java: op['--java'],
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
      const { pos, op } = analisar(resto, ['--projeto', '--cache', '--java'], ['--sobrescrever', '--proprio', '--oficial']);
      if (pos.length < 1 || pos.length > 2) throw new UsoErrado('Informe o arquivo spec.json e, se quiser, a versão (1.8.2 ou 2.0).');
      if (!op['--projeto']) throw new UsoErrado('Informe --projeto <pasta> (raiz do projeto Fluig, onde fica workflow/).');
      if (op['--proprio'] && op['--oficial']) throw new UsoErrado('Use --proprio ou --oficial, não os dois.');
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
        conversor: op['--proprio'] ? 'proprio' : op['--oficial'] ? 'oficial' : 'auto',
        cache: op['--cache'],
        java: op['--java'],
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
    if (comando === 'instalar-conversor') {
      const { pos, op } = analisar(resto, ['--de', '--versao', '--baixar', '--cache'], ['--forcar', '--sem-importador']);
      if (pos.length) throw new UsoErrado(`Argumento inesperado: ${pos[0]}.`);
      if (!op['--de'] && !op['--baixar']) throw new UsoErrado('Informe --de <pasta plugins | zip> ou --baixar <versão>.');
      if (op['--de'] && op['--baixar']) throw new UsoErrado('Use --de ou --baixar, não os dois.');
      const r = await instalarConversor({
        de: op['--de'],
        versao: op['--versao'],
        baixar: op['--baixar'] || false,
        cache: op['--cache'],
        forcar: !!op['--forcar'],
        importador: !op['--sem-importador'],
        log: saida,
      });
      for (const i of Array.isArray(r) ? r : [r]) {
        saida(
          i.jaInstalado
            ? `Studio ${i.versaoStudio}: já instalado e conferido em ${i.dir} (use --forcar para reinstalar).`
            : `Studio ${i.versaoStudio}: instalado em ${i.dir} (${i.arquivos} arquivos, ${MB(i.bytes)}).`
        );
        const imp = i.importador;
        if (!imp) continue;
        if (!imp.instalado) saida(`aviso W_IMPORTADOR_NAO_INSTALADO: importador do Studio ${i.versaoStudio} não instalado (${imp.codigo}): ${imp.motivo}`);
        else if (imp.jaInstalado) saida(`Importador ${i.versaoStudio}: já instalado e conferido em ${imp.dir}.`);
        else saida(`Importador ${i.versaoStudio}: instalado em ${imp.dir} (${imp.arquivos} arquivos, ${MB(imp.bytes)}).`);
      }
      return 0;
    }
    if (comando === 'importar') {
      const { pos, op } = analisar(resto, ['--projeto', '--servidor', '--cache', '--java-importador', '--java', '--importador'], ['--sobrescrever', '--oficial', '--fluiggers']);
      if (pos.length < 1 || pos.length > 2) throw new UsoErrado('Informe o arquivo .ecm30.xml e, se quiser, a versão (1.8.2 ou 2.0).');
      if (!op['--projeto']) throw new UsoErrado('Informe --projeto <pasta> (raiz do projeto Fluig, onde fica workflow/).');
      const modos = [op['--importador'], op['--oficial'] && 'oficial', op['--fluiggers'] && 'fluiggers'].filter(Boolean);
      if (modos.length > 1) throw new UsoErrado('Use só um de --importador, --oficial e --fluiggers.');
      if (modos[0] && !IMPORTADORES_MODO.includes(modos[0])) throw new UsoErrado(`--importador ${modos[0]} inválido; use ${IMPORTADORES_MODO.join(', ')}.`);
      let xml;
      try {
        xml = await readFile(pos[0], 'utf8');
      } catch (e) {
        throw new ErroFluxo('E_ECM30_INVALIDO', `Não foi possível ler ${pos[0]}: ${e && e.message}`);
      }
      const r = await importarEcm30(xml, {
        versaoAlvo: pos[1] || '1.8.2',
        importador: modos[0] || IMPORTADOR_PADRAO,
        projeto: isAbsolute(op['--projeto']) ? op['--projeto'] : resolve(op['--projeto']),
        sobrescrever: !!op['--sobrescrever'],
        servidor: op['--servidor'] || 'fluig-mcp',
        cache: op['--cache'],
        javaImportador: op['--java-importador'],
        java: op['--java'],
      });
      const estado = (alterado) => (alterado ? 'gravado' : 'sem mudança');
      const studio = r.versaoStudio ? `Studio ${r.versaoStudio} (Java ${r.java.major} ${r.java.arquitetura})` : null;
      const gravado = r.gravado === 'studio' ? studio : `TS do fork da Fluiggers (${COMMIT_IMPORTADOR}, sem Java)`;
      saida(`importador: ${r.importador}; gravado o do ${gravado}`);
      if (r.comparacao) {
        const c = r.comparacao;
        const tempo = `TS ${c.tempoMs.fluiggers} ms, Studio ${c.tempoMs.studio} ms`;
        if (c.igual === null) saida(`comparação: ${c.studioFalhou ? 'o Studio falhou, sem julgar o ECM30' : 'sem gabarito do Studio'} (${tempo})`);
        else saida(`comparação: ${c.igual ? 'igual' : `diverge em ${c.diferencas.length} ponto(s)`}${c.bytesIguais ? ', .process idêntico byte a byte' : ''} (${tempo})`);
        for (const d of c.diferencas.slice(0, 10)) saida(`  ${d.categoria}: ${d.detalhe}`);
        if (c.pasta) saida(`  os dois .process: ${c.pasta}`);
      }
      saida(`process: ${r.process.caminho} (${r.process.bytes} bytes, ${estado(r.process.alterado)})`);
      if (r.process.backup) saida(`backup: ${r.process.backup}`);
      for (const s of [...r.scripts, ...r.literais]) saida(`${s.acao}: ${s.arquivo}${s.backup ? ` (backup ${s.backup})` : ''}`);
      if (r.ecm30) saida(`ecm30: ${r.ecm30.caminho} (${r.ecm30.bytes} bytes, ${estado(r.ecm30.alterado)})`);
      if (r.svg) saida(`svg: ${r.svg.caminho} (${r.svg.bytes} bytes, ${estado(r.svg.alterado)})`);
      saida(`ids: ${Object.keys(r.ids.atividades).length} atividades e ${Object.keys(r.ids.ligacoes).length} ligações com o número do servidor`);
      for (const a of r.avisos) saida(`aviso ${a.codigo}: ${a.mensagem}`);
      return 0;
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
