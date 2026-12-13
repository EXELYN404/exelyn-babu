'use strict';

const IGNORED_TOOLS = new Set([
  'todo_write', 'todo_read', 'todo_update', 'todo_clear', 'plan', 'judge',
  'protocol', 'steering', 'thinking', 'clarify', 'tool_search', 'time', 'calculator',
]);
const MONOLOGUE_TOOLS = new Set([
  'plan', 'protocol', 'reflection', 'judge', 'critic', 'todo_gate', 'action_gate',
  'evidence_gate', 'web_gate', 'coding_gate', 'failure_gate', 'lsp_gate', 'stop_gate', 'verify',
]);
const PROGRESS_TOOLS = new Set([
  'write_file', 'write_json', 'edit_file', 'append_file', 'prepend_file',
  'replace_in_files', 'delete_file', 'undo_edit', 'apply_patch', 'insert_file', 'multi_edit', 'move_file', 'copy_file', 'shell_session', 'git_commit', 'git_push',
]);
const ERROR_RESULT = /^(?:ERROR|REJECTED|DITOLAK|Error|Traceback|fatal:|error:|rejected:|failed:|command not found|No such file|File does not exist|Old text was not found|Empty file|Path is a directory|permission denied|exit [1-9])/i;
const CONTEXT_ERROR = /(?:context (?:window|length)|maximum context|prompt is too long|reduce the length of|too many tokens|token limit|input length.*exceed)/i;

function normalizedResult(value) {
  return String(value == null ? '' : value)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?\b/g, '<timestamp>')
    .replace(/\b\d+(?:\.\d+)?\s?ms\b/g, '<duration>')
    .replace(/\/tmp\/[A-Za-z0-9._/-]+/g, '<tmp>')
    .slice(0, 1200);
}

function isError(result) {
  return ERROR_RESULT.test(String(result || '').trim());
}

function isProgress(observation, previous = null) {
  if (!observation || observation.ok === false) return false;
  if (PROGRESS_TOOLS.has(observation.tool)) return !isError(observation.result);
  if (observation.tool === 'run_command' || observation.tool === 'run_script') {
    const result = String(observation.result || '').trim();
    if (!result || isError(result)) return false;
    if (previous && previous.tool === observation.tool) {
      return normalizedResult(previous.result) !== normalizedResult(observation.result);
    }
    return true;
  }
  return false;
}

function detect(observations, options = {}) {
  const window = Math.max(4, Math.min(20, Number(options.window) || 8));
  const raw = (Array.isArray(observations) ? observations : [])
    .filter((item) => item && item.tool);
  const monologue = raw.slice(-3);
  const nonAction = (item) => MONOLOGUE_TOOLS.has(item.tool) || /_gate$/.test(String(item.tool || ''));
  if (monologue.length >= 3 && monologue.every(nonAction)) {
    const lastResult = normalizedResult(monologue.at(-1).result);
    return {
      stuck: true,
      kind: 'monologue',
      tool: monologue.at(-1).tool,
      args: monologue.at(-1).args,
      count: monologue.length,
      result: lastResult,
      reason: /(?:failed|error|invalid|tidak valid|tidak ada|diblokir)/i.test(lastResult)
        ? lastResult
        : `agent produced ${monologue.length} consecutive non-action observations without progress.`,
      hint: 'Stop planning or explaining. Run one concrete tool that changes the state, then use its result to decide the next step.',
    };
  }
  const all = raw.filter((item) => !IGNORED_TOOLS.has(item.tool));
  let lastProgress = -1;
  const progressByObservation = new Map();
  for (let index = 0; index < all.length; index += 1) {
    const previous = all.slice(0, index).reverse().find((item) => item.tool === all[index].tool);
    const progressed = isProgress(all[index], previous);
    progressByObservation.set(all[index], progressed);
    if (progressed) lastProgress = index;
  }
  const recent = all.slice(lastProgress + 1).slice(-window);

  const contextErrors = all.slice(-10).filter((item) => CONTEXT_ERROR.test(String(item.result || '')));
  if (contextErrors.length >= 3) {
    return {
      stuck: true,
      kind: 'context',
      tool: contextErrors.at(-1).tool,
      args: contextErrors.at(-1).args,
      count: contextErrors.length,
      result: normalizedResult(contextErrors.at(-1).result),
      reason: 'The model hit the context limit repeatedly without reducing the conversation.',
      hint: 'Condense or prune old tool output, keep the goal and latest evidence, then retry with a smaller context.',
    };
  }

  const lastThree = all.slice(-3);
  const failedTools = new Set(lastThree.map((item) => item.tool));
  if (lastThree.length === 3 && failedTools.size >= 2 && lastThree.every((item) => isError(item.result))) {
    return {
      stuck: true,
      kind: 'action-error',
      tool: lastThree.at(-1).tool,
      args: lastThree.at(-1).args,
      count: lastThree.length,
      result: normalizedResult(lastThree.at(-1).result),
      reason: 'Three consecutive actions failed with no successful observation.',
      hint: 'Read the earliest error instead of trying another variation. Fix the root cause, then verify with a different tool.',
    };
  }

  const tail = all.slice(-12);
  if (tail.length === 12) {
    const pairKey = (item) => `${item.tool}\u0000${normalizedResult(item.result)}`;
    const first = pairKey(tail[0]);
    const second = pairKey(tail[1]);
    const alternating = first !== second
      && tail.every((item, index) => pairKey(item) === (index % 2 === 0 ? first : second));
    if (alternating) {
      return {
        stuck: true,
        kind: 'alternating',
        tool: tail.at(-1).tool,
        args: tail.at(-1).args,
        count: tail.length,
        result: normalizedResult(tail.at(-1).result),
        reason: 'Two actions are alternating with the same observations and no progress.',
        hint: 'Break the ping-pong: read the root cause, change the file or arguments, and verify with a different check.',
      };
    }
  }

  if (recent.length < 3) return null;

  const groups = new Map();
  for (const item of recent) {
    const result = normalizedResult(item.result);
    if (!result) continue;
    const key = `${item.tool}\u0000${result}`;
    const group = groups.get(key) || { tool: item.tool, args: item.args, result, count: 0, errors: 0, progress: 0, observations: [] };
    group.count += 1;
    group.errors += isError(item.result) ? 1 : 0;
    group.progress += progressByObservation.get(item) ? 1 : 0;
    group.args = item.args;
    group.observations.push(item);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    const threshold = group.errors ? 3 : 4;
    if (group.count >= threshold && group.progress === 0) {
      return {
        stuck: true,
        kind: group.errors ? 'repeated-failure' : 'repeated-result',
        tool: group.tool,
        args: group.args,
        count: group.count,
        result: group.result,
        reason: `${group.tool} produced the same result ${group.count}x with no progress.`,
        hint: 'Repeated identical results mean this strategy is not changing the state. Read the cause, then change the file, arguments, or command or choose another tool; do not repeat the same variation.',
      };
    }
  }

  const failures = recent.filter((item) => isError(item.result));
  if (failures.length >= 4) {
    const last = failures.at(-1);
    const toolCounts = new Map();
    for (const item of failures) toolCounts.set(item.tool, (toolCounts.get(item.tool) || 0) + 1);
    const [tool, count] = [...toolCounts.entries()].sort((a, b) => b[1] - a[1])[0] || [];
    if (count >= 3) {
      return {
        stuck: true,
        kind: 'failure-streak',
        tool,
        args: last.args,
        count: failures.length,
        result: normalizedResult(last.result),
        reason: `${failures.length} consecutive failures; ${tool} failed ${count}x.`,
        hint: 'Do not try another variation of the same command. Split the problem, read the earliest error, fix the root cause, then verify with a different tool.',
      };
    }
  }

  return null;
}

module.exports = { detect, normalizedResult, isError, isProgress, IGNORED_TOOLS, MONOLOGUE_TOOLS, PROGRESS_TOOLS };
