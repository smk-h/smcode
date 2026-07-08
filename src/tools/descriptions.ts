/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/descriptions.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 6 个工具的描述常量（给模型看，注入 OpenAI tools 的 description）
 * ======================================================
 */

/** 读文件工具描述 */
export const READ_FILE_DESCRIPTION = `Read the contents of a file from the local filesystem. Returns the file content with line numbers prefixed (line numbers are tab-separated for easy reference).
- Always use absolute paths when possible.
- If the path is a directory, use the Glob tool to list files instead.
- Supports offset (starting line, 0-based) and limit (max lines, default 2000) to read a slice.`;

/** 写文件工具描述 */
export const WRITE_FILE_DESCRIPTION = `Write content to a file on the local filesystem, overwriting any existing content. Parent directories are created automatically if they do not exist.
- Use absolute paths when possible.
- Returns a summary including the number of lines written.`;

/** 改文件工具描述 */
export const EDIT_FILE_DESCRIPTION = `Perform an exact string replacement on a file. The old_string must match EXACTLY (including whitespace and indentation).
- By default old_string must appear exactly once; if it matches 0 or more than 1 time, an error with the match count is returned so you can retry with more surrounding context.
- Set replace_all to true to replace every occurrence at once.
- Read the file first (with ReadFile) to get the exact text before editing.`;

/** 执行命令工具描述 */
export const BASH_DESCRIPTION = `Execute a shell command in the working directory and return stdout, stderr and exit code.
- Do NOT use cat / head / tail / sed / echo to read or edit files — use ReadFile / WriteFile / EditFile instead.
- Commands are subject to a timeout (default 120s, max 600s); timed-out commands are killed and reported.
- Some commands (grep, diff, test, find) use non-zero exit codes to signal "no match" / "has diff", which is NOT treated as an error here.
- Avoid destructive git operations (force push, hard reset on shared branches) unless explicitly asked.`;

/** 按模式找文件工具描述 */
export const GLOB_DESCRIPTION = `Find files by glob pattern recursively from a base path.
- "*" matches any characters except "/" (single level); "**" matches across directory levels; "?" matches a single character.
- Common irrelevant directories (node_modules, .git, dist, build, out, vendor, .venv) are skipped automatically.
- Results are sorted by most recently modified first, capped at 1000 entries.`;

/** 搜代码内容工具描述 */
export const GREP_DESCRIPTION = `Search file contents by regular expression, case-insensitive. Returns matches as "file:line:content".
- pattern is a regular expression source (e.g. "function\\s+\\w+").
- path optionally scopes the search to a directory or single file (defaults to working directory).
- include optionally filters file names by a glob pattern (e.g. "*.ts").
- Results are capped at 500 matches; a truncation notice is appended when exceeded.`;

/** ch16 工具检索工具描述 */
export const TOOL_SEARCH_DESCRIPTION = `Search for and load deferred tools (such as MCP tools) by name or keyword.
- Pass a keyword (e.g. "github") to list matching deferred tools by name and a short description. This only displays them; it does NOT activate them.
- Pass "select:mcp__server__tool1,mcp__server__tool2" to activate specific tools by exact name. Activated tools become available for you to call in subsequent turns, and their full schemas are returned.
- Deferred tools are NOT in your tool list until activated via "select:".`;
