import { spawn } from 'node:child_process';

const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';

function run(name, command, args) {
  const child = spawn(command, args, { stdio: 'inherit', shell: false });
  child.on('exit', (code) => {
    console.log(`[${name}] завершён с кодом ${code}`);
    process.exit(code ?? 0);
  });
  return child;
}

const api = run('api', npm, ['run', 'dev:api']);
const web = run('web', npm, ['run', 'dev']);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    api.kill();
    web.kill();
    process.exit(0);
  });
}
