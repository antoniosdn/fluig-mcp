#!/usr/bin/env node
// Gera vendor/fluiggers-fork/ a partir do build do fork antoniosdn/fluig-vscode-extension (MIT):
//   - ecm30.cjs: recorte de dist/extension.js com o gerador de ECM30 (generateEcm30) e o leitor de eventos
//     (readEcm30Events), em TypeScript compilado, sem Java nem Fluig Studio;
//   - fluig-bpmn.cjs: a CLI fluig-bpmn inteira (dist/fluig-bpmn.js; .cjs porque este pacote é ESM);
//   - fluig-bpmn-import.cjs: a CLI fluig-bpmn do commit do importador ECM30 → .process (branch feat/importador-ecm30),
//     usada só para `fluig-bpmn import`. É outra branch, que ainda não tem a correção do fluxo automático paralelo
//     (f394d27): por isso fica num arquivo à parte e a CLI de edição continua a do COMMIT.
// Só LÊ texto: nunca executa nem importa o código da extensão.
//   node scripts/vendor-fluiggers-fork.mjs <pasta do fork no COMMIT, compilada com `npm run package`> \
//        --importador <pasta do fork no COMMIT_IMPORTADOR, compilada> [--conferir]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Commit do fork (branch feat/fluxo-automatico-paralelo, sobre o a866d44 do PR fluiggers/fluig-vscode-extension#103) e os
// hashes do build de produção dele (`npm run package`, reprodutível).
export const COMMIT = 'f394d27';
// Commit do importador (branch local feat/importador-ecm30, sobre o a866d44; não enviada ao GitHub).
export const COMMIT_IMPORTADOR = '24315e2';
const ORIGEM_IMPORTADOR = {
  'dist/fluig-bpmn.js': '22e4b5ba4fb94c9ea4ed86c1689b3d6791ba2dfd3ca3bb10ba8b7075aa8e7e9b',
};
const DESTINO = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'fluiggers-fork');
const ORIGEM = {
  'dist/extension.js': '4983318905b740fc53990c63b8b40eab4de106264b3126c8f0fda81c674c33c1',
  'dist/fluig-bpmn.js': 'e2ab797298433c418f159363f22ed7262206aefb2c4c109b49284893ea826398',
  // Modelo visual que a CLI usa para criar elementos (procura em runtime/bpmn a partir do próprio diretório).
  'runtime/bpmn/creation-template.process.gz.b64': '14ded7b88e745e70c877c6fab0ecc9c4076cb55aa80a4ae8e1ac4c025fe2e9c6',
  LICENSE: null, // conferido pelo texto (MIT, Bruno Gasparetto), não por hash
};
// Raízes do recorte, achadas pelo que o módulo exporta (o número do módulo muda a cada build).
const RAIZES = { generateEcm30: /\.generateEcm30=/, readEcm30Events: /\.readEcm30Events=/ };
const EXTERNOS_PERMITIDOS = new Set(['node:path', 'node:fs']);
const CABECALHO =
  `/*! Recorte de fluig-vscode-extension (fork antoniosdn, commit ${COMMIT}), dist/extension.js. MIT, Copyright (c) 2020 Bruno Gasparetto (ver LICENSE.txt). Gerado por scripts/vendor-fluiggers-fork.mjs; não editar. */\n`;

const sha = (b) => createHash('sha256').update(b).digest('hex');
const falhar = (msg) => {
  console.error(`ERRO: ${msg}`);
  process.exit(1);
};

const args = process.argv.slice(2);
const conferir = args.includes('--conferir');
const iImp = args.indexOf('--importador');
const pastaImportador = iImp >= 0 ? args[iImp + 1] : null;
const pasta = args.find((a, i) => !a.startsWith('--') && i !== iImp + 1);
if (!pasta || !pastaImportador) {
  falhar('uso: node scripts/vendor-fluiggers-fork.mjs <pasta do fork compilada> --importador <pasta do fork no commit do importador, compilada> [--conferir]');
}

const bytes = {};
for (const [rel, esperado] of Object.entries(ORIGEM)) {
  bytes[rel] = readFileSync(join(pasta, rel));
  if (esperado && sha(bytes[rel]) !== esperado) {
    falhar(`${rel}: SHA-256 ${sha(bytes[rel])}, esperado ${esperado}. Compile o commit ${COMMIT} do fork com \`npm run package\`.`);
  }
}
const bytesImportador = {};
for (const [rel, esperado] of Object.entries(ORIGEM_IMPORTADOR)) {
  bytesImportador[rel] = readFileSync(join(pastaImportador, rel));
  if (sha(bytesImportador[rel]) !== esperado) {
    falhar(`${rel} (importador): SHA-256 ${sha(bytesImportador[rel])}, esperado ${esperado}. Compile o commit ${COMMIT_IMPORTADOR} do fork com \`npm run package\`.`);
  }
}
if (!readFileSync(join(pastaImportador, 'LICENSE')).equals(bytes.LICENSE)) falhar('LICENSE do commit do importador difere da do COMMIT');
const cliImportador = bytesImportador['dist/fluig-bpmn.js'].toString('utf8');
if (!cliImportador.includes('importCommand') || !cliImportador.includes('E_IMPORTADOR_IDS')) falhar('a CLI do commit do importador não tem o comando import');
for (const r of cliImportador.matchAll(/require\("([^"]*)"\)/g)) {
  if (!r[1].startsWith('node:')) falhar(`fluig-bpmn-import: require("${r[1]}") fora dos módulos node:`);
}

const licenca = bytes.LICENSE.toString('utf8');
if (!/MIT License/.test(licenca) || !/Bruno Gasparetto/.test(licenca)) falhar('LICENSE do fork não é a MIT de Bruno Gasparetto');

const fonte = bytes['dist/extension.js'].toString('utf8');
if (Buffer.byteLength(fonte, 'utf8') !== bytes['dist/extension.js'].length) falhar('extension.js não é UTF-8 puro');

// Módulos webpack: `,<id>(e,t,i){` ou `{<id>(e,t,i){`, delimitados pelo início do seguinte.
const reInicio = /[,{](\d+)\((\w+)?(?:,(\w+))?(?:,(\w+))?\)\{/g;
const achados = [];
let m;
while ((m = reInicio.exec(fonte))) achados.push({ id: m[1], p3: m[4] || null, ini: m.index + 1 });
if (new Set(achados.map((a) => a.id)).size !== achados.length) falhar('ids de módulo repetidos');
const porId = new Map();
achados.forEach((a, i) => {
  const fim = i + 1 < achados.length ? achados[i + 1].ini - 1 : null;
  porId.set(a.id, { ...a, texto: fim === null ? null : fonte.slice(a.ini, fim) });
});

const raizes = {};
for (const [nome, re] of Object.entries(RAIZES)) {
  // A raiz é o módulo que exporta a função (`t.<nome>=`); quem só a usa não casa.
  const candidatos = [...porId.values()].filter((a) => a.texto && re.test(a.texto) && !a.texto.includes('require("vscode")'));
  if (candidatos.length !== 1) falhar(`raiz ${nome}: ${candidatos.length} módulos candidatos (${candidatos.map((a) => a.id).join(', ')})`);
  raizes[nome] = candidatos[0].id;
}

const fechamento = new Set();
const fila = Object.values(raizes);
while (fila.length) {
  const id = fila.pop();
  if (fechamento.has(id)) continue;
  const mod = porId.get(id);
  if (!mod) falhar(`módulo ${id} não encontrado`);
  if (mod.texto === null) falhar(`módulo ${id} sem fim determinável (último do bundle)`);
  fechamento.add(id);
  if (!mod.p3) continue;
  const re = new RegExp(`(?<![\\w$.])${mod.p3.replace(/\$/g, '\\$')}\\((\\d+)\\)`, 'g');
  let r;
  while ((r = re.exec(mod.texto))) fila.push(r[1]);
}
const ids = [...fechamento].sort((a, b) => Number(a) - Number(b));
for (const id of ids) {
  const t = porId.get(id).texto;
  if (!t.endsWith('}')) falhar(`módulo ${id} não termina em }`);
  if (t.includes('require("vscode")')) falhar(`módulo ${id} usa vscode`);
  for (const r of t.matchAll(/require\("([^"]*)"\)/g)) {
    if (!EXTERNOS_PERMITIDOS.has(r[1])) falhar(`módulo ${id} faz require("${r[1]}"), fora de ${[...EXTERNOS_PERMITIDOS].join(', ')}`);
  }
}

const ecm30Cjs =
  `${CABECALHO}module.exports={raizes:${JSON.stringify(raizes)},modulos:{\n` +
  ids.map((id) => porId.get(id).texto).join(',\n') +
  '\n}};\n';
try {
  new vm.Script(ecm30Cjs);
} catch (e) {
  falhar(`ecm30.cjs não compila: ${e.message}`);
}

const procedencia = `# Procedência do vendor \`fluiggers-fork\`

Recorte do build do fork **antoniosdn/fluig-vscode-extension**, commit \`${COMMIT}\` (branch
\`feat/fluxo-automatico-paralelo\`, sobre o \`a866d44\` do PR https://github.com/fluiggers/fluig-vscode-extension/pull/103; aceita fluxo manual e automático por prazo entre os mesmos elementos), licença MIT,
© 2020 Bruno Gasparetto (ver \`LICENSE.txt\`). Build: \`npm run package\` (webpack, modo produção), reprodutível.

Usado para o ECM30 sem Java nem Fluig Studio e para a CLI \`fluig-bpmn\`. Quando a correção sair numa versão
oficial da extensão, troque este vendor pelo da versão oficial.

## Arquivos de origem

| Arquivo | SHA-256 |
|---|---|
| \`dist/extension.js\` | \`${ORIGEM['dist/extension.js']}\` |
| \`dist/fluig-bpmn.js\` | \`${ORIGEM['dist/fluig-bpmn.js']}\` |
| \`dist/fluig-bpmn.js\` do commit \`${COMMIT_IMPORTADOR}\` (importador) | \`${ORIGEM_IMPORTADOR['dist/fluig-bpmn.js']}\` |

## Recorte \`ecm30.cjs\`

Raízes: \`${raizes.generateEcm30}\` (\`generateEcm30\`) e \`${raizes.readEcm30Events}\` (\`readEcm30Events\`).
Fechamento por \`require\` interno: ${ids.length} módulos (\`${ids.join(' ')}\`); externos só \`node:path\` e \`node:fs\`.
Nenhum usa \`vscode\`. Cada módulo é o texto exato do bundle.

## \`fluig-bpmn.cjs\`

Cópia byte a byte de \`dist/fluig-bpmn.js\`, com extensão .cjs (este pacote é ESM). Externos: só módulos \`node:\` do próprio Node.

## \`fluig-bpmn-import.cjs\`

Cópia byte a byte de \`dist/fluig-bpmn.js\` do commit \`${COMMIT_IMPORTADOR}\` do mesmo fork, branch
\`feat/importador-ecm30\` (sobre o \`a866d44\`). **Essa branch é local: não foi enviada ao GitHub.** Para
reproduzir o build é preciso o clone local do fork com ela, na pasta \`~/DESENV/fluig-vscode-extension-importador\`:
os ids de módulo do webpack dependem do caminho, e o mesmo commit compilado em outra pasta dá outro hash (mesmo
tamanho, ±12 bytes). Traz o comando \`fluig-bpmn import\` (ECM30 do servidor →
\`.process\`, scripts e literais com os números do servidor, como o importador do Studio, sem Java), usado só pelo
\`importarEcm30\` (\`src/flow/importar.js\`). Fica à parte porque essa branch não tem o \`${COMMIT}\`: a CLI de edição
continua sendo \`fluig-bpmn.cjs\`. O gerador de ECM30 (\`src/core/ecm30/generate.ts\`) é o mesmo nos dois commits.

## \`runtime/bpmn/creation-template.process.gz.b64\`

Cópia byte a byte do modelo visual do fork. A CLI procura \`runtime/bpmn/\` a partir do próprio diretório; sem ele,
toda operação que cria elemento ou fluxo falha com "O catálogo visual interno para criação de elementos não foi encontrado.".
`;

const saida = {
  'LICENSE.txt': bytes.LICENSE,
  'ecm30.cjs': Buffer.from(ecm30Cjs, 'utf8'),
  'fluig-bpmn.cjs': bytes['dist/fluig-bpmn.js'],
  'fluig-bpmn-import.cjs': bytesImportador['dist/fluig-bpmn.js'],
  'runtime/bpmn/creation-template.process.gz.b64': bytes['runtime/bpmn/creation-template.process.gz.b64'],
  'PROCEDENCIA.md': Buffer.from(procedencia, 'utf8'),
};

if (conferir) {
  let ok = true;
  for (const [nome, conteudo] of Object.entries(saida)) {
    let atual = null;
    try {
      atual = readFileSync(join(DESTINO, nome));
    } catch {
      /* ausente */
    }
    if (!atual || !atual.equals(conteudo)) {
      console.error(`DIFERE: ${nome}`);
      ok = false;
    }
  }
  if (!ok) process.exit(1);
  console.log('vendor confere com o build do fork');
} else {
  mkdirSync(DESTINO, { recursive: true });
  for (const [nome, conteudo] of Object.entries(saida)) {
    mkdirSync(dirname(join(DESTINO, nome)), { recursive: true });
    writeFileSync(join(DESTINO, nome), conteudo);
  }
  const hashes = Object.fromEntries(Object.entries(saida).filter(([n]) => n !== 'PROCEDENCIA.md').map(([n, c]) => [n, sha(c)]));
  console.log(JSON.stringify({ raizes, modulos: ids, hashes }, null, 2));
}
