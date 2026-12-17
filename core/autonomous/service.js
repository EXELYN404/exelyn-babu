'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { state, ROOT } = require('./config');

const NAME = 'exelyn-autonomy';
const CLI = path.join(ROOT, 'core', 'autonomous', 'cli.js');

function exec(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  return { ok: result.status === 0, status: result.status, out: `${result.stdout || ''}${result.stderr || ''}`.trim() };
}

function nodeCommand() {
  return `"${process.execPath}" "${CLI}" start`;
}

function systemdUnit() {
  return `[Unit]
Description=EXELYN autonomous daemon
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${ROOT}
ExecStart=${process.execPath} ${CLI} start
Restart=on-failure
RestartSec=5
Environment=EXELYN_AUTONOMY=1
MemoryMax=64M

[Install]
WantedBy=default.target
`;
}

function launchdPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.exelyn.autonomy</string>
  <key>ProgramArguments</key>
  <array>
    <string>${process.execPath}</string>
    <string>${CLI}</string>
    <string>start</string>
  </array>
  <key>WorkingDirectory</key><string>${ROOT}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${path.join(state.dir, 'daemon.log')}</string>
  <key>StandardErrorPath</key><string>${path.join(state.dir, 'daemon.err.log')}</string>
</dict>
</plist>
`;
}

function termuxBootScript() {
  return `#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
termux-notification --id exelyn-autonomy --title "EXELYN" --content "Daemon otonom berjalan" --ongoing --priority low
exec ${process.execPath} ${CLI} start
`;
}

function install() {
  fs.mkdirSync(state.dir, { recursive: true });
  if (state.platform === 'linux') {
    const dir = path.join(os.homedir(), '.config', 'systemd', 'user');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${NAME}.service`);
    fs.writeFileSync(file, systemdUnit());
    const reload = exec('systemctl', ['--user', 'daemon-reload']);
    const enable = exec('systemctl', ['--user', 'enable', '--now', NAME]);
    return { ok: enable.ok, platform: 'linux', file, reload, enable };
  }
  if (state.platform === 'macos') {
    const dir = path.join(os.homedir(), 'Library', 'LaunchAgents');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'dev.exelyn.autonomy.plist');
    fs.writeFileSync(file, launchdPlist());
    exec('launchctl', ['unload', file]);
    const load = exec('launchctl', ['load', file]);
    return { ok: load.ok, platform: 'macos', file, load };
  }
  if (state.platform === 'windows') {
    const result = exec('schtasks', ['/Create', '/TN', 'EXELYN-Autonomy', '/SC', 'ONLOGON', '/TR', nodeCommand(), '/RL', 'LIMITED', '/F']);
    return { ok: result.ok, platform: 'windows', task: 'EXELYN-Autonomy', result };
  }
  if (state.platform === 'android') {
    const boot = path.join(os.homedir(), '.termux', 'boot');
    fs.mkdirSync(boot, { recursive: true });
    const file = path.join(boot, 'exelyn-autonomy.sh');
    fs.writeFileSync(file, termuxBootScript(), { mode: 0o700 });
    const prefix = process.env.PREFIX || '/data/data/com.termux/files/usr';
    const svc = path.join(prefix, 'var', 'service', 'exelyn');
    let service = null;
    try {
      fs.mkdirSync(svc, { recursive: true });
      fs.writeFileSync(path.join(svc, 'run'), `#!/data/data/com.termux/files/usr/bin/sh\nexec ${process.execPath} ${CLI} start\n`, { mode: 0o700 });
      service = path.join(svc, 'run');
    } catch {}
    return { ok: true, platform: 'android', file, service };
  }
  return { ok: false, error: `platform tidak didukung: ${state.platform}` };
}

function uninstall() {
  if (state.platform === 'linux') {
    const file = path.join(os.homedir(), '.config', 'systemd', 'user', `${NAME}.service`);
    exec('systemctl', ['--user', 'disable', '--now', NAME]);
    try { fs.unlinkSync(file); } catch {}
    exec('systemctl', ['--user', 'daemon-reload']);
    return { ok: true, platform: 'linux', file };
  }
  if (state.platform === 'macos') {
    const file = path.join(os.homedir(), 'Library', 'LaunchAgents', 'dev.exelyn.autonomy.plist');
    exec('launchctl', ['unload', file]);
    try { fs.unlinkSync(file); } catch {}
    return { ok: true, platform: 'macos', file };
  }
  if (state.platform === 'windows') {
    return { ok: exec('schtasks', ['/Delete', '/TN', 'EXELYN-Autonomy', '/F']).ok, platform: 'windows' };
  }
  if (state.platform === 'android') {
    const file = path.join(os.homedir(), '.termux', 'boot', 'exelyn-autonomy.sh');
    try { fs.unlinkSync(file); } catch {}
    return { ok: true, platform: 'android', file };
  }
  return { ok: false };
}

function status() {
  if (state.platform === 'linux') {
    return { platform: 'linux', ...exec('systemctl', ['--user', 'is-active', NAME]), unit: path.join(os.homedir(), '.config', 'systemd', 'user', `${NAME}.service`) };
  }
  if (state.platform === 'macos') {
    return { platform: 'macos', ...exec('launchctl', ['list', 'dev.exelyn.autonomy']), plist: path.join(os.homedir(), 'Library', 'LaunchAgents', 'dev.exelyn.autonomy.plist') };
  }
  if (state.platform === 'windows') {
    return { platform: 'windows', ...exec('schtasks', ['/Query', '/TN', 'EXELYN-Autonomy']) };
  }
  if (state.platform === 'android') {
    return { platform: 'android', boot: path.join(os.homedir(), '.termux', 'boot', 'exelyn-autonomy.sh'), termuxServices: Boolean(process.env.PREFIX) };
  }
  return { platform: state.platform };
}

module.exports = { install, uninstall, status, systemdUnit, launchdPlist, termuxBootScript };
