# Procedência do vendor `fluiggers-fork`

Recorte do build do fork **antoniosdn/fluig-vscode-extension**, commit `f394d27` (branch
`feat/fluxo-automatico-paralelo`, sobre o `a866d44` do PR https://github.com/fluiggers/fluig-vscode-extension/pull/103; aceita fluxo manual e automático por prazo entre os mesmos elementos), licença MIT,
© 2020 Bruno Gasparetto (ver `LICENSE.txt`). Build: `npm run package` (webpack, modo produção), reprodutível.

Usado para o ECM30 sem Java nem Fluig Studio e para a CLI `fluig-bpmn`. Quando a correção sair numa versão
oficial da extensão, troque este vendor pelo da versão oficial.

## Arquivos de origem

| Arquivo | SHA-256 |
|---|---|
| `dist/extension.js` | `4983318905b740fc53990c63b8b40eab4de106264b3126c8f0fda81c674c33c1` |
| `dist/fluig-bpmn.js` | `e2ab797298433c418f159363f22ed7262206aefb2c4c109b49284893ea826398` |
| `dist/fluig-bpmn.js` do commit `24315e2` (importador) | `22e4b5ba4fb94c9ea4ed86c1689b3d6791ba2dfd3ca3bb10ba8b7075aa8e7e9b` |

## Recorte `ecm30.cjs`

Raízes: `13538` (`generateEcm30`) e `67836` (`readEcm30Events`).
Fechamento por `require` interno: 8 módulos (`13538 45010 46377 50396 67836 69129 73024 76760`); externos só `node:path` e `node:fs`.
Nenhum usa `vscode`. Cada módulo é o texto exato do bundle.

## `fluig-bpmn.cjs`

Cópia byte a byte de `dist/fluig-bpmn.js`, com extensão .cjs (este pacote é ESM). Externos: só módulos `node:` do próprio Node.

## `fluig-bpmn-import.cjs`

Cópia byte a byte de `dist/fluig-bpmn.js` do commit `24315e2` do mesmo fork, branch
`feat/importador-ecm30` (sobre o `a866d44`). **Essa branch é local: não foi enviada ao GitHub.** Para
reproduzir o build é preciso o clone local do fork com ela, na pasta `~/DESENV/fluig-vscode-extension-importador`:
os ids de módulo do webpack dependem do caminho, e o mesmo commit compilado em outra pasta dá outro hash (mesmo
tamanho, ±12 bytes). Traz o comando `fluig-bpmn import` (ECM30 do servidor →
`.process`, scripts e literais com os números do servidor, como o importador do Studio, sem Java), usado só pelo
`importarEcm30` (`src/flow/importar.js`). Fica à parte porque essa branch não tem o `f394d27`: a CLI de edição
continua sendo `fluig-bpmn.cjs`. O gerador de ECM30 (`src/core/ecm30/generate.ts`) é o mesmo nos dois commits.

## `runtime/bpmn/creation-template.process.gz.b64`

Cópia byte a byte do modelo visual do fork. A CLI procura `runtime/bpmn/` a partir do próprio diretório; sem ele,
toda operação que cria elemento ou fluxo falha com "O catálogo visual interno para criação de elementos não foi encontrado.".
