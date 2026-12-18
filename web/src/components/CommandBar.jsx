import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.jsx';

function flattenFiles(tree) {
  const out = [];
  for (const entries of Object.values(tree || {})) {
    for (const entry of entries || []) {
      if (entry.type === 'file') out.push(entry.path);
    }
  }
  return [...new Set(out)].slice(0, 400);
}

export default function CommandBar({
  prompt,
  setPrompt,
  onSubmit,
  onAction,
  actions = [],
  busy,
  onStop,
  inputRef,
  commands = [],
  tree = {},
  attachments = [],
  onRemoveAttachment,
  onAttach,
  compact = false,
  placeholder = 'Ask Exelyn Agent anything, type / for commands, or @ to attach files...',
}) {
  const [active, setActive] = useState(0);
  const [mentionQuery, setMentionQuery] = useState(null);
  const wrap = useRef(null);

  const commandQuery = prompt.startsWith('/') && !prompt.includes(' ') ? prompt.slice(1).toLowerCase() : null;
  const commandMatches = useMemo(() => {
    if (commandQuery == null) return [];
    return commands
      .filter((item) => !commandQuery || item.name.startsWith(commandQuery) || item.aliases.some((alias) => alias.startsWith(commandQuery)) || item.description.toLowerCase().includes(commandQuery))
      .sort((a, b) => {
        const rank = (item) => item.name === commandQuery ? 0 : item.aliases.includes(commandQuery) ? 1 : item.name.startsWith(commandQuery) ? 2 : 3;
        return rank(a) - rank(b);
      })
      .slice(0, 9);
  }, [commands, commandQuery]);

  const fileMatches = useMemo(() => {
    if (mentionQuery == null) return [];
    const query = mentionQuery.toLowerCase();
    return flattenFiles(tree).filter((path) => path.toLowerCase().includes(query)).slice(0, 8);
  }, [mentionQuery, tree]);

  useEffect(() => {
    const at = prompt.lastIndexOf('@');
    if (at >= 0 && !/\s/.test(prompt.slice(at + 1))) setMentionQuery(prompt.slice(at + 1));
    else setMentionQuery(null);
    setActive(0);
  }, [prompt]);

  useEffect(() => {
    const onDoc = (event) => {
      if (wrap.current && !wrap.current.contains(event.target)) setMentionQuery(null);
    };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, []);

  const chooseCommand = (item) => {
    setPrompt(`/${item.name} `);
    requestAnimationFrame(() => inputRef?.current?.focus());
  };

  const chooseFile = (path) => {
    const at = prompt.lastIndexOf('@');
    if (onAttach) {
      onAttach(path);
      setPrompt(prompt.slice(0, at).trimEnd());
    } else {
      setPrompt(`${prompt.slice(0, at)}@${path} `);
    }
    setMentionQuery(null);
    requestAnimationFrame(() => inputRef?.current?.focus());
  };

  const keyDown = (event) => {
    const options = commandMatches.length ? commandMatches : fileMatches;
    const open = Boolean(options.length) && (commandQuery != null || mentionQuery != null);
    if (open && event.key === 'ArrowDown') { event.preventDefault(); setActive((value) => (value + 1) % options.length); return; }
    if (open && event.key === 'ArrowUp') { event.preventDefault(); setActive((value) => (value - 1 + options.length) % options.length); return; }
    if (open && (event.key === 'Enter' || event.key === 'Tab')) {
      event.preventDefault();
      if (commandMatches.length) {
        const target = commandMatches[active] || commandMatches[0];
        const exact = target.name === commandQuery || target.aliases.includes(commandQuery);
        if (event.key === 'Enter' && exact) onSubmit?.();
        else chooseCommand(target);
      } else chooseFile(fileMatches[active] || fileMatches[0]);
      return;
    }
    if (event.key === 'Escape') { setMentionQuery(null); return; }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSubmit?.();
    }
  };

  return (
    <div ref={wrap} class={`command-wrap ${compact ? 'is-compact' : ''}`}>
      {commandMatches.length && commandQuery != null ? (
        <div class="command-menu" role="listbox" aria-label="TUI commands">
          <div class="command-menu-head">Commands · {commandMatches.length}</div>
          {commandMatches.map((item, index) => (
            <button
              key={item.name}
              type="button"
              role="option"
              aria-selected={index === active}
              class={`command-row ${index === active ? 'is-active' : ''}`}
              onMouseEnter={() => setActive(index)}
              onClick={() => chooseCommand(item)}
            >
              <span class="command-row-usage">{item.usage}</span>
              <span class="command-row-desc">{item.description}</span>
              {item.danger ? <span class="command-danger">!</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {fileMatches.length && mentionQuery != null ? (
        <div class="command-menu" role="listbox" aria-label="Workspace files">
          <div class="command-menu-head">Attach workspace file</div>
          {fileMatches.map((path, index) => (
            <button
              key={path}
              type="button"
              role="option"
              aria-selected={index === active}
              class={`command-row ${index === active ? 'is-active' : ''}`}
              onMouseEnter={() => setActive(index)}
              onClick={() => chooseFile(path)}
            >
              <span class="command-row-usage">@</span>
              <span class="command-row-desc command-path">{path}</span>
            </button>
          ))}
        </div>
      ) : null}

      <form class="command-pill" onSubmit={(event) => { event.preventDefault(); onSubmit?.(); }}>
        <span class="command-icon"><Icon name="slash" size={15} /></span>
        {attachments.length ? (
          <div class="attach-pills">
            {attachments.map((path) => (
              <button key={path} type="button" class="attach-pill" onClick={() => onRemoveAttachment?.(path)} title="Remove attachment">
                @{path.split('/').pop()}<Icon name="close" size={9} />
              </button>
            ))}
          </div>
        ) : null}
        <input
          ref={inputRef}
          class="command-input"
          value={prompt}
          onInput={(event) => setPrompt(event.currentTarget.value)}
          onKeyDown={keyDown}
          placeholder={compact ? 'Ask anything · / commands · @ files...' : placeholder}
          autocomplete="off"
          spellcheck={false}
          aria-label="Agent prompt and TUI command"
        />
        {busy ? (
          <button type="button" class="command-stop" onClick={onStop} title="Stop agent (Esc)" aria-label="Stop agent">
            <Icon name="stop" size={12} />
          </button>
        ) : null}
        <button type="submit" class="command-send" disabled={busy || !prompt.trim()} aria-label="Send prompt">
          <Icon name="arrow" size={15} />
        </button>
      </form>
      {actions.length ? (
        <div class="quick-chips">
          {actions.map((action) => (
            <button key={action.key} type="button" class="quick-chip" onClick={() => onAction?.(action)} title={action.title || action.label}>
              <Icon name={action.icon || 'slash'} size={12} />
              <span>{compact ? action.short || action.label : action.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
