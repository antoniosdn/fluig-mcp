// Importador TS (fork da Fluiggers, `fluig-bpmn import` do vendor) e o modo `comparar` de importarEcm30
// (plano-importador-ts.md, Etapa 5). Offline: o TS roda de verdade (Node, sem Java); o Studio é o Java falso de
// _importador-falso.js, que devolve o .process que o teste mandar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codigoDaCli, conferirNomesEventos, ehFaltaDeGabarito, importarEcm30, numerosDoXml, studioRecusou } from '../src/flow/importar.js';
import { gravarRecursos } from '../src/flow/regenerar.js';
import { compararImportacoes, compararProcess, lerXmi, raiasNaOrdemDe } from '../src/flow/comparar-importador.js';
import { executarPadrao } from '../src/flow/java.js';
import { flowImport } from '../src/flow/ferramentas.js';
import { cacheFalso, javaFalso } from './_importador-falso.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'importar-ts-teste-'));
const limpar = (...d) => d.forEach((x) => x && rmSync(x, { recursive: true, force: true }));
const rejeita = (p, codigo, re) => assert.rejects(p, (e) => e.codigo === codigo && (!re || re.test(e.message)), `esperava ${codigo}`);
const fixture = (nome) => readFileSync(new URL(`./fixtures/flow/${nome}.ecm30.xml`, import.meta.url), 'utf8');
const semJava = async (arquivo, args) => {
  throw new Error(`não devia chamar Java: ${arquivo} ${args.join(' ')}`);
};
/** Executor do TS que guarda os argumentos e roda a CLI de verdade. */
const espiaTs = () => {
  const chamadas = [];
  return { chamadas, executar: (arquivo, args, opcoes) => (chamadas.push(args), executarPadrao(arquivo, args, opcoes)) };
};
const lerRegistro = (arquivo) => readFileSync(arquivo, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

/** Saída do TS para a fixture (texto do .process, scripts e formId), para o Studio falso devolver igual ou mudado. */
async function saidaTs(xml, versaoAlvo = '1.8.2', servidor = 'fluig-mcp') {
  const r = await importarEcm30(xml, { versaoAlvo, importador: 'fluiggers', servidor, executar: semJava });
  return { texto: r.process.conteudo, scripts: Object.fromEntries(r.scripts.map((s) => [s.nome, s.conteudo])), formId: r.formId };
}

test('fluiggers: importa sem Java; passa sempre --fluig-version e --server-id; grava .process, scripts e .resources', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    for (const versaoAlvo of ['1.8.2', '2.0']) {
      const espia = espiaTs();
      const r = await importarEcm30(xml, { versaoAlvo, importador: 'fluiggers', servidor: 'teste', projeto, sobrescrever: true, executar: semJava, _executarTs: espia.executar });
      const args = espia.chamadas[0];
      assert.equal(args[1], 'import');
      assert.equal(args[args.indexOf('--fluig-version') + 1], versaoAlvo);
      assert.equal(args[args.indexOf('--server-id') + 1], 'teste');
      assert.ok(!args.includes('--project'), 'a CLI não grava: quem grava é o importarEcm30');
      assert.equal(r.importador, 'fluiggers');
      assert.equal(r.gravado, 'fluiggers');
      assert.equal(r.versaoStudio, null);
      assert.equal(r.java, null);
      assert.equal(r.comparacao, undefined);
      assert.equal(r.conversor.tipo, 'fluiggers');
      const texto = readFileSync(join(projeto, 'workflow', 'diagrams', 'medicao_contrato.process'), 'utf8');
      assert.match(texto, /<bpmn2:BpmnProcess id="medicao_contrato"[^>]* serverId="teste"/);
      const esperado = numerosDoXml(xml);
      assert.deepEqual(Object.keys(r.ids.atividades).map(Number), esperado.estados);
      for (const [n, id] of Object.entries(r.ids.atividades)) assert.ok(id && id.endsWith(n), `${id} termina em ${n}`);
      assert.ok(existsSync(join(projeto, 'workflow', 'scripts', 'medicao_contrato.servicetask9.js')));
      // o ECM30 regenerado pelo gerador TS tem os números do servidor
      assert.deepEqual(numerosDoXml(readFileSync(join(projeto, 'workflow', '.resources', 'medicao_contrato.ecm30.xml'), 'utf8')), esperado);
    }
  } finally {
    limpar(projeto);
  }
});

test('fluiggers: erros da CLI mapeados para os códigos do mcp-fluig (tabela 5.5)', async () => {
  assert.equal(codigoDaCli('E_IMPORTADOR_ECM30'), 'E_ECM30_INVALIDO');
  assert.equal(codigoDaCli('E_ECM30_INVALIDO'), 'E_ECM30_INVALIDO');
  for (const c of ['E_IMPORTADOR_VAZIO', 'E_IMPORTADOR_PROCESS_INVALIDO', 'E_IMPORTADOR_IDS', 'E_IMPORTADOR_IDA_E_VOLTA', 'E_IMPORTADOR_NOME_INVALIDO', 'E_PROCESS_ID', 'E_VERSAO']) {
    assert.equal(codigoDaCli(c), c);
  }
  for (const c of ['E_ARQUIVO', 'E_PROJETO', 'E_PROCESS_EXISTE', undefined]) assert.equal(codigoDaCli(c), 'E_IMPORTADOR_FALHOU');

  const xml = fixture('medicao_contrato');
  const o = (stdout, extra = {}) => ({ importador: 'fluiggers', executar: semJava, _executarTs: async () => ({ stdout }), ...extra });
  await rejeita(importarEcm30(xml, o('{"ok":false,"error":"sublista inesperada","code":"E_IMPORTADOR_ECM30"}')), 'E_ECM30_INVALIDO', /E_IMPORTADOR_ECM30.*sublista/);
  await rejeita(importarEcm30(xml, o('{"ok":false,"error":"x","code":"E_ARQUIVO"}')), 'E_IMPORTADOR_FALHOU');
  await rejeita(importarEcm30(xml, o('não é JSON')), 'E_IMPORTADOR_FALHOU', /não devolveu JSON/);
  await rejeita(importarEcm30(xml, o('{"ok":true,"processId":"outro","process":"","scripts":[],"literals":[]}')), 'E_PROCESS_ID', /outro/);
  await rejeita(importarEcm30(xml, o('{"ok":true,"processId":"medicao_contrato","process":"x","scripts":[{"name":"../fora.js","content":""}],"literals":[]}')), 'E_IMPORTADOR_NOME_INVALIDO');
  // a CLI sai com código 1 e o JSON no stdout
  const comErro = async () => {
    throw Object.assign(new Error('Command failed'), { stdout: '{"ok":false,"error":"nenhuma atividade","code":"E_IMPORTADOR_VAZIO"}' });
  };
  await rejeita(importarEcm30(xml, { ...o(''), _executarTs: comErro }), 'E_IMPORTADOR_VAZIO', /nenhuma atividade/);
  // de verdade: ECM30 sem atividades
  const vazio = '<list>\n  <ProcessDefinition>\n    <processDefinitionPK>\n      <processId>proc_v</processId>\n    </processDefinitionPK>\n  </ProcessDefinition>\n</list>\n';
  await assert.rejects(importarEcm30(vazio, { importador: 'fluiggers', executar: semJava }), (e) => ['E_IMPORTADOR_VAZIO', 'E_ECM30_INVALIDO'].includes(e.codigo));
  await rejeita(importarEcm30(xml, { importador: 'java' }), 'E_IMPORTADOR_MODO');
});

test('nome de evento perigoso no ECM30: recusa antes de qualquer importador, nos três modos', async () => {
  const xml = fixture('medicao_contrato').replace('<eventId>servicetask9</eventId>', '<eventId>../../fora</eventId>');
  assert.throws(() => conferirNomesEventos(xml), (e) => e.codigo === 'E_IMPORTADOR_NOME_INVALIDO');
  assert.throws(() => conferirNomesEventos(fixture('rpa').replace(/<eventId>[^<]*<\/eventId>/, '<eventId>a&#47;b</eventId>')), (e) => e.codigo === 'E_IMPORTADOR_NOME_INVALIDO');
  const nada = async () => {
    throw new Error('não devia rodar');
  };
  for (const importador of ['comparar', 'fluiggers', 'oficial']) {
    await rejeita(importarEcm30(xml, { importador, executar: nada, _executarTs: nada }), 'E_IMPORTADOR_NOME_INVALIDO');
  }
  conferirNomesEventos(fixture('medicao_contrato'));
  conferirNomesEventos(fixture('rpa'));
});

test('comparar sem Studio no cache: grava o TS com W_IMPORTADOR_SEM_GABARITO e registra sem nome de processo', async () => {
  const cache = tmp();
  const projeto = tmp();
  try {
    assert.ok(ehFaltaDeGabarito('E_IMPORTADOR_AUSENTE') && ehFaltaDeGabarito('E_JAVA_ARQUITETURA') && !ehFaltaDeGabarito('E_IMPORTADOR_IDS'));
    const xml = fixture('medicao_contrato');
    const r = await importarEcm30(xml, { cache, projeto, executar: semJava, agora: () => new Date(0) });
    assert.equal(r.importador, 'comparar', 'comparar é o padrão');
    assert.equal(r.gravado, 'fluiggers');
    assert.equal(r.comparacao.igual, null);
    assert.match(r.comparacao.semGabarito, /^E_IMPORTADOR_AUSENTE/);
    assert.ok(r.avisos.some((a) => a.codigo === 'W_IMPORTADOR_SEM_GABARITO'));
    assert.ok(!r.avisos.some((a) => a.codigo === 'W_IMPORTADOR_DIVERGE'));
    assert.ok(existsSync(join(projeto, 'workflow', 'diagrams', 'medicao_contrato.process')));
    assert.ok(!existsSync(join(projeto, 'workflow', '.resources', '.comparacao')));
    const texto = readFileSync(join(cache, 'importador-comparacoes.jsonl'), 'utf8');
    assert.ok(!texto.includes('medicao_contrato'), 'o registro não guarda nome de processo');
    const [linha] = lerRegistro(join(cache, 'importador-comparacoes.jsonl'));
    assert.equal(linha.igual, null);
    assert.equal(linha.gravado, 'fluiggers');
    assert.equal(linha.versaoAlvo, '1.8.2');
    assert.match(linha.ecm30Sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(linha.codigos, { fluiggers: null, studio: 'E_IMPORTADOR_AUSENTE' });
    // registro desligado
    await importarEcm30(xml, { cache, executar: semJava, registro: false });
    assert.equal(lerRegistro(join(cache, 'importador-comparacoes.jsonl')).length, 1);
    // ambos falham por conteúdo do ECM30 e o Studio por ambiente: vale o erro do TS
    const vazio = '<list>\n  <ProcessDefinition>\n    <processDefinitionPK>\n      <processId>proc_v</processId>\n    </processDefinitionPK>\n  </ProcessDefinition>\n</list>\n';
    await assert.rejects(importarEcm30(vazio, { cache, executar: semJava }), (e) => ['E_IMPORTADOR_VAZIO', 'E_ECM30_INVALIDO'].includes(e.codigo));
  } finally {
    limpar(cache, projeto);
  }
});

test('comparar com o Studio igual ao TS: igual, grava o do Studio, sem aviso de divergência', async () => {
  const c = await cacheFalso();
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    const ts = await saidaTs(xml);
    const j = javaFalso({ processo: ts.texto, scripts: ts.scripts, json: { formId: ts.formId } });
    const r = await importarEcm30(xml, {
      cache: c.cache,
      _tabela: c._tabela,
      _tabelaImportador: c._tabelaImportador,
      plataforma: 'darwin',
      javaImportador: '/falso/x64/bin/java',
      java: '/falso/bin/java',
      executar: j.executar,
      projeto,
    });
    assert.equal(r.gravado, 'studio');
    assert.equal(r.versaoStudio, '1.8.2.0');
    assert.equal(r.conversor.tipo, 'oficial');
    assert.deepEqual({ igual: r.comparacao.igual, bytesIguais: r.comparacao.bytesIguais, diferencas: r.comparacao.diferencas }, { igual: true, bytesIguais: true, diferencas: [] });
    assert.ok(r.comparacao.tempoMs.fluiggers >= 0 && r.comparacao.tempoMs.studio >= 0);
    assert.ok(!r.avisos.some((a) => /^W_IMPORTADOR_(DIVERGE|SEM_GABARITO)$/.test(a.codigo)));
    assert.ok(!existsSync(join(projeto, 'workflow', '.resources', '.comparacao')), 'igual: nada guardado para análise');
    const [linha] = lerRegistro(join(c.cache, 'importador-comparacoes.jsonl'));
    assert.equal(linha.igual, true);
    assert.equal(linha.gravado, 'studio');
  } finally {
    limpar(c.cache, projeto);
  }
});

test('comparar com o Studio diferente: W_IMPORTADOR_DIVERGE, grava o do Studio e guarda os dois .process', async () => {
  const c = await cacheFalso();
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    const ts = await saidaTs(xml);
    // desloca uma forma 1 px e troca o nome de uma tarefa
    const mudado = ts.texto
      .replace(/(<graphicsAlgorithm xsi:type="al:Ellipse"[^>]* x=")(\d+)"/, (m, a, x) => `${a}${Number(x) + 1}"`)
      .replace(/(<bpmn2:BpmnTask id="[^"]*" name=")[^"]*"/, '$1Outro nome"');
    assert.notEqual(mudado, ts.texto);
    const base = { cache: c.cache, _tabela: c._tabela, _tabelaImportador: c._tabelaImportador, plataforma: 'darwin', javaImportador: '/falso/x64/bin/java', java: '/falso/bin/java', projeto, agora: () => new Date(0) };
    const r = await importarEcm30(xml, { ...base, executar: javaFalso({ processo: mudado, scripts: ts.scripts, json: { formId: ts.formId } }).executar });
    assert.equal(r.gravado, 'studio');
    assert.equal(readFileSync(join(projeto, 'workflow', 'diagrams', 'medicao_contrato.process'), 'utf8'), mudado);
    assert.equal(r.comparacao.igual, false);
    const categorias = new Set(r.comparacao.diferencas.map((d) => d.categoria));
    assert.ok(categorias.has('modelo') && categorias.has('desenho') && categorias.has('ecm30'), [...categorias].join(','));
    assert.ok(r.comparacao.diferencas.some((d) => d.categoria === 'modelo' && /atributos name/.test(d.detalhe)));
    const aviso = r.avisos.find((a) => a.codigo === 'W_IMPORTADOR_DIVERGE');
    assert.match(aviso.mensagem, /Gravado o do Studio/);
    const pasta = r.comparacao.pasta;
    assert.ok(pasta.startsWith(join(projeto, 'workflow', '.resources', '.comparacao', 'medicao_contrato.')));
    assert.deepEqual(readdirSync(pasta).sort(), ['diferencas.json', 'medicao_contrato.fluiggers.process', 'medicao_contrato.studio.process']);
    assert.equal(readFileSync(join(projeto, 'workflow', '.resources', '.comparacao', '.gitignore'), 'utf8'), '*\n');
    const [linha] = lerRegistro(join(c.cache, 'importador-comparacoes.jsonl'));
    assert.equal(linha.igual, false);
    assert.ok(linha.categorias.includes('desenho'));

    // o Studio recusa por conteúdo e o TS importa: grava o TS, com divergência
    const r2 = await importarEcm30(xml, { ...base, sobrescrever: true, executar: javaFalso({ processo: ts.texto, falhar: 'recusa' }).executar });
    assert.equal(r2.gravado, 'fluiggers');
    assert.equal(r2.comparacao.diferencas[0].categoria, 'erro');
    assert.match(r2.avisos.find((a) => a.codigo === 'W_IMPORTADOR_DIVERGE').mensagem, /o Studio recusou/);
    // o TS recusa e o Studio importa: grava o Studio, com divergência
    const recusa = async () => ({ stdout: '{"ok":false,"error":"números perdidos","code":"E_IMPORTADOR_IDS"}' });
    const r3 = await importarEcm30(xml, { ...base, sobrescrever: true, _executarTs: recusa, executar: javaFalso({ processo: ts.texto, scripts: ts.scripts, json: { formId: ts.formId } }).executar });
    assert.equal(r3.gravado, 'studio');
    assert.match(r3.comparacao.diferencas[0].detalhe, /importador TS recusou \(E_IMPORTADOR_IDS\)/);
    // falha inesperada do TS (exceção comum) também não impede o Studio
    const quebra = async () => {
      throw new TypeError('bug');
    };
    const r4 = await importarEcm30(xml, { ...base, sobrescrever: true, _executarTs: quebra, executar: javaFalso({ processo: ts.texto, scripts: ts.scripts, json: { formId: ts.formId } }).executar });
    assert.equal(r4.gravado, 'studio');
    assert.match(r4.comparacao.diferencas[0].detalhe, /E_IMPORTADOR_FALHOU/);
  } finally {
    limpar(c.cache, projeto);
  }
});

test('comparador: desenho independe da ordem dos containers; detecta geometria, atributo e arquivos', async () => {
  const { texto } = await saidaTs(fixture('rpa'));
  assert.deepEqual(compararProcess(texto, texto), { bytesIguais: true, modelo: [], desenho: [] });
  // duas formas do nível de cima trocadas de lugar (com as referências por índice acompanhando): igual
  const xmi = lerXmi(texto);
  assert.ok(xmi.filhos.length > 3);
  const x1 = texto.replace(/ x="(\d+)" y="(\d+)"/, (m, x, y) => ` x="${x}" y="${Number(y) + 2}"`);
  const d = compararProcess(texto, x1);
  assert.equal(d.modelo.length, 0);
  assert.equal(d.desenho.length, 1);
  assert.match(d.desenho[0], /^forma .*: difere$/);
  const c = compararImportacoes({
    studio: { process: texto, scripts: [{ nome: 'a.js', conteudo: '1' }], literais: [], formId: 3 },
    ts: { process: texto, scripts: [{ nome: 'a.js', conteudo: '2' }, { nome: 'b.js', conteudo: '' }], literais: [], formId: 4 },
    ecm30: { studio: 'x', ts: 'x' },
  });
  assert.equal(c.igual, false);
  assert.deepEqual(c.diferencas.map((x) => x.categoria), ['scripts', 'scripts', 'formId']);
  // raias do Studio postas na ordem do TS
  const studio = '<a/>\n  <bpmn2:BpmnSwimLane id="bpmnswimlane2" x="1"/>\n  <bpmn2:BpmnSwimLane id="bpmnswimlane1" x="2"/>\n';
  const ts = '<a/>\n  <bpmn2:BpmnSwimLane id="bpmnswimlane1" x="9"/>\n  <bpmn2:BpmnSwimLane id="bpmnswimlane2" x="9"/>\n';
  assert.equal(raiasNaOrdemDe(studio, ts), '<a/>\n  <bpmn2:BpmnSwimLane id="bpmnswimlane1" x="2"/>\n  <bpmn2:BpmnSwimLane id="bpmnswimlane2" x="1"/>\n');
});

test('comparador: containers do nível de cima em outra ordem (HashMap do Studio) contam como iguais', () => {
  // diagrama mínimo com duas raias e uma tarefa ligada por referência de índice a uma delas
  const montar = (ordem) => {
    const raia = (id, x) => `    <children xsi:type="pi:ContainerShape"><graphicsAlgorithm x="${x}" style="/0/@styles.0"/><link businessObjects="${id}"/></children>\n`;
    const corpo = ordem.map(([id, x]) => raia(id, x)).join('');
    const iTarefa = ordem.findIndex(([id]) => id === 'l2');
    return `<?xml version="1.0" encoding="ASCII"?>\n<xmi:XMI xmi:version="2.0">\n  <pi:Diagram pictogramLinks="/0/@children.0/@link /0/@children.1/@link">\n${corpo}    <connections start="/0/@children.${iTarefa}" end="/0/@children.${1 - iTarefa}"><link businessObjects="f3"/></connections>\n    <styles id="s"/>\n  </pi:Diagram>\n  <bpmn2:BpmnSwimLane id="l1"/>\n  <bpmn2:BpmnSwimLane id="l2"/>\n</xmi:XMI>\n`;
  };
  const a = montar([['l1', 10], ['l2', 20]]);
  const b = montar([['l2', 20], ['l1', 10]]);
  assert.notEqual(a, b);
  assert.deepEqual(compararProcess(a, b), { bytesIguais: false, modelo: [], desenho: [] });
  const c = montar([['l2', 21], ['l1', 10]]);
  assert.deepEqual(compararProcess(a, c).desenho, ['forma l2: difere']);
});

test('flowImport: repassa importador e devolve comparacao; fluiggers roda sem Java nem internos', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('rpa');
    const cliente = { exportProcessXml: async () => xml };
    const r = await flowImport(cliente, { env: 'teste', processId: 'rpa', versaoAlvo: '2.0', importador: 'fluiggers', projeto });
    assert.equal(r.importador, 'fluiggers');
    assert.equal(r.gravado, 'fluiggers');
    assert.equal(r.versaoStudio, null);
    assert.equal(r.comparacao, undefined);
    assert.equal(r.process.caminho, join(projeto, 'workflow', 'diagrams', 'rpa.process'));
    assert.match(readFileSync(r.process.caminho, 'utf8'), /serverId="teste"/);
    assert.ok(r.ecm30.caminho.endsWith('rpa.ecm30.xml'));
  } finally {
    limpar(projeto);
  }
});

test('processId com espaço e acento e atividade de serviço: a importação gera o SVG, sem W_SVG_FALHOU', async () => {
  const projeto = tmp();
  try {
    // medicao_contrato tem servicetask9: o renderizador 3.0.1 recusava o nome do script "<código>.servicetask9.js"
    const codigo = 'medição - Contrato de Serviço';
    const xml = fixture('medicao_contrato').replaceAll('<processId>medicao_contrato</processId>', `<processId>${codigo}</processId>`);
    assert.ok(xml.includes('<eventId>servicetask9</eventId>'));
    const r = await importarEcm30(xml, { importador: 'fluiggers', projeto, executar: semJava });
    assert.equal(r.processId, codigo);
    assert.ok(!r.avisos.some((a) => a.codigo === 'W_SVG_FALHOU'), r.avisos.map((a) => a.codigo).join(','));
    assert.ok(r.svg && r.svg.caminho, 'importação devolve o SVG');
    assert.ok(existsSync(join(projeto, 'workflow', 'diagrams', `${codigo}.process`)));
    assert.ok(existsSync(join(projeto, 'workflow', 'scripts', `${codigo}.servicetask9.js`)));
    assert.deepEqual(numerosDoXml(readFileSync(r.ecm30.caminho, 'utf8')), numerosDoXml(xml));
    const svg = readFileSync(join(projeto, 'workflow', '.resources', `${codigo}.processimage.svg`), 'utf8');
    assert.match(svg, /^(<\?xml[^>]*\?>\s*)?<svg/);
  } finally {
    limpar(projeto);
  }
});

test('SVG que não pôde ser gerado: o anterior do projeto vai para .backups (W_SVG_ANTERIOR_REMOVIDO)', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato').replaceAll('<processId>medicao_contrato</processId>', '<processId>medição_contrato</processId>');
    const dirRec = join(projeto, 'workflow', '.resources');
    const svgVelho = join(dirRec, 'medição_contrato.processimage.svg');
    mkdirSync(dirRec, { recursive: true });
    writeFileSync(svgVelho, '<svg>de outro .process</svg>');
    const falhar = () => {
      throw new Error('renderizador indisponível');
    };
    const r = await importarEcm30(xml, { importador: 'fluiggers', projeto, executar: semJava, agora: () => new Date(0), _renderizarSvg: falhar });
    assert.equal(r.svg, null);
    assert.ok(r.avisos.some((a) => a.codigo === 'W_SVG_FALHOU' && /renderizador indisponível/.test(a.mensagem)), r.avisos.map((a) => a.codigo).join(','));
    assert.ok(!existsSync(svgVelho), 'o SVG antigo não fica ao lado do ECM30 novo');
    const aviso = r.avisos.find((a) => a.codigo === 'W_SVG_ANTERIOR_REMOVIDO');
    assert.ok(aviso, r.avisos.map((a) => a.codigo).join(','));
    const backup = join(dirRec, '.backups', 'medição_contrato.processimage.svg.1970-01-01T00-00-00-000Z.bak');
    assert.equal(readFileSync(backup, 'utf8'), '<svg>de outro .process</svg>');
    assert.ok(aviso.mensagem.includes(backup));
    // direto no gravarRecursos: sem SVG anterior, nenhum aviso; com gravar=false, nada é movido
    const outro = tmp();
    const avisos = [];
    await gravarRecursos(outro, 'p', Buffer.from('<list/>'), null, { avisos });
    assert.deepEqual(avisos, []);
    writeFileSync(join(outro, 'p.processimage.svg'), '<svg/>');
    await gravarRecursos(outro, 'p', Buffer.from('<list/>'), null, { gravar: false, avisos });
    assert.ok(existsSync(join(outro, 'p.processimage.svg')));
    assert.deepEqual(avisos, []);
    limpar(outro);
  } finally {
    limpar(projeto);
  }
});

test('TS sem evento final (roundTrip "aviso"): ECM30 e SVG anteriores vão para .backups se o .process mudou; senão ficam com aviso', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    const dirRec = join(projeto, 'workflow', '.resources');
    const ecm = join(dirRec, 'medicao_contrato.ecm30.xml');
    const svg = join(dirRec, 'medicao_contrato.processimage.svg');
    // primeira importação normal: grava ECM30 e SVG
    await importarEcm30(xml, { importador: 'fluiggers', projeto, executar: semJava });
    assert.ok(existsSync(ecm) && existsSync(svg));
    // a CLI de verdade, com o portão de ida e volta marcado como "aviso" (processo sem evento final)
    const comAviso = async (arquivo, args, opcoes) => {
      const r = await executarPadrao(arquivo, args, opcoes);
      const j = JSON.parse(r.stdout);
      j.gates.roundTrip = 'aviso';
      return { stdout: JSON.stringify(j), stderr: '' };
    };
    // mesmo ECM30: o .process não muda; ECM30 e SVG ficam, avisando que são de uma geração anterior
    const igual = await importarEcm30(xml, { importador: 'fluiggers', projeto, executar: semJava, _executarTs: comAviso });
    assert.equal(igual.process.alterado, false);
    assert.equal(igual.ecm30, null);
    assert.equal(igual.svg, null);
    assert.ok(existsSync(ecm) && existsSync(svg));
    assert.match(igual.avisos.find((a) => a.codigo === 'W_RECURSOS_ANTERIORES_MANTIDOS').mensagem, /medicao_contrato\.ecm30\.xml e medicao_contrato\.processimage\.svg/);
    // ECM30 com outro nome de atividade: o .process muda; os anteriores não correspondem e vão para .backups
    const mudado = xml.replace('<stateName>Solicitar Medição</stateName>', '<stateName>Solicitar Medição Nova</stateName>');
    const r = await importarEcm30(mudado, { importador: 'fluiggers', projeto, sobrescrever: true, executar: semJava, _executarTs: comAviso, agora: () => new Date(0) });
    assert.equal(r.process.alterado, true);
    assert.equal(r.ecm30, null);
    assert.ok(!existsSync(ecm) && !existsSync(svg), 'nenhum ECM30 ou SVG de outro .process fica no projeto');
    assert.ok(r.avisos.some((a) => a.codigo === 'W_RECURSOS_ANTERIORES_REMOVIDOS'), r.avisos.map((a) => a.codigo).join(','));
    for (const nome of ['medicao_contrato.ecm30.xml', 'medicao_contrato.processimage.svg']) {
      assert.ok(existsSync(join(dirRec, '.backups', `${nome}.1970-01-01T00-00-00-000Z.bak`)), nome);
    }
  } finally {
    limpar(projeto);
  }
});

test('Studio que cai (timeout, ambiente, exceção comum) não é recusa: grava o TS com W_IMPORTADOR_STUDIO_FALHOU, sem divergência', async () => {
  const c = await cacheFalso();
  try {
    const xml = fixture('medicao_contrato');
    const ts = await saidaTs(xml);
    const registro = join(c.cache, 'registro.jsonl');
    const base = { cache: c.cache, _tabela: c._tabela, _tabelaImportador: c._tabelaImportador, plataforma: 'darwin', javaImportador: '/falso/x64/bin/java', java: '/falso/bin/java', registro };
    for (const falhar of ['timeout', true]) {
      const r = await importarEcm30(xml, { ...base, executar: javaFalso({ processo: ts.texto, falhar }).executar });
      assert.equal(r.gravado, 'fluiggers');
      assert.equal(r.comparacao.igual, null);
      assert.deepEqual(r.comparacao.diferencas, []);
      assert.ok(r.comparacao.studioFalhou);
      assert.ok(r.avisos.some((a) => a.codigo === 'W_IMPORTADOR_STUDIO_FALHOU'));
      assert.ok(!r.avisos.some((a) => a.codigo === 'W_IMPORTADOR_DIVERGE'));
    }
    // exceção que não é ErroFluxo dentro do Studio (aqui, o Java devolve nada ao ler a arquitetura)
    const { executar } = javaFalso({ processo: ts.texto });
    const quebrado = async (arquivo, args, opcoes) => (args[0] === '-XshowSettings:properties' ? null : executar(arquivo, args, opcoes));
    const r = await importarEcm30(xml, { ...base, executar: quebrado });
    assert.equal(r.gravado, 'fluiggers');
    assert.equal(r.comparacao.igual, null);
    assert.ok(r.avisos.some((a) => a.codigo === 'W_IMPORTADOR_STUDIO_FALHOU'), r.avisos.map((a) => a.codigo).join(','));
    const linhas = lerRegistro(registro);
    assert.equal(linhas.length, 3);
    for (const l of linhas) {
      assert.equal(l.igual, null, 'queda do Studio não conta como divergência no registro');
      assert.deepEqual(l.categorias, []);
      assert.equal(l.codigos.studio, 'E_IMPORTADOR_STUDIO_FALHOU');
      assert.equal(l.gravado, 'fluiggers');
    }
    // classificação
    assert.equal(studioRecusou({ code: 1, stderr: 'Exception in thread "main" java.lang.NullPointerException' }), true);
    assert.equal(studioRecusou({ code: 1, stderr: 'Exception in thread "main" java.lang.OutOfMemoryError: heap' }), false);
    assert.equal(studioRecusou({ code: 1, stderr: 'Exception in thread "main" java.lang.ClassNotFoundException: x' }), false);
    assert.equal(studioRecusou({ code: 1, stderr: 'nada' }), false);
    assert.equal(studioRecusou({ code: null, killed: true, signal: 'SIGTERM', stderr: 'Exception in thread "main" java.lang.NullPointerException' }), false);
    assert.equal(studioRecusou({ code: 'ENOENT' }), false);
  } finally {
    limpar(c.cache);
  }
});

test('comparar com os dois importadores falhando: recusa dos dois lança o do Studio; Studio caído lança o do TS', async () => {
  const c = await cacheFalso();
  try {
    const xml = fixture('medicao_contrato');
    const registro = join(c.cache, 'registro.jsonl');
    const base = { cache: c.cache, _tabela: c._tabela, _tabelaImportador: c._tabelaImportador, plataforma: 'darwin', javaImportador: '/falso/x64/bin/java', java: '/falso/bin/java', registro };
    const recusaTs = async () => ({ stdout: '{"ok":false,"error":"números perdidos","code":"E_IMPORTADOR_IDS"}' });
    await rejeita(importarEcm30(xml, { ...base, _executarTs: recusaTs, executar: javaFalso({ processo: 'x', falhar: 'recusa' }).executar }), 'E_IMPORTADOR_FALHOU', /recusou o ECM30/);
    await rejeita(importarEcm30(xml, { ...base, _executarTs: recusaTs, executar: javaFalso({ processo: 'x', falhar: 'timeout' }).executar }), 'E_IMPORTADOR_IDS');
    const [recusam, caiu] = lerRegistro(registro);
    assert.equal(recusam.igual, false);
    assert.deepEqual(recusam.categorias, ['erro']);
    assert.deepEqual(recusam.codigos, { fluiggers: 'E_IMPORTADOR_IDS', studio: 'E_IMPORTADOR_FALHOU' });
    assert.equal(recusam.gravado, null);
    assert.equal(caiu.igual, null);
    assert.deepEqual(caiu.categorias, []);
    assert.deepEqual(caiu.codigos, { fluiggers: 'E_IMPORTADOR_IDS', studio: 'E_IMPORTADOR_STUDIO_FALHOU' });
  } finally {
    limpar(c.cache);
  }
});

test('comparador: formId ausente (undefined, null, vazio) conta como igual; número e texto do mesmo número também', async () => {
  const { texto } = await saidaTs(fixture('rpa'));
  const lado = (formId) => ({ process: texto, scripts: [], literais: [], formId });
  for (const [a, b] of [[undefined, null], ['', null], [undefined, ''], [3, '3']]) {
    assert.equal(compararImportacoes({ studio: lado(a), ts: lado(b), ecm30: null }).igual, true, `${a} × ${b}`);
  }
  assert.equal(compararImportacoes({ studio: lado(null), ts: lado(3), ecm30: null }).diferencas[0].categoria, 'formId');
});
