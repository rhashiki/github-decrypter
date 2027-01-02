// Manual CLI only. Do not expose this process runner as a Studio endpoint.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isAbsolute } from 'node:path';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

const execute = promisify(execFile);
export async function readPage(args, binary = process.env.AXIS_OBSCURA_BIN, run = execute) {
  if (args.length !== 1) throw Error('Uso: pnpm axis:read https://example.com');
  const url = URL.parse(args[0]);
  const host = url?.hostname.replace(/\.$/, '');
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
      url.port || !host.includes('.') || isIP(host) || host.startsWith('[') ||
      /\.(local|localhost|internal|lan|home|arpa)$/.test(host))
    throw Error('Informe um domínio público HTTPS sem credenciais ou porta alternativa.');
  if (!binary || !isAbsolute(binary)) throw Error('Defina AXIS_OBSCURA_BIN com o caminho absoluto do Obscura.');
  const env = { LANG: 'C.UTF-8' };
  for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'SSL_CERT_FILE']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const { stdout } = await run(binary, ['fetch', url.href, '--dump', 'text', '--timeout', '15'], {
    shell: false, timeout: 20000, killSignal: 'SIGKILL', maxBuffer: 1048576,
    windowsHide: true, env, encoding: 'utf8'
  });
  if (!stdout.trim()) throw Error('Página sem texto.');
  return { engine: 'obscura', requestedUrl: url.href, untrustedText: stdout.trim() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await readPage(process.argv.slice(2))));
  } catch (error) {
    const reason = error.code === 'ENOENT' ? 'Executável Obscura não encontrado.'
      : error.killed ? 'Tempo ou tamanho limite excedido.'
      : error.cmd || error.code ? 'Falha ao executar o Obscura. Confira o binário e a rede.'
      : error.message;
    console.error(reason);
    process.exitCode = 1;
  }
}
