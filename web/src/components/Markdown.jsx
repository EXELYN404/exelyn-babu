import { Icon } from '../icons.jsx';

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inline(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

function CodeBlock({ code, language, onApply, onRender }) {
  return (
    <div class="md-code">
      <div class="md-code-head mono">
        <span>{language || 'text'}</span>
        <span class="md-code-actions">
          <button type="button" onClick={() => navigator.clipboard?.writeText(code)} title="Copy code"><Icon name="copy" size={11} /></button>
          {onApply ? <button type="button" onClick={() => onApply(code)}>Apply to Editor</button> : null}
          {onRender ? <button type="button" onClick={() => onRender(code)}>Render in 3D</button> : null}
        </span>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}

export default function Markdown({ text, onApply, onRender }) {
  const source = String(text || '');
  const parts = [];
  const pattern = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source))) {
    if (match.index > cursor) parts.push({ type: 'text', value: source.slice(cursor, match.index) });
    parts.push({ type: 'code', language: match[1], value: match[2].replace(/\n$/, '') });
    cursor = pattern.lastIndex;
  }
  if (cursor < source.length) parts.push({ type: 'text', value: source.slice(cursor) });

  return (
    <div class="md">
      {parts.map((part, index) => {
        if (part.type === 'code') {
          return <CodeBlock key={index} code={part.value} language={part.language} onApply={onApply} onRender={onRender} />;
        }
        const lines = part.value.split('\n');
        const blocks = [];
        let paragraph = [];
        let list = [];
        const flushParagraph = () => {
          if (!paragraph.length) return;
          blocks.push(<p key={`p-${blocks.length}`} dangerouslySetInnerHTML={{ __html: inline(paragraph.join(' ')) }} />);
          paragraph = [];
        };
        const flushList = () => {
          if (!list.length) return;
          blocks.push(
            <ul key={`u-${blocks.length}`}>
              {list.map((item, itemIndex) => <li key={itemIndex} dangerouslySetInnerHTML={{ __html: inline(item) }} />)}
            </ul>,
          );
          list = [];
        };
        for (const raw of lines) {
          const line = raw.replace(/\s+$/, '');
          if (!line.trim()) { flushParagraph(); flushList(); continue; }
          const heading = line.match(/^(#{1,4})\s+(.+)$/);
          if (heading) {
            flushParagraph();
            flushList();
            const Tag = `h${Math.min(4, heading[1].length + 2)}`;
            blocks.push(<Tag key={`h-${blocks.length}`} dangerouslySetInnerHTML={{ __html: inline(heading[2]) }} />);
            continue;
          }
          const bullet = line.match(/^\s*[-*•]\s+(.+)$/);
          if (bullet) { flushParagraph(); list.push(bullet[1]); continue; }
          const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
          if (ordered) { flushParagraph(); list.push(ordered[1]); continue; }
          if (/^\s*>\s?/.test(line)) {
            flushParagraph();
            flushList();
            blocks.push(<blockquote key={`q-${blocks.length}`} dangerouslySetInnerHTML={{ __html: inline(line.replace(/^\s*>\s?/, '')) }} />);
            continue;
          }
          paragraph.push(line);
        }
        flushParagraph();
        flushList();
        return <div key={index} class="md-text">{blocks}</div>;
      })}
    </div>
  );
}
