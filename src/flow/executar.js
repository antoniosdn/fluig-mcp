/**
 * Execução de processo filho para a CLI do importador TS (`fluig-bpmn import`, vendor/fluiggers-fork).
 */
import { execFile } from 'node:child_process';

/** Executável padrão: child_process.execFile em promessa; no erro, stdout e stderr vão junto. */
export function executarPadrao(arquivo, args, opcoes) {
  return new Promise((resolve, reject) => {
    execFile(arquivo, args, opcoes, (erro, stdout, stderr) => {
      if (erro) {
        erro.stdout = stdout;
        erro.stderr = stderr;
        reject(erro);
      } else resolve({ stdout, stderr });
    });
  });
}

export const OPCOES_EXECUCAO = Object.freeze({ windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
