'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

async function available() {
  return process.platform === 'win32';
}

function escapeXml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function psString(value) {
  return `'${String(value || '').replace(/'/g, "''")}'`;
}

function buildScript(message, callback) {
  const base = String(callback.base || '').replace(/\/$/, '');
  const token = callback.token || '';
  const taskId = message.taskId || '';
  const messageId = message.messageId || '';
  const canReply = Boolean(base);
  const actions = canReply ? (message.actions || []) : [];
  const buttons = actions.map((action) => (
    `<action content="${escapeXml(action.label)}" arguments="${escapeXml(action.id)}" activationType="background"/>`
  )).join('');
  const input = canReply && message.reply
    ? '<input id="reply" type="text" placeHolderContent="Balas EXEL..."/><action content="Kirim" arguments="reply" activationType="background" hint-inputId="reply"/>'
    : '';
  const xml = `<toast scenario="${message.urgency === 'HIGH' ? 'urgent' : 'default'}"><visual><binding template="ToastGeneric"><text>${escapeXml(message.title || 'EXEL')}</text><text>${escapeXml(String(message.body || '').slice(0, 300))}</text></binding></visual>${input}${buttons}</toast>`;
  const replyUri = `${base}/api/exel/reply?token=${encodeURIComponent(token)}&messageId=${encodeURIComponent(messageId)}&text=`;
  const actionUri = `${base}/api/exel/action?token=${encodeURIComponent(token)}&taskId=${encodeURIComponent(taskId)}&action=`;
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
  $argument = $e.Argument
  if ($argument -eq 'reply') {
    $field = $sender.Content.GetElementsByTagName('input').Item(0)
    $text = $field.GetAttribute('value')
    if (-not $text) { $text = $field.InnerText }
    if ($text) { Invoke-RestMethod -Uri (${psString(replyUri)} + [uri]::EscapeDataString($text)) -Method Get | Out-Null }
  } elseif (${psString(actions.map((action) => action.id).join(','))}.Split(',') -contains $argument) {
    Invoke-RestMethod -Uri (${psString(actionUri)} + [uri]::EscapeDataString($argument)) -Method Get | Out-Null
  }
}
Register-ObjectEvent -InputObject $toast -EventName Activated -Action $handler | Out-Null
$notifier.Show($toast)
Start-Sleep -Seconds 600
`;
}

async function send(message, callback) {
  const scriptPath = path.join(os.tmpdir(), `exel-toast-${process.pid}-${Date.now()}.ps1`);
  fs.writeFileSync(scriptPath, buildScript(message, callback), 'utf8');
  const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  return { ok: true, adapter: 'windows' };
}

module.exports = { available, send, buildScript, id: 'windows' };
