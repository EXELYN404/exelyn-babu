# Exelyn Agent Tool Mapping

Skills speak in actions ("dispatch a subagent", "create a todo", "read a file"). On Exelyn these resolve to the tools below.

## Tools

| Action skills request | Exelyn tool |
|---|---|
| Read a file | `read_file` |
| Create a new file | `write_file` |
| Edit a file (targeted patch) | `edit_file` |
| Run a shell command | `run_command` |
| Search file contents | `search_files` |
| Find files by name | `list_files` |
| Fetch a URL / read a webpage | `fetch_url` |
| Search the web | `web_search` |
| Dispatch a subagent | `delegate_task(goal=..., context=...)` |
| Task tracking | `todo_write` and `todo_read` |
| Invoke a skill | `skill_view("skill-name")` |

## Instructions file

When a skill mentions "your instructions file," use **`AGENTS.md`** in the project directory. The global persona is **`EXELYN.md`** in the Exelyn home directory.

## Invoking a skill

Exelyn exposes `skill_list` and `skill_view`. To invoke a skill, use:

```
skill_view("brainstorming")
skill_view("test-driven-development")
```

Load a support file by passing its path:

```
skill_view("brainstorming", file_path="references/example.md")
```

## Subagent dispatch

Use `delegate_task` to spawn isolated subagents for parallel or sequential workstreams:

```
delegate_task(goal="...", context="...")
```

If `delegate_task` is unavailable, do the work inline rather than inventing tool calls.

## Task tracking

Use `todo_write` and `todo_read` for task tracking within a session. Treat older `TodoWrite` references as the task-tracking action.
