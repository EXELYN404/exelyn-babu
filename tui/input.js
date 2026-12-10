'use strict';

// Line editor for raw-mode terminals. It supports multi-line input, history,
// word movement, bracketed paste and slash-command completion.
class Editor {
  constructor(options = {}) {
    this.text = '';
    this.cursor = 0;
    this.history = options.history || [];
    this.historyIndex = this.history.length;
    this.draft = '';
    this.pasteBuffer = null;
  }

  chars() {
    return Array.from(this.text);
  }

  setText(text, cursor) {
    this.text = String(text || '');
    const length = this.chars().length;
    this.cursor = cursor == null ? length : Math.max(0, Math.min(length, cursor));
  }

  insert(value) {
    const chars = this.chars();
    const insertChars = Array.from(String(value || ''));
    chars.splice(this.cursor, 0, ...insertChars);
    this.text = chars.join('');
    this.cursor += insertChars.length;
  }

  newline() {
    this.insert('\n');
  }

  backspace() {
    if (this.cursor === 0) return;
    const chars = this.chars();
    chars.splice(this.cursor - 1, 1);
    this.text = chars.join('');
    this.cursor -= 1;
  }

  delete() {
    const chars = this.chars();
    if (this.cursor >= chars.length) return;
    chars.splice(this.cursor, 1);
    this.text = chars.join('');
  }

  left() {
    if (this.cursor > 0) this.cursor -= 1;
  }

  right() {
    if (this.cursor < this.chars().length) this.cursor += 1;
  }

  home() {
    const chars = this.chars();
    let index = this.cursor;
    while (index > 0 && chars[index - 1] !== '\n') index -= 1;
    this.cursor = index;
  }

  end() {
    const chars = this.chars();
    let index = this.cursor;
    while (index < chars.length && chars[index] !== '\n') index += 1;
    this.cursor = index;
  }

  wordLeft() {
    const chars = this.chars();
    let index = this.cursor;
    while (index > 0 && /\s/.test(chars[index - 1])) index -= 1;
    while (index > 0 && !/\s/.test(chars[index - 1])) index -= 1;
    this.cursor = index;
  }

  wordRight() {
    const chars = this.chars();
    let index = this.cursor;
    while (index < chars.length && /\s/.test(chars[index])) index += 1;
    while (index < chars.length && !/\s/.test(chars[index])) index += 1;
    this.cursor = index;
  }

  clearBefore() {
    const chars = this.chars();
    chars.splice(0, this.cursor);
    this.text = chars.join('');
    this.cursor = 0;
  }

  clear() {
    this.text = '';
    this.cursor = 0;
  }

  deleteWordBefore() {
    const chars = this.chars();
    let index = this.cursor;
    while (index > 0 && /\s/.test(chars[index - 1])) index -= 1;
    while (index > 0 && !/\s/.test(chars[index - 1])) index -= 1;
    chars.splice(index, this.cursor - index);
    this.text = chars.join('');
    this.cursor = index;
  }

  previousHistory() {
    if (this.history.length === 0) return false;
    if (this.historyIndex === this.history.length) this.draft = this.text;
    this.historyIndex = Math.max(0, this.historyIndex - 1);
    this.setText(this.history[this.historyIndex]);
    return true;
  }

  nextHistory() {
    if (this.history.length === 0 || this.historyIndex >= this.history.length) return false;
    this.historyIndex += 1;
    if (this.historyIndex === this.history.length) this.setText(this.draft);
    else this.setText(this.history[this.historyIndex]);
    return true;
  }

  pushHistory(value) {
    const text = String(value || '').trim();
    if (!text) return;
    if (this.history[this.history.length - 1] !== text) this.history.push(text);
    if (this.history.length > 200) this.history.shift();
    this.historyIndex = this.history.length;
    this.draft = '';
  }

  complete(commands) {
    if (!this.text.startsWith('/') || this.text.includes(' ')) return false;
    const query = this.text.slice(1).toLowerCase();
    const names = (commands || []).map((command) => command.name);
    const matches = names.filter((name) => name.startsWith(query));
    if (matches.length === 0) return false;
    if (matches.length === 1) {
      this.setText(`/${matches[0]} `);
      return true;
    }
    let prefix = matches[0];
    for (const name of matches.slice(1)) {
      while (prefix && !name.startsWith(prefix)) prefix = prefix.slice(0, -1);
    }
    if (prefix.length > query.length) {
      this.setText(`/${prefix}`);
      return true;
    }
    // Cycle through matches on repeated Tab presses.
    const current = this.text.slice(1);
    const index = matches.indexOf(current);
    const next = matches[(index + 1) % matches.length];
    this.setText(`/${next}`);
    return true;
  }

  tokenize(input) {
    const sequences = [
      '\u001b[200~', '\u001b[201~', '\u001b[13;5u', '\u001b[13;2u', '\u001b\r',
      '\u001b[1;5D', '\u001b[1;5C', '\u001b[1;3D', '\u001b[1;3C',
      '\u001b[1;3A', '\u001b[1;3B', '\u001b[5;2~', '\u001b[6;2~',
      '\u001b[5;5~', '\u001b[6;5~',
      '\u001b[3~', '\u001b[5~', '\u001b[6~', '\u001b[1~', '\u001b[4~',
      '\u001b[7~', '\u001b[8~', '\u001b[H', '\u001b[F', '\u001b[A',
      '\u001b[B', '\u001b[D', '\u001b[C', '\u001b[Z', '\u001b',
    ];
    const tokens = [];
    let text = '';
    let i = 0;
    while (i < input.length) {
      if (input[i] === '\u001b') {
        if (text) {
          tokens.push(text);
          text = '';
        }
        const match = sequences.find((sequence) => input.startsWith(sequence, i));
        if (match) {
          tokens.push(match);
          i += match.length;
        } else {
          tokens.push('\u001b');
          i += 1;
        }
        continue;
      }
      const code = input.charCodeAt(i);
      if (code < 32 || code === 127) {
        if (text) {
          tokens.push(text);
          text = '';
        }
        tokens.push(input[i]);
        i += 1;
        continue;
      }
      text += input[i];
      i += 1;
    }
    if (text) tokens.push(text);
    return tokens;
  }

  handle(data, options = {}) {
    if (data == null || data === '') return { type: 'none', handled: false };
    const input = String(data);

    if (this.pasteBuffer !== null) {
      this.pasteBuffer += input;
      const end = this.pasteBuffer.indexOf('\u001b[201~');
      if (end === -1) return { type: 'paste', handled: true };
      const content = this.pasteBuffer.slice(0, end).replace(/\r\n?/g, '\n');
      this.pasteBuffer = null;
      this.insert(content);
      return { type: 'insert', handled: true };
    }

    const pasteStart = input.indexOf('\u001b[200~');
    if (pasteStart !== -1) {
      const before = input.slice(0, pasteStart);
      const rest = input.slice(pasteStart + 6);
      const end = rest.indexOf('\u001b[201~');
      if (end === -1) {
        if (before) this.insert(before);
        this.pasteBuffer = rest;
        return { type: 'paste', handled: true };
      }
      if (before) this.insert(before);
      this.insert(rest.slice(0, end).replace(/\r\n?/g, '\n'));
      const after = rest.slice(end + 6);
      if (after) return this.handle(after, options);
      return { type: 'insert', handled: true };
    }

    let inserted = false;
    let lastAction = { type: 'none', handled: false };
    for (const token of this.tokenize(input)) {
      if (!token.startsWith('\u001b')) {
        const code = token.charCodeAt(0);
        if (token.length > 1 || (code >= 32 && code !== 127)) {
          this.insert(token.replace(/\r/g, '\n'));
          inserted = true;
          lastAction = { type: 'insert', handled: true };
          continue;
        }
      }
      const action = this.applyAction(this.actionForToken(token), options);
      if (action.type === 'edit') {
        lastAction = action;
        continue;
      }
      if (action.type === 'insert') {
        this.insert(token);
        inserted = true;
        lastAction = action;
        continue;
      }
      if (action.type !== 'none') return action;
    }
    if (inserted) return { type: 'insert', handled: true };
    return lastAction;
  }

  actionForToken(token) {
    const map = {
      '\r': 'submit',
      '\n': 'submit',
      '\u007f': 'backspace',
      '\b': 'backspace',
      '\t': 'tab',
      '\u0001': 'home',
      '\u0002': 'left',
      '\u0003': 'ctrl-c',
      '\u0004': 'ctrl-d',
      '\u0005': 'end',
      '\u0006': 'right',
      '\u000f': 'ctrl-o',
      '\u000b': 'ctrl-k',
      '\u000c': 'ctrl-l',
      '\u000e': 'history-next',
      '\u0010': 'history-prev',
      '\u0014': 'ctrl-t',
      '\u0015': 'clear-before',
      '\u0017': 'delete-word',
      '\u001b': 'escape',
      '\u001b\r': 'newline',
      '\u001b[13;5u': 'ctrl-submit',
      '\u001b[13;2u': 'newline',
      '\u001b[1;5D': 'word-left',
      '\u001b[1;5C': 'word-right',
      '\u001b[1;3D': 'word-left',
      '\u001b[1;3C': 'word-right',
      '\u001b[3~': 'delete',
      '\u001b[5~': 'page-up',
      '\u001b[6~': 'page-down',
      '\u001b[5;2~': 'page-up',
      '\u001b[6;2~': 'page-down',
      '\u001b[5;5~': 'page-up',
      '\u001b[6;5~': 'page-down',
      '\u001b[1;3A': 'scroll-up',
      '\u001b[1;3B': 'scroll-down',
      '\u001b[1~': 'home',
      '\u001b[4~': 'end',
      '\u001b[7~': 'home',
      '\u001b[8~': 'end',
      '\u001b[H': 'home',
      '\u001b[F': 'end',
      '\u001b[A': 'history-prev',
      '\u001b[B': 'history-next',
      '\u001b[D': 'left',
      '\u001b[C': 'right',
      '\u001bOA': 'history-prev',
      '\u001bOB': 'history-next',
      '\u001bOC': 'right',
      '\u001bOD': 'left',
      '\u001bOH': 'home',
      '\u001bOF': 'end',
      '\u001b[Z': 'shift-tab',
      '\u001b[200~': 'paste-start',
      '\u001b[201~': 'paste-end',
    };
    return map[token] || 'none';
  }

  applyAction(name, options) {
    switch (name) {
      case 'submit':
        return { type: 'submit', handled: true, value: this.text };
      case 'ctrl-submit':
        return { type: 'ctrl-submit', handled: true, value: this.text };
      case 'newline':
        this.newline();
        return { type: 'edit', handled: true };
      case 'backspace':
        this.backspace();
        return { type: 'edit', handled: true };
      case 'delete':
        this.delete();
        return { type: 'edit', handled: true };
      case 'left':
        this.left();
        return { type: 'edit', handled: true };
      case 'right':
        this.right();
        return { type: 'edit', handled: true };
      case 'word-left':
        this.wordLeft();
        return { type: 'edit', handled: true };
      case 'word-right':
        this.wordRight();
        return { type: 'edit', handled: true };
      case 'home':
        this.home();
        return { type: 'edit', handled: true };
      case 'end':
        this.end();
        return { type: 'edit', handled: true };
      case 'history-prev':
        this.previousHistory();
        return { type: 'edit', handled: true };
      case 'history-next':
        this.nextHistory();
        return { type: 'edit', handled: true };
      case 'clear-before':
        this.clearBefore();
        return { type: 'edit', handled: true };
      case 'delete-word':
        this.deleteWordBefore();
        return { type: 'edit', handled: true };
      case 'tab':
        if (this.complete(options.commands || [])) return { type: 'edit', handled: true };
        return { type: 'tab', handled: true };
      case 'page-up':
        return { type: 'page-up', handled: true };
      case 'page-down':
        return { type: 'page-down', handled: true };
      case 'scroll-up':
        return { type: 'scroll-up', handled: true };
      case 'scroll-down':
        return { type: 'scroll-down', handled: true };
      case 'escape':
        return { type: 'escape', handled: true };
      case 'ctrl-c':
        return { type: 'ctrl-c', handled: true };
      case 'ctrl-d':
        return { type: 'ctrl-d', handled: true };
      case 'ctrl-k':
        return { type: 'ctrl-k', handled: true };
      case 'ctrl-l':
        return { type: 'ctrl-l', handled: true };
      case 'ctrl-t':
        return { type: 'ctrl-t', handled: true };
      case 'ctrl-o':
        return { type: 'ctrl-o', handled: true };
      case 'shift-tab':
        return { type: 'shift-tab', handled: true };
      case 'paste-start':
        this.pasteBuffer = '';
        return { type: 'paste', handled: true };
      case 'paste-end':
        return { type: 'paste', handled: true };
      default:
        return { type: 'none', handled: false };
    }
  }
}

module.exports = { Editor };
