#!/usr/bin/env node
// Builds the Frog Deck firmware in Docker and publishes the web installer's
// files. Run it from anywhere (node and Docker are all it needs):
//
//   node firmware/frog-deck/build.mjs            icons + firmware + installer files
//   node firmware/frog-deck/build.mjs --test     the native unit tests only
//   node firmware/frog-deck/build.mjs --sim      render the UI simulator's screenshots
//   node firmware/frog-deck/build.mjs --all      tests, simulator, then the firmware
//
// Output (firmware): apps/web/public/firmware/frog-deck/
//   frog-deck-<version>.bin   merged factory image, flashed at offset 0
//   manifest.json             the ESP Web Tools manifest
//   frog-deck-<version>.app.bin, ota.json   the app alone and what it is, for
//                             wireless updates (devices install what ota.json names)
// The version comes from lib/frogdeck_core/src/fd_version.h (FW_VERSION).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { png, readPpm } from './tools/png.mjs';

const firmwareDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(firmwareDir, '..', '..');
const publicDir = join(repoRoot, 'apps', 'web', 'public', 'firmware', 'frog-deck');
const stageDir = join(firmwareDir, '.out');
const PLATFORMIO_VOLUME = 'frogdeck-platformio';
const BUILD_VOLUME = 'frogdeck-build';
/** An app slot in min_spiffs.csv (kUpdateSizeMax in fd_update.h). */
const APP_SLOT = 0x1e0000;

const args = new Set(process.argv.slice(2));
const all = args.has('--all');
const wantTest = all || args.has('--test');
const wantSim = all || args.has('--sim');
const wantFirmware = all || (!args.has('--test') && !args.has('--sim'));

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${commandArgs.slice(0, 3).join(' ')}… exited with ${result.status}`);
  }
  return result;
}

const dockerPath = (path) => path.replace(/\\/g, '/');

function version() {
  const header = readFileSync(join(firmwareDir, 'lib', 'frogdeck_core', 'src', 'fd_version.h'), 'utf8');
  const match = /#define FW_VERSION "([^"]+)"/.exec(header);
  if (!match) throw new Error('FW_VERSION not found in fd_version.h');
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}(?:[-+][0-9A-Za-z.-]{1,20})?$/.test(match[1])) {
    throw new Error(`FW_VERSION "${match[1]}" isn't a version DECK_DEVICE_FIRMWARE_VERSION accepts`);
  }
  return match[1];
}

function buildImage() {
  const dockerfile = readFileSync(join(firmwareDir, 'docker', 'Dockerfile'));
  const tag = `frogdeck-pio:${createHash('sha256').update(dockerfile).digest('hex').slice(0, 12)}`;
  const exists = spawnSync('docker', ['image', 'inspect', tag], { stdio: 'ignore' }).status === 0;
  if (!exists) run('docker', ['build', '-t', tag, dockerPath(join(firmwareDir, 'docker'))]);
  return tag;
}

function container(image, mode, extra = []) {
  mkdirSync(stageDir, { recursive: true });
  run('docker', [
    'run',
    '--rm',
    '-v',
    `${PLATFORMIO_VOLUME}:/root/.platformio`,
    '-v',
    `${BUILD_VOLUME}:/build`,
    '-v',
    `${dockerPath(firmwareDir)}:/src:ro`,
    '-v',
    `${dockerPath(stageDir)}:/out`,
    image,
    'sh',
    '/src/tools/container-build.sh',
    mode,
    ...extra,
  ]);
}

function publishFirmware(fw) {
  const name = `frog-deck-${fw}.bin`;
  const appName = `frog-deck-${fw}.app.bin`;
  const built = join(stageDir, name);
  const builtApp = join(stageDir, appName);
  for (const file of [name, appName]) {
    if (!existsSync(join(stageDir, file))) throw new Error(`${file} wasn't built`);
  }
  const app = readFileSync(builtApp);
  if (app[0] !== 0xe9) throw new Error(`${appName} isn't an ESP32 app image`);
  if (app.length > APP_SLOT) throw new Error(`${appName} (${app.length} bytes) doesn't fit its slot`);
  mkdirSync(publicDir, { recursive: true });
  // Keep only the current version's image (FROG-DECK-DEVICE-API.md §10).
  for (const file of readdirSync(publicDir)) {
    if (/^frog-deck-.+\.bin$/.test(file) && file !== name && file !== appName) rmSync(join(publicDir, file));
  }
  copyFileSync(built, join(publicDir, name));
  copyFileSync(builtApp, join(publicDir, appName));
  const manifest = {
    name: 'Frog Deck',
    version: fw,
    new_install_prompt_erase: true,
    builds: [{ chipFamily: 'ESP32', parts: [{ path: name, offset: 0 }] }],
  };
  writeFileSync(join(publicDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const ota = {
    version: fw,
    path: appName,
    size: app.length,
    sha256: createHash('sha256').update(app).digest('hex'),
  };
  writeFileSync(join(publicDir, 'ota.json'), `${JSON.stringify(ota, null, 2)}\n`);
  const image = readFileSync(built);
  console.log(
    `\nPublished ${name} (${image.length} bytes, sha256 ${createHash('sha256').update(image).digest('hex')})` +
      `\n${appName} (${app.length} bytes, sha256 ${ota.sha256}), manifest.json and ota.json to ${publicDir}`,
  );
}

function convertScreenshots() {
  const simDir = join(stageDir, 'sim');
  const files = existsSync(stageDir) ? readdirSync(stageDir).filter((file) => file.endsWith('.ppm')) : [];
  mkdirSync(simDir, { recursive: true });
  for (const file of files) {
    const { width, height, rgb } = readPpm(readFileSync(join(stageDir, file)));
    writeFileSync(join(simDir, file.replace(/\.ppm$/, '.png')), png(width, height, rgb));
    rmSync(join(stageDir, file));
  }
  console.log(`\n${files.length} simulator screenshots in ${simDir}`);
}

try {
  const fw = version();
  run(process.execPath, [join(firmwareDir, 'tools', 'gen-icons.mjs')]);
  const image = buildImage();
  if (wantTest) container(image, 'test');
  if (wantSim) {
    container(image, 'sim');
    convertScreenshots();
  }
  if (wantFirmware) {
    container(image, 'firmware', [fw]);
    publishFirmware(fw);
  }
} catch (error) {
  console.error(`\nbuild.mjs: ${error.message}`);
  process.exit(1);
}
