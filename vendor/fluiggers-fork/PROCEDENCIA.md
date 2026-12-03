# Procedência do vendor `fluiggers-fork`

Recorte do build do fork **antoniosdn/fluig-vscode-extension**, commit `a866d44` (branch
`fix/ecm30-accesslevel-bpmnversion`, PR https://github.com/fluiggers/fluig-vscode-extension/pull/103), licença MIT,
© 2020 Bruno Gasparetto (ver `LICENSE.txt`). Build: `npm run package` (webpack, modo produção), reprodutível.

Usado para o ECM30 sem Java nem Fluig Studio e para a CLI `fluig-bpmn`. Quando a correção sair numa versão
oficial da extensão, troque este vendor pelo da versão oficial.

## Arquivos de origem

| Arquivo | SHA-256 |
|---|---|
| `dist/extension.js` | `e15e19fa638aea4322c388a95fdf277e48723e4ee63af980d7908c62e5cf013c` |
| `dist/fluig-bpmn.js` | `f8aba99cd9ce6ec3b8ab07d9101b7275394476e8c72d6ec48e1ad5f11665372c` |

## Recorte `ecm30.cjs`

Raízes: `13538` (`generateEcm30`) e `67836` (`readEcm30Events`).
Fechamento por `require` interno: 8 módulos (`13538 45010 46377 50396 67836 69129 73024 76760`); externos só `node:path` e `node:fs`.
Nenhum usa `vscode`. Cada módulo é o texto exato do bundle.

## `fluig-bpmn.cjs`

Cópia byte a byte de `dist/fluig-bpmn.js`, com extensão .cjs (este pacote é ESM). Externos: só módulos `node:` do próprio Node.
