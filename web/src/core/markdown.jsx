function inline(text, key) {
  const nodes = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('`')) nodes.push(<code key={`${key}-${match.index}`}>{token.slice(1, -1)}</code>);
    else if (token.startsWith('**')) nodes.push(<strong key={`${key}-${match.index}`}>{token.slice(2, -2)}</strong>);
    else {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      nodes.push(<a key={`${key}-${match.index}`} href={link?.[2]} target="_blank" rel="noreferrer">{link?.[1]}</a>);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export default function Markdown({ text = '' }) {
  const blocks = String(text).split(/```/);
  return (
    <div class="ex-md">
      {blocks.map((block, index) => {
        if (index % 2 === 1) {
          const lines = block.replace(/^\w+\n/, '').split('\n');
          return <pre key={index}><code>{lines.map((line, i) => <span key={i} class={line.trim().startsWith('#') ? 'is-comment' : ''}>{line}{i < lines.length - 1 ? '\n' : ''}</span>)}</code></pre>;
        }
        return block.split('\n').map((line, i) => {
          if (!line.trim()) return <div key={`${index}-${i}`} class="ex-md-gap" />;
          if (line.startsWith('### ')) return <h4 key={`${index}-${i}`}>{inline(line.slice(4), `${index}-${i}`)}</h4>;
          if (line.startsWith('## ')) return <h3 key={`${index}-${i}`}>{inline(line.slice(3), `${index}-${i}`)}</h3>;
          if (line.startsWith('# ')) return <h2 key={`${index}-${i}`}>{inline(line.slice(2), `${index}-${i}`)}</h2>;
          if (/^[-*] /.test(line)) return <div key={`${index}-${i}`} class="ex-md-item">• {inline(line.slice(2), `${index}-${i}`)}</div>;
          if (/^\d+\. /.test(line)) return <div key={`${index}-${i}`} class="ex-md-item">{line}</div>;
          return <p key={`${index}-${i}`}>{inline(line, `${index}-${i}`)}</p>;
        });
      })}
    </div>
  );
}
