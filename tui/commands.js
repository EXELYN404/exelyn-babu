'use strict';

// Every user-facing capability of the agent is reachable from this table.
// The palette, help screen and slash parser all read from the same source.
const COMMANDS = [
  // Conversation
  { name: 'help', aliases: ['h', '?'], group: 'Umum', usage: '/help', description: 'Tampilkan semua perintah dan shortcut' },
  { name: 'status', aliases: [], group: 'Umum', usage: '/status', description: 'Status provider, memory, daemon, dan sesi' },
  { name: 'clear', aliases: ['cls'], group: 'Umum', usage: '/clear', description: 'Bersihkan tampilan percakapan' },
  { name: 'new', aliases: [], group: 'Umum', usage: '/new', description: 'Mulai sesi percakapan baru' },
  { name: 'sessions', aliases: ['session'], group: 'Umum', usage: '/sessions', description: 'Daftar dan pindah sesi tersimpan' },
  { name: 'recall', aliases: ['session-search'], group: 'Pengetahuan', usage: '/recall [query|digest <id>|resume <id>]', description: 'Cari sesi lama atau lanjutkan dengan digest konteks' },
  { name: 'settings', aliases: ['config'], group: 'Umum', usage: '/settings', description: 'Provider, model, dan konfigurasi' },
  { name: 'keys', aliases: ['shortcuts'], group: 'Umum', usage: '/keys', description: 'Daftar keyboard shortcut' },
  { name: 'about', aliases: [], group: 'Umum', usage: '/about', description: 'Tentang Exelyn Babu dan stack-nya' },
  { name: 'doctor', aliases: ['diagnose'], group: 'Umum', usage: '/doctor', description: 'Cek environment, dependency, dan API key' },
  { name: 'logs', aliases: ['activity'], group: 'Umum', usage: '/logs', description: 'Lihat log aktivitas agent terakhir' },
  { name: 'banner', aliases: [], group: 'Umum', usage: '/banner', description: 'Tampilkan banner EXELYN BABU' },
  { name: 'exit', aliases: ['quit', 'q'], group: 'Umum', usage: '/exit', description: 'Keluar dari TUI' },

  // Modes and pipelines
  { name: 'mode', aliases: [], group: 'Agent', usage: '/mode [coding|trading|auto|full|manual]', description: 'Pindah antara Agentic Coding dan Trading Agent, atau atur persetujuan' },
  { name: 'trading', aliases: ['mt5'], group: 'Agent', usage: '/trading [status|on|off|setup [ai|local]|mode analysis|mode live confirm]', description: 'Trading Agent MT5: setup AI/local, aktifkan, dan guardrail' },
  { name: 'chat', aliases: [], group: 'Agent', usage: '/chat <pesan>', description: 'Paksa jalur percakapan biasa' },
  { name: 'crew', aliases: [], group: 'Agent', usage: '/crew [task]', description: 'Tim multi-agent (PM, Architect, Builder, QA, Researcher)' },
  { name: 'research', aliases: ['search', 'cari'], group: 'Agent', usage: '/research <topik>', description: 'Paksa riset web real-time' },
  { name: 'build', aliases: ['buat'], group: 'Agent', usage: '/build <task>', description: 'Paksa pipeline pembuatan kode' },
  { name: 'fix', aliases: ['debug'], group: 'Agent', usage: '/fix <error/kode>', description: 'Paksa pipeline perbaikan error' },
  { name: 'automate', aliases: ['automation'], group: 'Agent', usage: '/automate <task>', description: 'Paksa pipeline automation' },
  { name: 'plan', aliases: ['rencana'], group: 'Agent', usage: '/plan <task>', description: 'Minta agent menyusun rencana sebelum eksekusi' },
  { name: 'todos', aliases: ['todo'], group: 'Agent', usage: '/todos', description: 'Lihat todo list agent' },
  { name: 'undo', aliases: ['revert'], group: 'Agent', usage: '/undo [turn-id|last]', description: 'Time-travel: pulihkan file dari checkpoint turn tertentu' },
  { name: 'redo', aliases: [], group: 'Agent', usage: '/redo', description: 'Terapkan ulang perubahan yang dibatalkan /undo' },
  { name: 'fork', aliases: ['branch'], group: 'Agent', usage: '/fork [n]', description: 'Fork sesi ini dari pesan ke-n menjadi sesi baru' },
  { name: 'plan-mode', aliases: ['planmode'], group: 'Agent', usage: '/plan-mode [on|off]', description: 'Mode rencana: agent hanya membaca lalu minta persetujuan sebelum build' },
  { name: 'agents', aliases: ['agent-list'], group: 'Agent', usage: '/agents', description: 'Daftar agent khusus dari .exelyn/agents' },
  { name: 'image', aliases: ['vision'], group: 'Agent', usage: '/image <path> [prompt]', description: 'Analisis gambar/screenshot dengan model vision' },
  { name: 'schedule', aliases: [], group: 'Agent', usage: '/schedule [add <waktu> | <task> | pause|resume|history <id>]', description: 'Jadwal natural language, misalnya setiap senin 09:00' },
  { name: 'channels', aliases: ['gateway-status'], group: 'Agent', usage: '/channels', description: 'Status webhook Discord/Slack/Telegram' },
  { name: 'share', aliases: ['share-trace'], group: 'Agent', usage: '/share', description: 'Cetak URL share trace sesi aktif' },
  { name: 'trace', aliases: ['traces'], group: 'Agent', usage: '/trace [id]', description: 'Lihat event trace sesi' },
  { name: 'replay', aliases: [], group: 'Agent', usage: '/replay <id> [step N|fork N]', description: 'Replay trace/job, lompat ke step, atau fork job dari checkpoint' },
  { name: 'eval', aliases: ['trace-eval'], group: 'Agent', usage: '/eval <id>', description: 'Ringkas kualitas trace dan verdict' },
  { name: 'context', aliases: ['ctx'], group: 'Agent', usage: '/context', description: 'Lihat pemakaian context window' },
  { name: 'thinking', aliases: ['think'], group: 'Agent', usage: '/thinking [on|off]', description: 'Sembunyikan/tampilkan thinking; default selalu aktif' },
  { name: 'compact', aliases: ['compress'], group: 'Agent', usage: '/compact', description: 'Ringkas riwayat sesi untuk menghemat context' },
  { name: 'rollback', aliases: ['checkpoints'], group: 'Agent', usage: '/rollback [id]', description: 'Lihat atau pulihkan checkpoint file' },
  { name: 'goal', aliases: ['goals'], group: 'Agent', usage: '/goal [status|pause|resume|clear|gate <cmd>] <objective>', description: 'Goal lintas turn dengan judge dan quality gate' },
  { name: 'loop', aliases: ['loops'], group: 'Agent', usage: '/loop [status|stop|pause|resume] <interval> <prompt>', description: 'Jalankan prompt berulang dengan stop condition' },
  { name: 'scratch', aliases: [], group: 'Agent', usage: '/scratch [status|keep [artifact...]|cleanup]', description: 'Kelola scratch/verification workspace turn ini' },
  { name: 'review', aliases: ['bg-review'], group: 'Agent', usage: '/review [pending|approve <id>|reject <id>]', description: 'Review memory/skill yang menunggu approval' },
  { name: 'curator', aliases: ['skill-curator'], group: 'Tools', usage: '/curator [status|run|pin|unpin|lock|unlock|archive|restore|ledger|backups|rollback]', description: 'Rawat siklus hidup skill: stale, archive, pin, lock, ledger' },
  { name: 'approvals', aliases: ['approve'], group: 'Agent', usage: '/approvals', description: 'Alias mode persetujuan' },

  // Repository workflow
  { name: 'changes', aliases: ['diff', 'status-git'], group: 'Repo', usage: '/changes', description: 'Review file berubah, staged/unstaged, dan statistik diff' },
  { name: 'commit', aliases: [], group: 'Repo', usage: '/commit [--all] <message>', description: 'Stage dan commit perubahan dengan pesan eksplisit' },
  { name: 'pr', aliases: ['pull-request'], group: 'Repo', usage: '/pr [--draft] [title] | review [nomor] [--post] | fix [nomor]', description: 'Buat PR, review diff, atau perbaiki PR sampai siap' },
  { name: 'init', aliases: ['agents-md'], group: 'Repo', usage: '/init [--force]', description: 'Buat AGENTS.md dari struktur dan script project' },
  { name: 'worktree', aliases: ['wt'], group: 'Repo', usage: '/worktree [new|list|use|remove] [name]', description: 'Kelola git worktree untuk sesi utama' },
  { name: 'pr-factory', aliases: ['factory'], group: 'Repo', usage: '/pr-factory [--yes] [title]', description: 'Autonomous PR factory: branch, commit, push, draft PR' },

  // Knowledge
  { name: 'learn', aliases: ['pelajari'], group: 'Pengetahuan', usage: '/learn <file>', description: 'Baca PDF/TXT dan simpan ke knowledge base (RAG)' },
  { name: 'docs', aliases: ['knowledge'], group: 'Pengetahuan', usage: '/docs', description: 'Daftar dokumen di knowledge base' },
  { name: 'memory', aliases: ['mem'], group: 'Pengetahuan', usage: '/memory [doctor|provenance|prune|backfill|bundle export <file>|bundle import <file> [--apply]]', description: 'Memory, provenance, decay, doctor, dan team bundle' },
  { name: 'profile', aliases: [], group: 'Pengetahuan', usage: '/profile', description: 'Lihat profil user dan preferensi' },
  { name: 'read', aliases: ['open', 'baca'], group: 'Pengetahuan', usage: '/read <file>', description: 'Tampilkan isi file' },
  { name: 'ls', aliases: ['list'], group: 'Pengetahuan', usage: '/ls [dir]', description: 'Lihat isi direktori' },

  // Tools
  { name: 'mcp', aliases: ['mcp-list'], group: 'Tools', usage: '/mcp [health|catalog]', description: 'Tool, health, transport, dan katalog MCP server' },
  { name: 'capabilities', aliases: ['caps', 'cap', 'catalog'], group: 'Tools', usage: '/capabilities [search|profile] <query>', description: 'Katalog 500+ tool/skill, profile, dan pencarian kapabilitas' },
  { name: 'toolsearch', aliases: ['ts'], group: 'Tools', usage: '/toolsearch <query>', description: 'Cari tool yang tepat dari katalog kapabilitas' },
  { name: 'tools', aliases: ['plugins'], group: 'Tools', usage: '/tools', description: 'Daftar built-in tool, toolsets, plugin, dan Termux:API' },
  { name: 'tool', aliases: ['run'], group: 'Tools', usage: '/tool <nama> <input>', description: 'Jalankan plugin atau tool Termux:API' },
  { name: 'toolsets', aliases: ['toolset-list'], group: 'Tools', usage: '/toolsets', description: 'Lihat toolset dinamis dan status aktif' },
  { name: 'toolset', aliases: [], group: 'Tools', usage: '/toolset <enable|disable> <nama>', description: 'Aktifkan atau matikan toolset' },
  { name: 'projects', aliases: ['project-list'], group: 'Tools', usage: '/projects', description: 'Daftar project multi-folder' },
  { name: 'project', aliases: ['workspace'], group: 'Tools', usage: '/project [new|use|add|remove|delete|info]', description: 'Kelola project multi-folder' },
  { name: 'skills', aliases: ['skill-list'], group: 'Tools', usage: '/skills', description: 'Daftar skill procedural dan bundle' },
  { name: 'skill', aliases: [], group: 'Tools', usage: '/skill <nama|install|delete>', description: 'Lihat, pasang, atau hapus skill' },
  { name: 'hub', aliases: ['skills-hub'], group: 'Tools', usage: '/hub [search|install|update|rollback|doctor] [query]', description: 'Skills marketplace: cari, pasang, update, rollback, dan audit' },
  { name: 'cache', aliases: ['prompt-cache'], group: 'Tools', usage: '/cache [stats|clear]', description: 'Statistik cache tool dan prompt provider' },
  { name: 'guardrails', aliases: ['guards'], group: 'Tools', usage: '/guardrails', description: 'Status guardrail dan statistik turn terakhir' },

  // Operations
  { name: 'stats', aliases: [], group: 'Operasional', usage: '/stats', description: 'Statistik request, build, research, dan uptime' },
  { name: 'quota', aliases: ['limits'], group: 'Operasional', usage: '/quota', description: 'Kuota harian provider dan sisa request' },
  { name: 'tasks', aliases: ['task'], group: 'Operasional', usage: '/tasks', description: 'Lihat task queue' },
  { name: 'task-add', aliases: [], group: 'Operasional', usage: '/task-add <deskripsi>', description: 'Tambah task ke queue daemon' },
  { name: 'task-clear', aliases: [], group: 'Operasional', usage: '/task-clear', description: 'Hapus task yang sudah selesai' },
  { name: 'daemon', aliases: [], group: 'Operasional', usage: '/daemon [start|stop|status]', description: 'Kontrol daemon task queue' },
  { name: 'serve', aliases: ['remote'], group: 'Operasional', usage: '/serve [start|stop|status] [--port N]', description: 'Server remote HTTP + session daemon untuk attach mobile/desktop' },
  { name: 'crew-daemon', aliases: ['crew-daemon'], group: 'Operasional', usage: '/crew-daemon [start|stop|status|log|add]', description: 'Kontrol crew daemon background' },
  { name: 'update', aliases: [], group: 'Operasional', usage: '/update', description: 'Cek dan terapkan update dari git' },
  { name: 'check-update', aliases: [], group: 'Operasional', usage: '/check-update', description: 'Cek update tanpa memasang' },
  { name: 'changelog', aliases: [], group: 'Operasional', usage: '/changelog', description: 'Lihat commit terakhir' },
  { name: 'build-binary', aliases: ['pkg'], group: 'Operasional', usage: '/build-binary', description: 'Compile single binary lewat build.sh' },
  { name: 'clean', aliases: [], group: 'Operasional', usage: '/clean [confirm]', description: 'Hapus memory, logs, dan .env (butuh konfirmasi)' },
  { name: 'provider', aliases: ['providers'], group: 'Operasional', usage: '/provider [list|add|remove|test|status] [id]', description: 'Provider Hub: key, OAuth, health, dan model' },
  { name: 'models', aliases: ['catalog-models'], group: 'Operasional', usage: '/models [provider]', description: 'Pilih model interaktif; semua model, gratis di atas' },
  { name: 'auth', aliases: ['oauth'], group: 'Operasional', usage: '/auth <provider>', description: 'OAuth resmi atau ambil token GitHub CLI otomatis' },
  { name: 'model', aliases: [], group: 'Operasional', usage: '/model [role] [model]', description: 'Pilih model interaktif atau ganti per role' },
  { name: 'compare', aliases: ['ab'], group: 'Operasional', usage: '/compare <prompt>', description: 'Bandingkan model free: latency, output, tool support' },
  { name: 'prompt', aliases: ['prompts'], group: 'Pengetahuan', usage: '/prompt [list|save <nama> <isi>|use <nama>|delete <nama>]', description: 'Prompt library lokal dengan variabel' },
  { name: 'lsp', aliases: ['diagnostics'], group: 'Tools', usage: '/lsp [status|diagnose <file>]', description: 'LSP diagnostics, symbol, dan auto-install language server' },
  { name: 'browser', aliases: ['playwright'], group: 'Tools', usage: '/browser <url|screenshot|console|network>', description: 'Browser agent: snapshot, screenshot, console, network' },
  { name: 'index', aliases: ['repo-index'], group: 'Tools', usage: '/index [refresh|search <symbol>|semantic <query>|build|impact <file>]', description: 'Repo index: symbol graph, semantic search, referensi, impact' },
  { name: 'ci', aliases: ['workflow'], group: 'Operasional', usage: '/ci [init|status|watch] [--branch <nama>] [--max N]', description: 'CI: buat workflow, cek status, atau autofix sampai hijau' },
  { name: 'security', aliases: ['audit'], group: 'Tools', usage: '/security [pack|sbom]', description: 'Security pack: secret, dependency, lisensi, dan SBOM' },
  { name: 'autonomy', aliases: ['autopilot'], group: 'Operasional', usage: '/autonomy [status|start|stop|run <fitur>|jobs|report|telegram|model|termux|incidents|routine|config]', description: 'Agent otonom: watchdog, supervisor, routine, janitor, incident, model lokal' },
  { name: 'engine', aliases: ['autonomy-engine'], group: 'Operasional', usage: '/engine [status|start|stop|recover]', description: 'Mesin otonomi: job, delegation, Kanban, scheduler, recovery' },
  { name: 'kanban', aliases: ['board'], group: 'Operasional', usage: '/kanban [list|add <judul> | <prompt>|run <id>|review <id> approve|changes|merge <id>|show <id>|worker start|stop]', description: 'Kanban multi-agent lokal dengan dependency dan review' },
  { name: 'batch', aliases: ['batch-run'], group: 'Operasional', usage: '/batch [run <file>|text <prompt>|eval <run> [contains=..] [min=..]]', description: 'Batch runner lokal dengan concurrency dan trajectory' },
  { name: 'delegate', aliases: ['subagent'], group: 'Operasional', usage: '/delegate [add <prompt>|run <id>|steer <id> <pesan>|cancel <id>|transcript <id>]', description: 'Delegasi subagent: steering, cancel, resume, live transcript' },
  { name: 'cron', aliases: ['cronjob'], group: 'Operasional', usage: '/cron [list|add <expr> | <task> [--tz <zone>]|remove <id>|pause|resume|history <id>]', description: 'Jadwal cron dengan timezone dan riwayat' },
  { name: 'trajectory', aliases: ['traj'], group: 'Operasional', usage: '/trajectory [list|show <id>|export <id>|compress <id>]', description: 'Trajectory lokal yang sudah diredaksi' },
  { name: 'jobs', aliases: ['autonomy-jobs'], group: 'Operasional', usage: '/jobs', description: 'Lihat job autonomy dan status terakhir' },
  { name: 'watchdog', aliases: [], group: 'Operasional', usage: '/watchdog', description: 'Jalankan repo watchdog sekarang' },
  { name: 'supervisor', aliases: [], group: 'Operasional', usage: '/supervisor', description: 'Cek dan pulihkan service yang diawasi' },
  { name: 'janitor', aliases: [], group: 'Operasional', usage: '/janitor', description: 'Scan workspace, secret, branch stale, dan CVE' },
  { name: 'incidents', aliases: [], group: 'Operasional', usage: '/incidents [mine]', description: 'Lihat incident atau tambang skill dari kegagalan berulang' },
  { name: 'routine', aliases: [], group: 'Operasional', usage: '/routine [list|run <nama>]', description: 'Lihat atau jalankan routine queue' },
  { name: 'localmodel', aliases: [], group: 'Operasional', usage: '/localmodel [status|path|url|enable|disable]', description: 'Status dan konfigurasi model lokal GGUF' },
  { name: 'termux', aliases: [], group: 'Operasional', usage: '/termux', description: 'Status baterai, jaringan, dan policy Termux' },
  { name: 'offline', aliases: [], group: 'Operasional', usage: '/offline [on|off|status]', description: 'Mode offline: model lokal Ollama dan blokir tool network' },
  { name: 'policy', aliases: ['access-policy'], group: 'Operasional', usage: '/policy [status|check <tool> <path>|init|audit]', description: 'Policy engine: tool, command, path, risk, audit' },
  { name: 'evals', aliases: ['eval-suite'], group: 'Operasional', usage: '/evals [from <trace>|run <id>|list]', description: 'Trace-to-eval: ubah trace menjadi regression case dan jalankan' },
  { name: 'budget', aliases: ['limits-budget'], group: 'Operasional', usage: '/budget [status|set tokens=N cost=N ms=N commands=N|reset]', description: 'Budget governor: token, biaya, waktu, command, tool-call' },
  { name: 'tests', aliases: ['impact-tests'], group: 'Repo', usage: '/tests [plan|run|last]', description: 'Impact-aware test runner: hanya test yang terdampak' },
  { name: 'blackboard', aliases: ['bb'], group: 'Operasional', usage: '/blackboard [list|add <title> | <prompt>|show <id>|run <id>|review <id> approve|changes|summary]', description: 'Blackboard lokal dengan kontrak, evidence, dan reviewer' },
  { name: 'benchmark', aliases: ['bench'], group: 'Operasional', usage: '/benchmark [run|list|show <id>|compare <a> <b>|gate|baseline [id]]', description: 'Self-benchmark: latency, token, pass rate, release gate' },
  { name: 'attach', aliases: ['daemon-attach'], group: 'Operasional', usage: '/attach <session-id> [url]', description: 'Attach ke session daemon dan stream event baru' },
  { name: 'remote-run', aliases: ['rr', 'remote-client'], group: 'Operasional', usage: '/remote-run [submit <task>|status <id>|wait <id>|cancel <id>|steer <id> <pesan>]', description: 'Kirim task ke server remote dan pantau sampai selesai' },
  { name: 'detach', aliases: ['daemon-detach'], group: 'Operasional', usage: '/detach', description: 'Lepas stream session daemon yang sedang di-attach' },
  { name: 'queue', aliases: [], group: 'Operasional', usage: '/queue [clear]', description: 'Lihat atau kosongkan antrean pesan saat agent sibuk' },
  { name: 'gateway', aliases: [], group: 'Operasional', usage: '/gateway [telegram|whatsapp] [start|stop|status]', description: 'Kontrol gateway Telegram/WhatsApp' },
  { name: 'setup', aliases: ['wizard'], group: 'Operasional', usage: '/setup', description: 'Buka setup wizard di TUI' },
  { name: 'version', aliases: [], group: 'Operasional', usage: '/version', description: 'Versi Exelyn Babu' },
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
