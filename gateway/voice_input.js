'use strict';

const voice = require('../core/screen/voice');

const MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_MIME = 'audio/ogg';

function mediaOf(message = {}) {
  return message.voice || message.audio || message.video_note || null;
}

function mimeOf(media = {}) {
  return String(media.mime_type || DEFAULT_MIME);
}

async function transcribeMedia(ctx, media, options = {}) {
  if (!media || !media.file_id) throw new Error('This message has no audio attachment.');
  if (Number(media.file_size) > MAX_BYTES) throw new Error('Audio is larger than 20 MB.');
  const link = await ctx.telegram.getFileLink(media.file_id);
  const url = typeof link === 'string' ? link : (link && link.href) || String(link);
  const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error(`Telegram file download failed (${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) throw new Error('Downloaded audio is empty.');
  if (buffer.length > MAX_BYTES) throw new Error('Audio is larger than 20 MB.');
  return voice.transcribe(buffer, mimeOf(media), { language: options.language });
}

module.exports = { mediaOf, mimeOf, transcribeMedia, MAX_BYTES };
