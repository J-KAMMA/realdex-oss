// Release build of the RealDEX desktop app with local paths stripped from the binary, then a scan.
//
// Rust embeds source paths in panic messages and debug info. Without --remap-path-prefix those are
// the builder's own folders (user name included). This script maps the repository, Cargo's and
// rustup's homes, the target directory and the home folder to neutral names, builds, and then
// refuses the result if the user name or a home-folder path is still inside the executable.
//
//   node scripts/build-release.mjs            build and scan
//   node scripts/build-release.mjs --bundle   also make the NSIS installer (npx tauri build)
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const desktop = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const tauriDir = path.join(desktop, 'src-tauri');
const home = homedir();
const cargoHome = process.env.CARGO_HOME || path.join(home, '.cargo');
const rustupHome = process.env.RUSTUP_HOME || path.join(home, '.rustup');
const targetDir = path.resolve(process.env.CARGO_TARGET_DIR || path.join(tauriDir, 'target'));

// Later entries win when several match, so the broad home mapping comes first.
const maps = [[home, '/home'], [path.dirname(desktop), '/realdex-oss'], [desktop, '/realdex-oss/desktop'], [cargoHome, '/cargo'], [rustupHome, '/rustup'], [targetDir, '/target']];
const flags = [];
for (const [from, to] of maps) for (const variant of new Set([from, from.replaceAll('\\', '/')])) flags.push(`--remap-path-prefix=${variant}=${to}`);
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') };
delete env.RUSTFLAGS;
// C code built by the cc crate (libusb for Trezor) embeds __FILE__ in assert(); MSVC's assert keeps
// it as a wide string. NDEBUG drops those asserts; the prefix map covers gcc and clang.
const cflags = process.platform === 'win32' ? ['/DNDEBUG'] : ['-DNDEBUG', `-ffile-prefix-map=${home}=/home`];
env.CFLAGS = [process.env.CFLAGS, ...cflags].filter(Boolean).join(' ');

const bundle = process.argv.includes('--bundle');
const run = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' }); if (r.status !== 0) process.exit(r.status ?? 1); };
if (bundle) run('npx', ['tauri', 'build'], desktop);
else run('cargo', ['build', '--release'], tauriDir);

const exe = path.join(targetDir, 'release', process.platform === 'win32' ? 'realdex.exe' : 'realdex');
if (!existsSync(exe)) { console.error('no executable at the expected place'); process.exit(1); }
const bytes = readFileSync(exe);
const needles = [userInfo().username, home, home.replaceAll('\\', '/'), 'C:\\Users', 'C:/Users', '/home/' + userInfo().username].filter((n) => n && n.length >= 3);
const hits = [];
for (const needle of new Set(needles)) {
  for (const encoding of ['latin1', 'utf16le']) {
    const at = bytes.indexOf(Buffer.from(needle, encoding));
    if (at >= 0) hits.push(`${encoding} match at ${at} for a ${needle.length}-character local name`);
  }
}
if (hits.length) { console.error('local paths remain in the binary:\n' + hits.join('\n')); process.exit(1); }
console.log(`ok: ${(bytes.length / 1048576).toFixed(1)} MiB, no user name or home path inside`);
