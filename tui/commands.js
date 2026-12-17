'use strict';

// Every user-facing capability of the agent is reachable from this table.
// The palette, help screen and slash parser all read from the same source.
const COMMANDS = [
  // Conversation
  { name: 'help', aliases: ['h', '?'], group: 'General', usage: '/help', description: 'Show all commands and shortcuts' },
  { name: 'status', aliases: [], group: 'General', usage: '/status', description: 'provider, memory, daemon, and session status' },
  { name: 'clear', aliases: ['cls'], group: 'General', usage: '/clear', description: 'Clear the conversation view' },
  { name: 'new', aliases: [], group: 'General', usage: '/new', description: 'Start a new conversation session' },
  { name: 'sessions', aliases: ['session'], group: 'General', usage: '/sessions', description: 'List and switch saved sessions' },
  { name: 'recall', aliases: ['session-search'], group: 'Knowledge', usage: '/recall [query|digest <id>|resume <id>]', description: 'Search old sessions or resume with a context digest' },
  { name: 'settings', aliases: ['config'], group: 'General', usage: '/settings', description: 'provider, model, and configuration' },
  { name: 'keys', aliases: ['shortcuts'], group: 'General', usage: '/keys', description: 'List keyboard shortcuts' },
  { name: 'about', aliases: [], group: 'General', usage: '/about', description: 'About Exelyn Babu and its stack' },
  { name: 'doctor', aliases: ['diagnose'], group: 'General', usage: '/doctor', description: 'Check the environment, dependencies, and API keys' },
  { name: 'logs', aliases: ['activity'], group: 'General', usage: '/logs', description: 'View the latest agent activity log' },
  { name: 'banner', aliases: [], group: 'General', usage: '/banner', description: 'Show the EXELYN BABU banner' },
  { name: 'exit', aliases: ['quit', 'q'], group: 'General', usage: '/exit', description: 'Exit the TUI' },

  // Modes and pipelines
  { name: 'mode', aliases: [], group: 'Agent', usage: '/mode [coding|auto|full|manual]', description: 'Set the agent approval mode' },
  { name: 'chat', aliases: [], group: 'Agent', usage: '/chat <message>', description: 'Force the normal conversation path' },
  { name: 'crew', aliases: [], group: 'Agent', usage: '/crew [task]', description: 'Multi-agent team (PM, Architect, Builder, QA, Researcher)' },
  { name: 'research', aliases: ['search', 'cari'], group: 'Agent', usage: '/research <topic>', description: 'Force real-time web research' },
  { name: 'build', aliases: ['buat'], group: 'Agent', usage: '/build <task>', description: 'Force the code-generation pipeline' },
  { name: 'fix', aliases: ['debug'], group: 'Agent', usage: '/fix <error/code>', description: 'Force the error-repair pipeline' },
  { name: 'automate', aliases: ['automation'], group: 'Agent', usage: '/automate <task>', description: 'Force the automation pipeline' },
  { name: 'plan', aliases: ['rencana'], group: 'Agent', usage: '/plan <task>', description: 'Ask the agent to plan before executing' },
  { name: 'todos', aliases: ['todo'], group: 'Agent', usage: '/todos', description: 'View the agent todo list' },
  { name: 'undo', aliases: ['revert'], group: 'Agent', usage: '/undo [turn-id|last]', description: 'Time-travel: restore files from a specific turn checkpoint' },
  { name: 'redo', aliases: [], group: 'Agent', usage: '/redo', description: 'Reapply changes reverted by /undo' },
  { name: 'fork', aliases: ['branch'], group: 'Agent', usage: '/fork [n]', description: 'Fork this session from message n into a new session' },
  { name: 'plan-mode', aliases: ['planmode'], group: 'Agent', usage: '/plan-mode [on|off]', description: 'Plan mode: the agent only reads and asks for approval before building' },
  { name: 'agents', aliases: ['agent-list'], group: 'Agent', usage: '/agents', description: 'List custom agents from .exelyn/agents' },
  { name: 'image', aliases: ['vision'], group: 'Agent', usage: '/image <path> [prompt]', description: 'Analyze images/screenshots with a vision model' },
  { name: 'schedule', aliases: [], group: 'Agent', usage: '/schedule [add <time> | <task> | pause|resume|history <id>]', description: 'Natural-language schedule, for example every Monday 09:00' },
  { name: 'channels', aliases: ['gateway-status'], group: 'Agent', usage: '/channels', description: 'Discord/Slack/Telegram webhook status' },
  { name: 'share', aliases: ['share-trace'], group: 'Agent', usage: '/share', description: 'Print the share URL for the active session trace' },
  { name: 'trace', aliases: ['traces'], group: 'Agent', usage: '/trace [id]', description: 'View session trace events' },
  { name: 'replay', aliases: [], group: 'Agent', usage: '/replay <id> [step N|fork N|digest]', description: 'Replay a trace/job, jump to a step, fork a job, or show an event digest' },
  { name: 'eval', aliases: ['trace-eval'], group: 'Agent', usage: '/eval <id>', description: 'Summarize trace quality and verdict' },
  { name: 'context', aliases: ['ctx'], group: 'Agent', usage: '/context', description: 'View context window usage' },
  { name: 'thinking', aliases: ['think'], group: 'Agent', usage: '/thinking [on|off]', description: 'Hide/show thinking; always on by default' },
  { name: 'compact', aliases: ['compress'], group: 'Agent', usage: '/compact', description: 'Compact session history to save context' },
  { name: 'rollback', aliases: ['checkpoints'], group: 'Agent', usage: '/rollback [id]', description: 'View or restore file checkpoints' },
  { name: 'goal', aliases: ['goals'], group: 'Agent', usage: '/goal [status|pause|resume|clear|gate <cmd>] <objective>', description: 'Cross-turn goal with judge and quality gate' },
  { name: 'loop', aliases: ['loops'], group: 'Agent', usage: '/loop [status|stop|pause|resume] <interval> <prompt>', description: 'Run a prompt repeatedly with a stop condition' },
  { name: 'scratch', aliases: [], group: 'Agent', usage: '/scratch [status|keep [artifact...]|cleanup]', description: 'Manage the scratch/verification workspace for this turn' },
  { name: 'review', aliases: ['bg-review'], group: 'Agent', usage: '/review [pending|approve <id>|reject <id>]', description: 'Review memory/skill items waiting for approval' },
  { name: 'evolution', aliases: ['evolve', 'autonomic'], group: 'Agent', usage: '/evolution [status|queue|changelog|freeze|unfreeze|approve <id>|reject <id>|trust]', description: 'Inspect autonomic self-healing and self-evolution; approve red-zone changes only' },
  { name: 'hyper', aliases: ['hyper-autonomy'], group: 'Agent', usage: '/hyper [status|route <task>|staged [query]|metrics|learning|delivery <command>|memory|docs|ops [action] [json]|discover <need>]', description: 'Inspect the always-on adaptive router, learning, delivery plan, shadow simulations, swarm, and staging cache' },
  { name: 'curator', aliases: ['skill-curator'], group: 'Tools', usage: '/curator [status|run|pin|unpin|lock|unlock|archive|restore|ledger|backups|rollback]', description: 'Maintain the skill lifecycle: stale, archive, pin, lock, ledger' },
  { name: 'approvals', aliases: ['approve'], group: 'Agent', usage: '/approvals', description: 'Approval mode alias' },

  // Repository workflow
  { name: 'changes', aliases: ['diff', 'status-git'], group: 'Repo', usage: '/changes', description: 'Review changed files, staged/unstaged changes, and diff stats' },
  { name: 'commit', aliases: [], group: 'Repo', usage: '/commit [--all] <message>', description: 'Stage and commit changes with an explicit message' },
  { name: 'pr', aliases: ['pull-request'], group: 'Repo', usage: '/pr [--draft] [title] | review [number] [--post] | fix [number]', description: 'Open a PR, review a diff, or fix a PR until it is ready' },
  { name: 'init', aliases: ['agents-md'], group: 'Repo', usage: '/init [--force]', description: 'Create AGENTS.md from the project structure and scripts' },
  { name: 'worktree', aliases: ['wt'], group: 'Repo', usage: '/worktree [new|list|use|remove] [name]', description: 'Manage git worktrees for the main session' },
  { name: 'pr-factory', aliases: ['factory'], group: 'Repo', usage: '/pr-factory [--yes] [title]', description: 'Autonomous PR factory: branch, commit, push, draft PR' },

  // Knowledge
  { name: 'learn', aliases: ['pelajari'], group: 'Knowledge', usage: '/learn <file>', description: 'Read PDF/TXT and save it to the knowledge base (RAG)' },
  { name: 'docs', aliases: ['knowledge'], group: 'Knowledge', usage: '/docs', description: 'List documents in the knowledge base' },
  { name: 'memory', aliases: ['mem'], group: 'Knowledge', usage: '/memory [doctor|provenance|prune|backfill|bundle export <file>|bundle import <file> [--apply]]', description: 'memory, provenance, decay, doctor, and team bundles' },
  { name: 'profile', aliases: [], group: 'Knowledge', usage: '/profile', description: 'View the user profile and preferences' },
  { name: 'read', aliases: ['open', 'baca'], group: 'Knowledge', usage: '/read <file>', description: 'Show file contents' },
  { name: 'ls', aliases: ['list'], group: 'Knowledge', usage: '/ls [dir]', description: 'List directory contents' },

  // Tools
  { name: 'mcp', aliases: ['mcp-list'], group: 'Tools', usage: '/mcp [health|catalog]', description: 'Tools, health, transport, and the MCP server catalog' },
  { name: 'capabilities', aliases: ['caps', 'cap', 'catalog'], group: 'Tools', usage: '/capabilities [search|profile] <query>', description: 'Catalog of 500+ tools and skills, profiles, and capability search' },
  { name: 'toolsearch', aliases: ['ts'], group: 'Tools', usage: '/toolsearch <query>', description: 'Find the right tool in the capability catalog' },
  { name: 'tools', aliases: ['plugins'], group: 'Tools', usage: '/tools', description: 'List built-in tools, toolsets, plugins, and Termux:API' },
  { name: 'tool', aliases: ['run'], group: 'Tools', usage: '/tool <name> <input>', description: 'Run a plugin or Termux:API tool' },
  { name: 'toolsets', aliases: ['toolset-list'], group: 'Tools', usage: '/toolsets', description: 'View dynamic toolsets and their active status' },
  { name: 'ex-graph', aliases: ['exgraph', 'graph'], group: 'Tools', usage: '/ex-graph [hubs|find <q>|node <id>|trace <a> <b>|modules|sync]', description: 'EX-Graph explorer: hubs, dependencies, search, jump to file' },
  { name: 'toolset', aliases: [], group: 'Tools', usage: '/toolset <enable|disable> <name>', description: 'Enable or disable a toolset' },
  { name: 'projects', aliases: ['project-list'], group: 'Tools', usage: '/projects', description: 'List multi-folder projects' },
  { name: 'project', aliases: ['workspace'], group: 'Tools', usage: '/project [new|use|add|remove|delete|info]', description: 'Manage multi-folder projects' },
  { name: 'skills', aliases: ['skill-list'], group: 'Tools', usage: '/skills', description: 'List procedural skills and bundles' },
  { name: 'skill', aliases: [], group: 'Tools', usage: '/skill <name|install|delete>', description: 'View, install, or delete a skill' },
  { name: 'hub', aliases: ['skills-hub'], group: 'Tools', usage: '/hub [search|install|update|rollback|doctor] [query]', description: 'Skills marketplace: search, install, update, rollback, and audit' },
  { name: 'cache', aliases: ['prompt-cache'], group: 'Tools', usage: '/cache [stats|clear]', description: 'tool and provider prompt cache statistics' },
  { name: 'guardrails', aliases: ['guards'], group: 'Tools', usage: '/guardrails', description: 'guardrail status and last-turn statistics' },

  // Operations
  { name: 'stats', aliases: [], group: 'Operations', usage: '/stats', description: 'request, build, research, and uptime statistics' },
  { name: 'quota', aliases: ['limits'], group: 'Operations', usage: '/quota', description: 'Daily provider quota and remaining requests' },
  { name: 'tasks', aliases: ['task'], group: 'Operations', usage: '/tasks', description: 'View the task queue' },
  { name: 'task-add', aliases: [], group: 'Operations', usage: '/task-add <description>', description: 'Add a task to the daemon queue' },
  { name: 'task-clear', aliases: [], group: 'Operations', usage: '/task-clear', description: 'Remove completed tasks' },
  { name: 'daemon', aliases: [], group: 'Operations', usage: '/daemon [start|stop|status]', description: 'Control the task-queue daemon' },
  { name: 'serve', aliases: ['remote'], group: 'Operations', usage: '/serve [start|stop|status] [--port N]', description: 'remote HTTP server and session daemon for mobile/desktop attach' },
  { name: 'crew-daemon', aliases: ['crew-daemon'], group: 'Operations', usage: '/crew-daemon [start|stop|status|log|add]', description: 'Control the background crew daemon' },
  { name: 'update', aliases: [], group: 'Operations', usage: '/update', description: 'Check for and apply updates from git' },
  { name: 'check-update', aliases: [], group: 'Operations', usage: '/check-update', description: 'Check for updates without installing' },
  { name: 'changelog', aliases: [], group: 'Operations', usage: '/changelog', description: 'View the latest commit' },
  { name: 'build-binary', aliases: ['pkg'], group: 'Operations', usage: '/build-binary', description: 'Compile a single binary through build.sh' },
  { name: 'clean', aliases: [], group: 'Operations', usage: '/clean [confirm]', description: 'Delete memory, logs, and .env (Telegram token is preserved; confirmation required)' },
  { name: 'provider', aliases: ['providers'], group: 'Operations', usage: '/provider [list|add|remove|test|status] [id]', description: 'provider Hub: one-click OAuth, keys, models, disconnect' },
  { name: 'models', aliases: ['catalog-models'], group: 'Operations', usage: '/models [provider|all]', description: 'Choose a model; free models first, paid models after, /models all for the combined list' },
  { name: 'auth', aliases: ['oauth'], group: 'Operations', usage: '/auth [provider]', description: 'One-click connect to OpenRouter/Hugging Face or a GitHub CLI token' },
  { name: 'model', aliases: [], group: 'Operations', usage: '/model [role] [model]', description: 'Choose a model interactively or change it per role' },
  { name: 'compare', aliases: ['ab'], group: 'Operations', usage: '/compare <prompt>', description: 'Compare free models: latency, output, and tool support' },
  { name: 'prompt', aliases: ['prompts'], group: 'Knowledge', usage: '/prompt [list|save <name> <fill>|use <name>|delete <name>]', description: 'local prompt library with variables' },
  { name: 'lsp', aliases: ['diagnostics'], group: 'Tools', usage: '/lsp [status|diagnose <file>]', description: 'LSP diagnostics, symbols, and automatic language-server install' },
  { name: 'browser', aliases: ['playwright'], group: 'Tools', usage: '/browser <URL|screenshot|console|network>', description: 'browser agent: snapshot, screenshot, console, and network' },
  { name: 'index', aliases: ['repo-index'], group: 'Tools', usage: '/index [refresh|search <symbol>|semantic <query>|build|impact <file>]', description: 'repo index: symbol graph, semantic search, references, and impact' },
  { name: 'ci', aliases: ['workflow'], group: 'Operations', usage: '/ci [init|status|watch] [--branch <name>] [--max N]', description: 'CI: create a workflow, check status, or autofix until green' },
  { name: 'security', aliases: ['audit'], group: 'Tools', usage: '/security [pack|sbom]', description: 'security pack: secrets, dependencies, licenses, and SBOM' },
  { name: 'autonomy', aliases: ['autopilot'], group: 'Operations', usage: '/autonomy [status|start|stop|run <feature>|jobs|report|Telegram|model|termux|incidents|routine|config]', description: 'Autonomous agent: watchdog, supervisor, routine, janitor, incidents, local models' },
  { name: 'engine', aliases: ['autonomy-engine'], group: 'Operations', usage: '/engine [status|start|stop|recover]', description: 'Autonomy engine: jobs, delegation, Kanban, scheduler, recovery' },
  { name: 'kanban', aliases: ['board'], group: 'Operations', usage: '/kanban [list|add <title> | <prompt>|run <id>|review <id> approve|changes|merge <id>|show <id>|worker start|stop]', description: 'local multi-agent Kanban with dependencies and review' },
  { name: 'batch', aliases: ['batch-run'], group: 'Operations', usage: '/batch [run <file>|text <prompt>|eval <run> [contains=..] [min=..]]', description: 'local batch runner with concurrency and trajectories' },
  { name: 'delegate', aliases: ['subagent'], group: 'Operations', usage: '/delegate [add <prompt>|run <id>|steer <id> <message>|cancel <id>|transcript <id>]', description: 'Subagent delegation: steering, cancel, resume, live transcript' },
  { name: 'cron', aliases: ['cronjob'], group: 'Operations', usage: '/cron [list|add <expr> | <task> [--tz <zone>]|remove <id>|pause|resume|history <id>]', description: 'Cron scheduling with timezones and history' },
  { name: 'trajectory', aliases: ['traj'], group: 'Operations', usage: '/trajectory [list|show <id>|export <id>|compress <id>]', description: 'Redacted local trajectories' },
  { name: 'jobs', aliases: ['autonomy-jobs'], group: 'Operations', usage: '/jobs', description: 'View autonomy jobs and their latest status' },
  { name: 'watchdog', aliases: [], group: 'Operations', usage: '/watchdog', description: 'Run the repository watchdog now' },
  { name: 'supervisor', aliases: [], group: 'Operations', usage: '/supervisor', description: 'Check and recover supervised services' },
  { name: 'janitor', aliases: [], group: 'Operations', usage: '/janitor', description: 'Scan the workspace, secrets, stale branches, and CVEs' },
  { name: 'incidents', aliases: [], group: 'Operations', usage: '/incidents [mine]', description: 'View incidents or mine skills from repeated failures' },
  { name: 'routine', aliases: [], group: 'Operations', usage: '/routine [list|run <name>]', description: 'View or run the routine queue' },
  { name: 'localmodel', aliases: [], group: 'Operations', usage: '/localmodel [status|path|url|enable|disable]', description: 'local GGUF model status and configuration' },
  { name: 'termux', aliases: [], group: 'Operations', usage: '/termux', description: 'Battery, network, and Termux policy status' },
  { name: 'offline', aliases: [], group: 'Operations', usage: '/offline [on|off|status]', description: 'offline mode: local Ollama models and network-tool blocking' },
  { name: 'policy', aliases: ['access-policy'], group: 'Operations', usage: '/policy [status|check <tool> <path>|init|audit]', description: 'policy engine: tools, commands, paths, risk, and audit' },
  { name: 'evals', aliases: ['eval-suite'], group: 'Operations', usage: '/evals [from <trace>|run <id>|list]', description: 'trace-to-eval: turn a trace into a regression case and run it' },
  { name: 'budget', aliases: ['limits-budget'], group: 'Operations', usage: '/budget [status|set tokens=N cost=N ms=N commands=N|reset]', description: 'budget governor: tokens, cost, time, commands, and tool calls' },
  { name: 'tests', aliases: ['impact-tests'], group: 'Repo', usage: '/tests [plan|run|last]', description: 'Impact-aware test runner: only affected tests' },
  { name: 'blackboard', aliases: ['bb'], group: 'Operations', usage: '/blackboard [list|add <title> | <prompt>|show <id>|run <id>|review <id> approve|changes|summary]', description: 'local blackboard with contracts, evidence, and reviewers' },
  { name: 'benchmark', aliases: ['bench'], group: 'Operations', usage: '/benchmark [run|list|show <id>|compare <a> <b>|gate|baseline [id]]', description: 'Self-benchmark: latency, tokens, pass rate, and release gate' },
  { name: 'attach', aliases: ['daemon-attach'], group: 'Operations', usage: '/attach <session-id> [URL]', description: 'Attach to a daemon session and stream new events' },
  { name: 'remote-run', aliases: ['rr', 'remote-client'], group: 'Operations', usage: '/remote-run [submit <task>|status <id>|wait <id>|cancel <id>|steer <id> <message>]', description: 'Send a task to the remote server and monitor it to completion' },
  { name: 'detach', aliases: ['daemon-detach'], group: 'Operations', usage: '/detach', description: 'Detach from the currently attached daemon session stream' },
  { name: 'queue', aliases: [], group: 'Operations', usage: '/queue [clear]', description: 'View or clear the message queue while the agent is busy' },
  { name: 'gateway', aliases: [], group: 'Operations', usage: '/gateway [Telegram|WhatsApp] [start|stop|status]', description: 'Control the Telegram/WhatsApp gateway' },
  { name: 'setup', aliases: ['wizard'], group: 'Operations', usage: '/setup', description: 'Open the setup wizard in the TUI' },
  { name: 'version', aliases: [], group: 'Operations', usage: '/version', description: 'Exelyn Babu version' },
];

const COMMAND_MAP = new Map();
for (const command of COMMANDS) {
  COMMAND_MAP.set(command.name, command);
  for (const alias of command.aliases) {
    if (!COMMAND_MAP.has(alias)) COMMAND_MAP.set(alias, command);
  }
}

function resolve(name) {
  return COMMAND_MAP.get(String(name || '').toLowerCase().replace(/^\//, '')) || null;
}

function parse(input) {
  const text = String(input || '').trim();
  if (!text.startsWith('/')) return null;
  const withoutSlash = text.slice(1);
  const space = withoutSlash.indexOf(' ');
  const name = (space === -1 ? withoutSlash : withoutSlash.slice(0, space)).toLowerCase();
  const rest = space === -1 ? '' : withoutSlash.slice(space + 1).trim();
  const command = resolve(name);
  return { name, command, args: rest, raw: text };
}

function list() {
  return COMMANDS.slice();
}

function groups() {
  const result = new Map();
  for (const command of COMMANDS) {
    if (!result.has(command.group)) result.set(command.group, []);
    result.get(command.group).push(command);
  }
  return result;
}

function helpLines() {
  const lines = [];
  for (const [group, commands] of groups()) {
    lines.push(group.toUpperCase());
    for (const command of commands) {
      lines.push(`  ${command.usage.padEnd(30)} ${command.description}`);
    }
    lines.push('');
  }
  return lines;
}

module.exports = { COMMANDS, COMMAND_MAP, resolve, parse, list, groups, helpLines };
