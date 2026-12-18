'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const TIMEOUT = 8000;
const TEMP_DIR = path.join(os.tmpdir(), 'exelyn-screen');

function run(command, args, timeout = TIMEOUT) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' }, (error, stdout, stderr) => {
      if (error) {
        const message = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr || error.message);
        reject(new Error(message.trim() || error.message));
        return;
      }
      resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || ''));
    });
  });
}

function commandExists(command) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  return dirs.some((dir) => {
    try {
      fs.accessSync(path.join(dir, command), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function candidates() {
  const platform = process.platform;
  if (platform === 'darwin') {
    return [
      { name: 'screencapture', run: async () => {
        const file = path.join(TEMP_DIR, `shot-${crypto.randomBytes(4).toString('hex')}.png`);
        await run('screencapture', ['-x', '-t', 'png', file]);
        const data = fs.readFileSync(file);
        fs.rmSync(file, { force: true });
        return data;
      } },
    ];
  }
  if (platform === 'win32') {
    return [
      { name: 'powershell', run: async () => {
        const file = path.join(TEMP_DIR, `shot-${crypto.randomBytes(4).toString('hex')}.png`);
        const script = [
          'Add-Type -AssemblyName System.Windows.Forms,System.Drawing;',
          '$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;',
          '$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height;',
          '$g=[System.Drawing.Graphics]::FromImage($bmp);',
          '$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);',
          `$bmp.Save('${file.replace(/'/g, "''")}',[System.Drawing.Imaging.ImageFormat]::Png);`,
          '$g.Dispose();$bmp.Dispose();',
        ].join(' ');
        await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], 15000);
        const data = fs.readFileSync(file);
        fs.rmSync(file, { force: true });
        return data;
      } },
    ];
  }
  return [
    { name: 'grim', run: async () => run('grim', ['-t', 'png', '-']) },
    { name: 'gnome-screenshot', run: async () => {
      const file = path.join(TEMP_DIR, `shot-${crypto.randomBytes(4).toString('hex')}.png`);
      await run('gnome-screenshot', ['-f', file]);
      const data = fs.readFileSync(file);
      fs.rmSync(file, { force: true });
      return data;
    } },
    { name: 'import', run: async () => run('import', ['-window', 'root', 'png:-']) },
    { name: 'scrot', run: async () => {
      const file = path.join(TEMP_DIR, `shot-${crypto.randomBytes(4).toString('hex')}.png`);
      await run('scrot', ['-o', '-z', file]);
      const data = fs.readFileSync(file);
      fs.rmSync(file, { force: true });
      return data;
    } },
    { name: 'screencap', run: async () => run('screencap', ['-p']) },
  ];
}

function available() {
  const list = candidates();
  const found = list.find((item) => commandExists(item.name));
  return { available: Boolean(found), command: found ? found.name : null, platform: process.platform };
}

async function capture() {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
  const list = candidates();
  const errors = [];
  for (const item of list) {
    if (!commandExists(item.name)) continue;
    try {
      const buffer = await item.run();
      if (!buffer || buffer.length < 1024) throw new Error('frame kosong');
      return {
        buffer,
        mime: 'image/png',
        command: item.name,
        bytes: buffer.length,
        hash: crypto.createHash('sha256').update(buffer).digest('hex'),
        capturedAt: Date.now(),
      };
    } catch (err) {
      errors.push(`${item.name}: ${err.message}`);
    }
  }
  const hint = errors.length ? errors.join('; ') : 'Tidak ada perintah tangkap layar yang tersedia.';
  throw new Error(`Tangkap layar gagal (${process.platform}): ${hint}`);
}

module.exports = { capture, available, commandExists };
