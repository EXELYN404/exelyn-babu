'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

async function available() {
  return process.platform === 'win32';
}

function escapeXml(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildScript(message, callback) {
  const actions = Array.isArray(message.actions) ? message.actions.slice(0, 3) : [];
  const buttons = actions.map((action) => `<action content="${escapeXml(action.label)}" arguments="action:${escapeXml(action.action)}:${escapeXml(action.taskId || '')}" activationType="background"/>`).join('');
  const input = message.reply
    ? '<input id="reply" type="text" placeHolderContent="Balas EXELYN..."/><action content="Kirim" arguments="reply" activationType="background" hint-inputId="reply"/>'
    : '';
  const xml = `<toast scenario="${message.urgency === 'HIGH' ? 'urgent' : 'default'}"><visual><binding template="ToastGeneric"><text>${escapeXml(message.title || 'EXELYN')}</text><text>${escapeXml(String(message.body || '').slice(0, 300))}</text></binding></visual>${input}${buttons}</toast>`;
  const base = callback.base;
  const token = callback.token;
  return `
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml(@'
${xml}
'@)
$toast = New-Object Windows.UI.Notifications.ToastNotification $xml
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
$handler = {
  param($sender, $e)
  $args = $e.Argument
  if ($args -eq 'reply') {
    $text = $sender.Content.GetElementsByTagName('input').Item(0).GetAttribute('value')
    if (-not $text) { $text = $sender.Content.GetElementsByTagName('input').Item(0).InnerText }
    $body = @{ text = $text; messageId = '${message.id}' } | ConvertTo-Json
    Invoke-RestMethod -Uri '${base}/api/autonomous/reply?token=${token}' -Method Post -ContentType 'application/json' -Body $body | Out-Null
  } elseif ($args -like 'action:*') {
    $parts = $args.Split(':')
    $body = @{ action = $parts[1]; taskId = $parts[2] } | ConvertTo-Json
    Invoke-RestMethod -Uri '${base}/api/autonomous/action?token=${token}' -Method Post -ContentType 'application/json' -Body $body | Out-Null
  }
}
Register-ObjectEvent -InputObject $toast -EventName Activated -Action $handler | Out-Null
$notifier.Show($toast)
Start-Sleep -Seconds 600
`;
}

async function send(message, callback) {
  const scriptPath = path.join(os.tmpdir(), `exelyn-toast-${process.pid}-${Date.now()}.ps1`);
  fs.writeFileSync(scriptPath, buildScript(message, callback), 'utf8');
  const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { ok: true, adapter: 'windows' };
}

module.exports = { available, send, id: 'windows', buildScript };
