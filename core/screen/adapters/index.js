'use strict';

const os = require('os');
const { execFile } = require('child_process');
const { commandExists } = require('../capture');

function run(command, args, timeout = 10000) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || error.message).trim()));
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

function escapePowerShell(value) {
  return String(value).replace(/'/g, "''");
}

function escapeSendKeys(value) {
  return String(value).replace(/[+^%~()[\]{}]/g, (ch) => `{${ch}}`);
}

function sendKeysToken(key) {
  const map = {
    enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}',
    backspace: '{BACKSPACE}', delete: '{DELETE}', space: ' ', up: '{UP}', down: '{DOWN}',
    left: '{LEFT}', right: '{RIGHT}', home: '{HOME}', end: '{END}', pageup: '{PGUP}',
    pagedown: '{PGDN}', insert: '{INSERT}', f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}',
    f5: '{F5}', f6: '{F6}', f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}',
  };
  const mods = { ctrl: '^', control: '^', shift: '+', alt: '%' };
  return key.split('+').map((part) => {
    const lower = part.toLowerCase();
    if (mods[lower]) return mods[lower];
    return map[lower] || escapeSendKeys(part);
  }).join('');
}

function createLinux() {
  const xdotool = commandExists('xdotool');
  const ydotool = commandExists('ydotool');
  const useX = xdotool;
  const tool = useX ? 'xdotool' : ydotool ? 'ydotool' : null;
  const caps = {
    id: tool ? `linux-${tool}` : 'linux-none',
    platform: 'linux',
    pointer: Boolean(tool),
    keyboard: Boolean(tool),
    background: Boolean(xdotool),
    open: commandExists('xdg-open'),
    available: Boolean(tool),
  };

  async function drive(action) {
    if (!tool) throw new Error('Tidak ada alat kontrol input Linux (xdotool/ydotool).');
    if (action.kind === 'move') {
      await run(tool, ['mousemove', String(action.x), String(action.y)]);
      return;
    }
    if (action.kind === 'click' || action.kind === 'double_click' || action.kind === 'right_click') {
      const button = action.kind === 'right_click' ? '3' : '1';
      const repeat = action.kind === 'double_click' ? '2' : '1';
      if (useX) {
        await run('xdotool', ['mousemove', String(action.x), String(action.y), 'click', '--repeat', repeat, button]);
      } else {
        await run('ydotool', ['mousemove', '--absolute', String(action.x), String(action.y)]);
        await run('ydotool', ['click', `0xC${button}`]);
        if (repeat === 2) await run('ydotool', ['click', `0xC${button}`]);
      }
      return;
    }
    if (action.kind === 'drag') {
      if (useX) {
        await run('xdotool', ['mousemove', String(action.fromX), String(action.fromY), 'mousedown', '1']);
        await run('xdotool', ['mousemove', String(action.toX), String(action.toY), 'mouseup', '1']);
      } else {
        await run('ydotool', ['mousemove', '--absolute', String(action.fromX), String(action.fromY)]);
        await run('ydotool', ['mousedown', '0xC1']);
        await run('ydotool', ['mousemove', '--absolute', String(action.toX), String(action.toY)]);
        await run('ydotool', ['mouseup', '0xC1']);
      }
      return;
    }
    if (action.kind === 'scroll') {
      const button = action.direction === 'up' ? '4' : '5';
      if (useX) {
        const args = action.x !== undefined ? ['mousemove', String(action.x), String(action.y)] : [];
        await run('xdotool', [...args, 'click', '--repeat', String(action.amount), button]);
      } else {
        await run('ydotool', ['click', `0xC${button}`]);
      }
      return;
    }
    if (action.kind === 'press') {
      const keys = action.keys.join('+');
      if (useX) await run('xdotool', ['key', '--clearmodifiers', keys]);
      else await run('ydotool', ['key', keys.split('+').map((key) => `${key}:1`).join(' ')]);
      return;
    }
    if (action.kind === 'type') {
      if (useX) await run('xdotool', ['type', '--clearmodifiers', '--delay', '12', action.text]);
      else await run('ydotool', ['type', action.text]);
      return;
    }
    if (action.kind === 'open') {
      if (!caps.open) throw new Error('xdg-open tidak tersedia.');
      await run('xdg-open', [action.target]);
      return;
    }
    if (action.kind === 'focus') {
      if (!useX) throw new Error('Fokus jendela hanya didukung di X11.');
      await run('xdotool', ['search', '--name', action.target, 'windowactivate', '--sync']);
      return;
    }
    throw new Error(`Aksi ${action.kind} belum didukung di Linux.`);
  }

  async function background(action, context = {}) {
    if (!xdotool) throw new Error('Mode Background memerlukan xdotool pada X11.');
    const windowId = context.target && context.target.windowId;
    if (action.kind === 'type' || action.kind === 'press') {
      if (!windowId) throw new Error('Mode Background memerlukan jendela target yang aktif.');
      if (action.kind === 'type') await run('xdotool', ['type', '--window', String(windowId), '--delay', '12', action.text]);
      else await run('xdotool', ['key', '--window', String(windowId), '--clearmodifiers', action.keys.join('+')]);
      return;
    }
    throw new Error('Mode Background pada X11 mendukung ketik dan tombol pada jendela target.');
  }

  return { caps, drive, background };
}

function createWindows() {
  const caps = {
    id: 'windows-powershell',
    platform: 'win32',
    pointer: true,
    keyboard: true,
    background: false,
    open: true,
    available: true,
  };

  async function powershell(script) {
    return run('powershell', ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], 20000);
  }

  async function drive(action) {
    const native = [
      'Add-Type -AssemblyName System.Windows.Forms;',
      'Add-Type @"',
      'using System; using System.Runtime.InteropServices;',
      'public class ExelynInput {',
      '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);',
      '[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, int e);',
      '}',
      '"@;',
    ].join(' ');
    if (action.kind === 'move') return powershell(`${native} [ExelynInput]::SetCursorPos(${action.x}, ${action.y}) | Out-Null`);
    if (['click', 'double_click', 'right_click'].includes(action.kind)) {
      const flag = action.kind === 'right_click' ? '0x0008,0x0010' : '0x0002,0x0004';
      const [down, up] = flag.split(',');
      const repeat = action.kind === 'double_click' ? 2 : 1;
      const body = Array.from({ length: repeat }, () => `[ExelynInput]::mouse_event(${down},0,0,0,0); [ExelynInput]::mouse_event(${up},0,0,0,0);`).join(' ');
      return powershell(`${native} [ExelynInput]::SetCursorPos(${action.x}, ${action.y}) | Out-Null; ${body}`);
    }
    if (action.kind === 'drag') {
      return powershell(`${native} [ExelynInput]::SetCursorPos(${action.fromX}, ${action.fromY}) | Out-Null; [ExelynInput]::mouse_event(0x0002,0,0,0,0); Start-Sleep -Milliseconds 120; [ExelynInput]::SetCursorPos(${action.toX}, ${action.toY}) | Out-Null; Start-Sleep -Milliseconds 120; [ExelynInput]::mouse_event(0x0004,0,0,0,0)`);
    }
    if (action.kind === 'scroll') {
      const delta = action.direction === 'up' ? 120 : -120;
      return powershell(`${native} ${action.x !== undefined ? `[ExelynInput]::SetCursorPos(${action.x}, ${action.y}) | Out-Null;` : ''} 1..${action.amount} | ForEach-Object { [ExelynInput]::mouse_event(0x0800,0,0,${delta},0) }`);
    }
    if (action.kind === 'type') {
      return powershell(`Add-Type -AssemblyName System.Windows.Forms; Set-Clipboard -Value '${escapePowerShell(action.text)}'; [System.Windows.Forms.SendKeys]::SendWait('^v')`);
    }
    if (action.kind === 'press') {
      return powershell(`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${escapeSendKeys(sendKeysToken(action.keys.join('+')))}')`);
    }
    if (action.kind === 'open') return powershell(`Start-Process '${escapePowerShell(action.target)}'`);
    if (action.kind === 'focus') {
      return powershell(`Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.Interaction]::AppActivate('${escapePowerShell(action.target)}')`);
    }
    throw new Error(`Aksi ${action.kind} belum didukung di Windows.`);
  }

  async function background() {
    throw new Error('Mode Background memerlukan jembatan UI Automation pada Windows. Gunakan Drive atau Guide.');
  }

  return { caps, drive, background };
}

function createMac() {
  const cliclick = commandExists('cliclick');
  const caps = {
    id: cliclick ? 'macos-cliclick' : 'macos-osascript',
    platform: 'darwin',
    pointer: Boolean(cliclick),
    keyboard: true,
    background: false,
    open: commandExists('open'),
    available: true,
  };

  async function osascript(script) {
    return run('osascript', ['-e', script], 15000);
  }

  async function drive(action) {
    if (['move', 'click', 'double_click', 'right_click', 'drag'].includes(action.kind)) {
      if (!cliclick) throw new Error('Kontrol pointer macOS butuh cliclick.');
      if (action.kind === 'move') return run('cliclick', [`m:${action.x},${action.y}`]);
      if (action.kind === 'click') return run('cliclick', [`c:${action.x},${action.y}`]);
      if (action.kind === 'double_click') return run('cliclick', [`dc:${action.x},${action.y}`]);
      if (action.kind === 'right_click') return run('cliclick', [`rc:${action.x},${action.y}`]);
      if (action.kind === 'drag') return run('cliclick', [`dd:${action.fromX},${action.fromY}`, `dm:${action.toX},${action.toY}`, `du:${action.toX},${action.toY}`]);
    }
    if (action.kind === 'scroll') {
      return osascript(`tell application "System Events" to key code ${action.direction === 'up' ? 116 : 121}`);
    }
    if (action.kind === 'type') {
      return osascript(`tell application "System Events" to keystroke "${String(action.text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
    }
    if (action.kind === 'press') {
      const key = action.keys[action.keys.length - 1];
      const using = action.keys.slice(0, -1).map((item) => `${item === 'ctrl' ? 'control down' : item === 'meta' || item === 'cmd' ? 'command down' : item === 'alt' ? 'option down' : 'shift down'}`).join(', ');
      return osascript(`tell application "System Events" to keystroke "${key}"${using ? ` using {${using}}` : ''}`);
    }
    if (action.kind === 'open') return run('open', [action.target]);
    if (action.kind === 'focus') return osascript(`tell application "${action.target}" to activate`);
    throw new Error(`Aksi ${action.kind} belum didukung di macOS.`);
  }

  async function background() {
    throw new Error('Mode Background di macOS memerlukan izin Accessibility untuk aplikasi target.');
  }

  return { caps, drive, background };
}

function createAndroid() {
  const caps = {
    id: 'android-input',
    platform: 'android',
    pointer: true,
    keyboard: true,
    background: false,
    open: true,
    available: true,
  };

  async function drive(action) {
    if (action.kind === 'click') return run('input', ['tap', String(action.x), String(action.y)]);
    if (action.kind === 'double_click') {
      await run('input', ['tap', String(action.x), String(action.y)]);
      return run('input', ['tap', String(action.x), String(action.y)]);
    }
    if (action.kind === 'right_click') throw new Error('Klik kanan tidak tersedia di Android.');
    if (action.kind === 'drag') return run('input', ['swipe', String(action.fromX), String(action.fromY), String(action.toX), String(action.toY), '400']);
    if (action.kind === 'scroll') {
      const y1 = action.direction === 'up' ? 400 : 1400;
      const y2 = action.direction === 'up' ? 1400 : 400;
      return run('input', ['swipe', '540', String(y1), '540', String(y2), '250']);
    }
    if (action.kind === 'type') return run('input', ['text', String(action.text).replace(/\s/g, '%s')]);
    if (action.kind === 'press') {
      const map = { enter: '66', back: '4', home: '3', tab: '61', escape: '111', delete: '67' };
      return run('input', ['keyevent', map[String(action.keys[0]).toLowerCase()] || '66']);
    }
    if (action.kind === 'open') return run('am', ['start', '-a', 'android.intent.action.VIEW', '-d', action.target]);
    throw new Error(`Aksi ${action.kind} belum didukung di Android.`);
  }

  async function background() {
    throw new Error('Mode Background di Android memerlukan akses Accessibility yang aktif.');
  }

  return { caps, drive, background };
}

function detect() {
  const platform = process.platform;
  if (platform === 'win32') return createWindows();
  if (platform === 'darwin') return createMac();
  const release = `${os.release()} ${process.env.PREFIX || ''}`.toLowerCase();
  if (/android|com.termux/.test(release) || (commandExists('input') && !commandExists('xdotool') && !commandExists('grim'))) return createAndroid();
  return createLinux();
}

module.exports = { detect, escapeSendKeys, sendKeysToken };
