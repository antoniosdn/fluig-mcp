// Falsos do importador do Studio para os testes de importar (flow-importar*.test.js): cache com conversor e
// importador falsos e um "Java" que faz o papel das duas pontes (ImportadorBridge e Ecm30Bridge).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { instalarConversor } from '../src/flow/conversor.js';
import { pastaImportador, pastaPlugins, tabelaFalsa, tabelaImportadorFalsa } from './_conversor-falso.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'importar-teste-'));
const limpar = (...d) => d.forEach((x) => rmSync(x, { recursive: true, force: true }));

export const ECM30_FALSO = '<list>\n  <ProcessDefinition>\n  </ProcessDefinition>\n  <ProcessDefinitionVersion>\n  </ProcessDefinitionVersion>\n</list>\n';

/** Cache com conversor e importador falsos nas versões 1.8.2.0 e 2.0.0.2, para macOS. */
export async function cacheFalso() {
  const cache = tmp();
  const fonte = tmp();
  const t = tabelaFalsa();
  const ti = tabelaImportadorFalsa();
  const _tabela = { '1.8.2.0': t['9.9.9.9'], '2.0.0.2': t['8.8.8.8'] };
  const _tabelaImportador = { '1.8.2.0': ti['9.9.9.9'], '2.0.0.2': ti['8.8.8.8'] };
  pastaPlugins(fonte);
  pastaImportador(fonte);
  await instalarConversor({ de: fonte, cache, tabela: _tabela, tabelaImportador: _tabelaImportador, plataforma: 'darwin' });
  limpar(fonte);
  return { cache, _tabela, _tabelaImportador };
}

export const SETTINGS = (arch) => `Property settings:\n    os.arch = ${arch}\n\nopenjdk version "11.0.31" 2026-04-21\n`;

/**
 * Java falso (falhar: true | 'recusa' | 'timeout'). ImportadorBridge: grava o .process e os scripts em <pastaSaida>/workflow e imprime o eco do
 * decoder + o JSON. Ecm30Bridge: grava o ECM30 falso.
 */
export function javaFalso({ processo, scripts = { 'proc_x.beforeStateEntry.js': 'function beforeStateEntry(s) {}\n' }, literais = {}, json = {}, stdout, arquitetura = 'x86_64', falhar = false, ecm30Saida } = {}) {
  const chamadas = [];
  let entradaRecebida = null; // o ECM30 que a ponte recebeu: o conversor falso devolve o mesmo (números iguais)
  const executar = async (arquivo, args, opcoes) => {
    chamadas.push({ arquivo, args, opcoes });
    if (args[0] === '-XshowSettings:properties') return { stdout: '', stderr: SETTINGS(arquitetura) };
    if (args[0] === '-version') return { stdout: '', stderr: 'openjdk version "21"' };
    if (args.includes('ImportadorBridge')) {
      // falhar: true = erro de classe (ambiente); 'recusa' = exceção do importador ao ler o ECM30 (conteúdo);
      // 'timeout' = processo morto pelo limite do execFile
      if (falhar === 'recusa') {
        throw Object.assign(new Error('Command failed: java'), { code: 1, stderr: 'Exception in thread "main" java.lang.NullPointerException\n\tat com.totvs.Importer.read' });
      }
      if (falhar === 'timeout') throw Object.assign(new Error('Command failed: java'), { killed: true, signal: 'SIGTERM', code: null, stderr: '' });
      if (falhar) throw Object.assign(new Error('Command failed: java'), { code: 1, stderr: 'Exception in thread "main" java.lang.NoClassDefFoundError: org/eclipse/swt/Boom' });
      const i = args.indexOf('ImportadorBridge');
      const [entrada, pasta, id] = args.slice(i + 1);
      entradaRecebida = readFileSync(entrada, 'utf8');
      const wf = join(pasta, 'workflow');
      if (processo !== null) {
        mkdirSync(join(wf, 'diagrams'), { recursive: true });
        writeFileSync(join(wf, 'diagrams', `${id}.process`), processo);
      }
      for (const [dir, arquivos] of [['scripts', scripts], ['literals', literais]]) {
        for (const [n, c] of Object.entries(arquivos)) {
          mkdirSync(join(wf, dir), { recursive: true });
          writeFileSync(join(wf, dir, n), c);
        }
      }
      const resultado = { ok: true, process: 'x', formId: 7, aviso: null, subprocessos: [], desconhecidos: [], ...json };
      return { stdout: stdout !== undefined ? stdout : `<list>eco do XML pelo decoder</list>\n${JSON.stringify(resultado)}\n`, stderr: '' };
    }
    if (args.includes('Ecm30Bridge')) {
      writeFileSync(args[args.indexOf('Ecm30Bridge') + 2], ecm30Saida !== undefined ? ecm30Saida : entradaRecebida || ECM30_FALSO);
      return { stdout: '', stderr: '' };
    }
    throw new Error(`chamada inesperada: ${args.join(' ')}`);
  };
  return { executar, chamadas };
}

