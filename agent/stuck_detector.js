'use strict';

const IGNORED_TOOLS = new Set([
  'todo_write', 'todo_read', 'todo_update', 'todo_clear', 'plan', 'judge',
  'protocol', 'steering', 'thinking', 'clarify', 'tool_search', 'time', 'calculator',
]);
const PROGRESS_TOOLS = new Set([
  'write_file', 'write_json', 'edit_file', 'append_file', 'prepend_file',
  'replace_in_files', 'delete_file', 'move_file', 'copy_file', 'git_commit', 'git_push',
]);
const ERROR_RESULT = /^(?:ERROR|REJECTED|Error|Traceback|fatal:|command not found|No such file|permission denied|exit [1-9])/i;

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
  const all = (Array.isArray(observations) ? observations : [])
    .filter((item) => item && item.tool && !IGNORED_TOOLS.has(item.tool));
  let lastProgress = -1;
  const progressByObservation = new Map();
  for (let index = 0; index < all.length; index += 1) {
    const previous = all.slice(0, index).reverse().find((item) => item.tool === all[index].tool);
    const progressed = isProgress(all[index], previous);
    progressByObservation.set(all[index], progressed);
    if (progressed) lastProgress = index;
  }
  const recent = all.slice(lastProgress + 1).slice(-window);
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

module.exports = { detect, normalizedResult, isError, isProgress, IGNORED_TOOLS, PROGRESS_TOOLS };
