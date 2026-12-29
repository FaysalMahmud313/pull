import { spawn } from 'node:child_process';
import electron from 'electron';
import { buildApp } from './build.mjs';

await buildApp('dev');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, ['out/dev/main.cjs', ...process.argv.slice(2)], { stdio: 'inherit', env });
child.on('exit', (code) => process.exit(code ?? 0));
