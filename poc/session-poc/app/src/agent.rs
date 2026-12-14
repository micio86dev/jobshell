//! Reading the last job-agent run for the desktop UI.
//!
//! The agent writes one `run-<timestamp>.json` per run. The desktop app reads the newest
//! one and projects exactly what the window shows: the postings that cleared the user's
//! threshold, with the percentage, the verdict and any accepted gap. The projection is a
//! pure function over the file's text, so it is tested without a filesystem or a window.

use std::path::{Path, PathBuf};
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, Command};
use std::time::Duration;

use anyhow::{Context, Result};
use serde::Serialize;
use serde_json::Value;

use crate::platform::{self, home_dir};
pub use crate::platform::agent_dir;

#[derive(Debug, Serialize, PartialEq)]
pub struct SelectedView {
    pub key: String,
    pub title: String,
    pub company: Option<String>,
    pub url: String,
    pub source: String,
    pub probability: f64,
    pub verdict: String,
    pub stack_stance: String,
    pub gaps: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct DroppedCount {
    pub reason: String,
    pub count: u64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct RunSummary {
    pub run_at: String,
    pub threshold: f64,
    pub fetched: u64,
    pub kept: u64,
    pub judged: u64,
    /** How many survivors the run was allowed to judge. */
    pub budget: u64,
    pub input_tokens: u64,
    pub dropped: Vec<DroppedCount>,
    pub selected: Vec<SelectedView>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct AgentRunView {
    pub evidence_path: String,
    pub summary: RunSummary,
}

/// Where the agent writes its evidence: the same default it uses, overridable for a test.
pub fn evidence_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("JOBSHELL_EVIDENCE_DIR") {
        return PathBuf::from(dir);
    }
    home_dir().unwrap_or_else(|| PathBuf::from(".")).join(".local/share/jobshell/evidence")
}

/// The newest `run-*.json` in a directory. Timestamps are ISO-8601, so the names sort.
pub fn latest_run(dir: &Path) -> Result<Option<PathBuf>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        // No directory yet means the agent has never run: not an error, an empty answer.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error).with_context(|| format!("reading {}", dir.display())),
    };

    let mut newest: Option<PathBuf> = None;
    for entry in entries {
        let entry = entry.context("reading an evidence entry")?;
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with("run-") || !name.ends_with(".json") {
            continue;
        }
        let path = entry.path();
        let is_newer = newest
            .as_ref()
            .and_then(|current| current.file_name())
            .map(|current| name.as_str() > current.to_string_lossy().as_ref())
            .unwrap_or(true);
        if is_newer {
            newest = Some(path);
        }
    }
    Ok(newest)
}

fn number(value: Option<&Value>) -> f64 {
    value.and_then(Value::as_f64).unwrap_or(0.0)
}

fn count(value: Option<&Value>) -> u64 {
    value.and_then(Value::as_u64).unwrap_or(0)
}

fn text(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(|value| value.to_string())
}

/// Project the evidence file into exactly what the window draws.
pub fn project_run(raw: &str, path: &str) -> Result<AgentRunView> {
    let parsed: Value = serde_json::from_str(raw).context("the evidence file is not valid JSON")?;
    let root = parsed.as_object().context("the evidence file is not an object")?;

    let empty = serde_json::Map::new();
    let funnel = root.get("funnel").and_then(Value::as_object).unwrap_or(&empty);
    let scoring = root.get("scoring").and_then(Value::as_object).unwrap_or(&empty);

    let mut dropped: Vec<DroppedCount> = funnel
        .get("dropped")
        .and_then(Value::as_object)
        .map(|map| {
            map.iter()
                .map(|(reason, value)| DroppedCount {
                    reason: reason.clone(),
                    count: count(Some(value)),
                })
                .collect()
        })
        .unwrap_or_default();
    // Biggest reason first: that is the question the user actually asks.
    dropped.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.reason.cmp(&b.reason)));

    let selected = root
        .get("selected")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let object = item.as_object()?;
                    let title = text(object.get("title"))?;
                    let url = text(object.get("url"))?;
                    Some(SelectedView {
                        key: text(object.get("key")).unwrap_or_default(),
                        title,
                        company: text(object.get("company")),
                        url,
                        source: text(object.get("source")).unwrap_or_default(),
                        probability: number(object.get("probability")),
                        verdict: text(object.get("verdict")).unwrap_or_default(),
                        stack_stance: text(object.get("stack_stance")).unwrap_or_default(),
                        gaps: object
                            .get("gaps")
                            .and_then(Value::as_array)
                            .map(|gaps| gaps.iter().filter_map(|gap| gap.as_str().map(str::to_string)).collect())
                            .unwrap_or_default(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(AgentRunView {
        evidence_path: path.to_string(),
        summary: RunSummary {
            run_at: text(root.get("run_at")).unwrap_or_default(),
            threshold: number(scoring.get("threshold").or_else(|| root.get("threshold"))),
            fetched: count(funnel.get("fetched")),
            kept: count(funnel.get("kept")),
            judged: count(scoring.get("judged")),
            budget: count(scoring.get("budget")),
            input_tokens: count(scoring.get("input_tokens")),
            dropped,
            selected,
        },
    })
}

/// The profile the run uses: the app's own copy, not a file the user has to place.
pub fn profile_path() -> PathBuf {
    if let Ok(path) = std::env::var("JOBSHELL_PROFILE") {
        return PathBuf::from(path);
    }
    evidence_dir().join("profile.json")
}

/// The starter profile shipped with the app, used on the very first run.
const STARTER_PROFILE: &str = include_str!("../../../job-agent/profile.example.json");

/// Write the starter profile when there is none, and never overwrite an edited one.
pub fn ensure_profile(path: &Path) -> Result<bool> {
    if path.exists() {
        return Ok(false);
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).with_context(|| format!("creating {}", parent.display()))?;
    }
    std::fs::write(path, STARTER_PROFILE).with_context(|| format!("writing {}", path.display()))?;
    Ok(true)
}

/// True when the profile file is the app's own copy. A user who points `JOBSHELL_PROFILE` at a
/// file of their own keeps it: the app never rewrites a file it does not own.
pub fn profile_is_app_owned() -> bool {
    std::env::var_os("JOBSHELL_PROFILE").is_none()
}

/// Make the identity the user saved in the wizard the profile a run reads.
///
/// Before this, "Search now" ran on the starter profile the app seeded on first launch, while the
/// wizard's identity sat in SQLite and reached the agent only through saved searches. The payload
/// must be a JSON object, and it is written to a temporary file first, so an interrupted write
/// never leaves a half profile behind.
pub fn write_active_profile(path: &Path, payload: &str) -> Result<()> {
    let value: Value = serde_json::from_str(payload).context("the identity is not valid JSON")?;
    anyhow::ensure!(value.is_object(), "the identity must be a JSON object");
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).with_context(|| format!("creating {}", parent.display()))?;
    }
    // The file the user may have edited by hand is kept once, beside it, before the identity replaces it.
    if path.exists() {
        let _ = std::fs::copy(path, path.with_extension("json.bak"));
    }
    // A name of its own, so two writers at the same moment never rename each other's file away.
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let unique = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let temporary = path.with_extension(format!("json.{}.{unique}.tmp", std::process::id()));
    std::fs::write(&temporary, payload).with_context(|| format!("writing {}", temporary.display()))?;
    std::fs::rename(&temporary, path).with_context(|| format!("replacing {}", path.display()))?;
    Ok(())
}

/// The arguments one run needs. Pure, so the shape is tested without spawning anything.
pub fn run_args(profile: &Path, dry_run: bool) -> Vec<String> {
    let mut args = vec![
        "src/cli.ts".to_string(),
        "--profile".to_string(),
        profile.display().to_string(),
    ];
    if dry_run {
        args.push("--dry-run".to_string());
    }
    args
}

/// The prefix of the stderr lines that carry run progress. The agent writes it; nothing else does.
const PROGRESS_PREFIX: &str = "jobshell-progress: ";

/// The message of one progress line, or `None` for any other stderr line.
pub fn progress_message(line: &str) -> Option<String> {
    line.strip_prefix(PROGRESS_PREFIX).map(|message| message.trim_end().to_string())
}

/// One run of the agent, as the app launches it. `on_progress` hears each step while the run
/// goes on; the evidence is returned at the end, and the window reloads it then.
pub fn run_once(dry_run: bool, on_progress: &dyn Fn(&str)) -> Result<String> {
    let profile = profile_path();
    ensure_profile(&profile)?;
    run_with_profile(&profile, dry_run, on_progress)
}

/// The file a search runs from: one per search id, inside the evidence folder. The id is
/// a plain token, so it cannot name a path outside that folder.
pub fn search_profile_path(id: &str) -> Result<PathBuf> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        anyhow::bail!("a search id may contain only letters, digits and dashes");
    }
    Ok(evidence_dir().join("searches").join(format!("{id}.json")))
}

/// Write a search's stored payload where the agent can read it. The agent validates it
/// when it loads, so a malformed payload stops the run with a readable reason.
pub fn write_search_profile(id: &str, payload: &str) -> Result<PathBuf> {
    let path = search_profile_path(id)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).with_context(|| format!("creating {}", parent.display()))?;
    }
    std::fs::write(&path, payload).with_context(|| format!("writing {}", path.display()))?;
    Ok(path)
}

/// One run of the agent from an explicit profile file. Progress lines reach `on_progress` as
/// they are written; the other stderr output and the stdout are collected for the result.
pub fn run_with_profile(profile: &Path, dry_run: bool, on_progress: &dyn Fn(&str)) -> Result<String> {
    run_script(&run_args(profile, dry_run), on_progress)
}

/// Where the command-line programs of a subscription usually live. A desktop app starts with a short
/// PATH that has none of them, so the usual places are searched too, nvm versions included.
pub fn program_dirs(home: &Path, path_env: &str, nvm_versions: &[String], windows: bool) -> Vec<PathBuf> {
    let delimiter = if windows { ';' } else { ':' };
    let mut dirs: Vec<PathBuf> = path_env.split(delimiter).filter(|dir| !dir.is_empty()).map(PathBuf::from).collect();
    dirs.extend([home.join(".local/bin"), home.join(".bun/bin"), home.join(".npm-global/bin")]);
    if windows {
        dirs.push(home.join("AppData/Roaming/npm"));
    } else {
        dirs.extend([PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")]);
        dirs.extend(nvm_versions.iter().map(|version| home.join(".nvm/versions/node").join(version).join("bin")));
    }
    dirs
}

/// Which of the programs are installed: name to found. Only presence is read, never anything they hold.
pub fn installed_programs(dirs: &[PathBuf], exists: &dyn Fn(&Path) -> bool, windows: bool) -> Vec<(String, bool)> {
    let suffixes: &[&str] = if windows { &[".exe", ".cmd"] } else { &[""] };
    ["claude", "codex", "gemini", "opencode"]
        .iter()
        .map(|name| {
            let found = dirs.iter().any(|dir| suffixes.iter().any(|suffix| exists(&dir.join(format!("{name}{suffix}")))));
            ((*name).to_string(), found)
        })
        .collect()
}

/// The programs found on this computer, for the settings page.
pub fn cli_status() -> Vec<(String, bool)> {
    let home = home_dir().unwrap_or_default();
    let path_env = std::env::var("PATH").unwrap_or_default();
    let nvm: Vec<String> = std::fs::read_dir(home.join(".nvm/versions/node"))
        .map(|entries| entries.filter_map(|entry| entry.ok()).filter_map(|entry| entry.file_name().into_string().ok()).collect())
        .unwrap_or_default();
    installed_programs(&program_dirs(&home, &path_env, &nvm, cfg!(windows)), &|path| path.is_file(), cfg!(windows))
}

/// The arguments of one lead run: the lead script, the profile, and the flag that buys nothing.
pub fn lead_run_args(profile: &Path, dry_run: bool, preferences: Option<&Path>) -> Vec<String> {
    let mut args = vec!["src/leads/cli.ts".to_string(), "--profile".to_string(), profile.display().to_string()];
    if dry_run {
        args.push("--dry-run".to_string());
    }
    // The weights the user's own decisions gave (only when they turned that on and something moves).
    if let Some(path) = preferences {
        args.push("--preferences".to_string());
        args.push(path.display().to_string());
    }
    args
}

/// One lead run. The summary line the script prints last is returned with the rest of its output.
pub fn run_leads(profile: &Path, dry_run: bool, preferences: Option<&Path>, on_progress: &dyn Fn(&str)) -> Result<String> {
    run_script(&lead_run_args(profile, dry_run, preferences), on_progress)
}

/// The document a lead run wrote, from the summary line it printed. Only a `lead-run-*.json` file
/// directly inside the evidence folder is accepted, so a summary can never make the app read, and
/// store, some other file.
pub fn lead_document_path(stdout: &str) -> Result<PathBuf> {
    let line = stdout.lines().rev().find(|line| !line.trim().is_empty()).context("the lead run printed nothing")?;
    let summary: Value = serde_json::from_str(line).context("the lead run did not end with a summary")?;
    let path = PathBuf::from(summary.get("path").and_then(Value::as_str).context("the summary names no document")?);
    let name = path.file_name().and_then(|name| name.to_str()).unwrap_or_default();
    let inside = path.parent() == Some(evidence_dir().as_path());
    anyhow::ensure!(
        inside && name.starts_with("lead-run-") && name.ends_with(".json"),
        "the summary names a file that is not a lead run document"
    );
    Ok(path)
}

/// The request that queues one pasted post or public link. It goes on stdin: a post is personal
/// text and never belongs in a process argument list.
pub fn import_request_json(text: Option<&str>, url: Option<&str>) -> String {
    serde_json::json!({ "text": text, "url": url }).to_string()
}

pub fn import_args() -> Vec<String> {
    vec!["src/leads/import-cli.ts".to_string()]
}

/// Exit 0 is the answer on stdout; exit 2 is a refusal whose reason the script printed; anything
/// else is an error. `what` names the operation in the fallback sentences.
pub fn interpret_exit(exit_code: Option<i32>, stdout: &str, stderr: &str, what: &str) -> Result<String> {
    match exit_code {
        Some(0) => Ok(stdout.trim().to_string()),
        Some(2) => {
            let reason = stderr.trim();
            if reason.is_empty() {
                anyhow::bail!("the {what} was refused")
            }
            anyhow::bail!("{reason}")
        }
        _ => anyhow::bail!("the {what} did not finish"),
    }
}

/// Exit 0 queued the import; see `interpret_exit`.
pub fn interpret_import(exit_code: Option<i32>, stdout: &str, stderr: &str) -> Result<String> {
    interpret_exit(exit_code, stdout, stderr, "import")
}

/// The strategy command: `get` prints the strategy a run would use, `set` validates and stores a change.
pub fn strategy_args(command: &str, profile: &Path) -> Result<Vec<String>> {
    anyhow::ensure!(command == "get" || command == "set", "the strategy command is get or set");
    Ok(vec!["src/leads/strategy-cli.ts".to_string(), command.to_string(), "--profile".to_string(), profile.display().to_string()])
}

/// Read the strategy (`change` is None) or store a change from the settings page.
pub fn run_strategy(change: Option<&str>, env: &[(String, String)]) -> Result<String> {
    let args = strategy_args(if change.is_some() { "set" } else { "get" }, &profile_path())?;
    let (code, stdout, stderr) = pipe_to_agent_script(&args, change.unwrap_or(""), env)?;
    interpret_exit(code, &stdout, &stderr, "strategy change")
}

/// Queue a pasted post, or a public link, for the next lead run. Nothing is bought here.
pub fn run_import(text: Option<&str>, url: Option<&str>, env: &[(String, String)]) -> Result<String> {
    let (code, stdout, stderr) = pipe_to_agent_script(&import_args(), import_request_json(text, url), env)?;
    interpret_import(code, &stdout, &stderr)
}

/// Run one agent script that reports progress on stderr, and return its stdout.
fn run_script(script: &[String], on_progress: &dyn Fn(&str)) -> Result<String> {
    use std::io::{BufRead, BufReader, Read};
    use std::process::Stdio;

    let dir = agent_dir();
    // The provider and judgment service the user chose in Settings, as names only.
    let env = crate::settings::load(&crate::settings_path())?.agent_env();

    let mut command = node_command();
    platform::give_keys(&mut command, script.first().map(String::as_str).unwrap_or_default());
    let mut child = command
        .args(script)
        .envs(env.iter().map(|(name, value)| (name.as_str(), value.as_str())))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .with_context(|| format!("starting the agent in {}", dir.display()))?;
    let mut stdout_pipe = child.stdout.take().context("reading the agent output")?;
    let stderr_pipe = child.stderr.take().context("reading the agent progress")?;

    // stdout is drained on its own thread so a full pipe never stalls the progress reader.
    let (stdout, stderr) = std::thread::scope(|scope| {
        let stdout_reader = scope.spawn(move || {
            let mut text = String::new();
            let _ = stdout_pipe.read_to_string(&mut text);
            text
        });
        let mut stderr_text = String::new();
        for line in BufReader::new(stderr_pipe).lines() {
            let Ok(line) = line else { break };
            match progress_message(&line) {
                Some(message) => on_progress(&message),
                None => {
                    stderr_text.push_str(&line);
                    stderr_text.push('\n');
                }
            }
        }
        (stdout_reader.join().unwrap_or_default(), stderr_text)
    });

    let status = child.wait().context("waiting for the agent")?;
    if !status.success() {
        // The agent already prints a readable reason; surface it instead of a bare code.
        // A program that was stopped from outside prints nothing: say so, instead of showing an empty reason.
        let reason = [stderr.trim(), stdout.trim()].into_iter().find(|text| !text.is_empty()).unwrap_or("the agent was stopped before it finished");
        anyhow::bail!("{reason}");
    }
    Ok(stdout)
}

/// A source id as the agent names it: a short plain name. Anything else never reaches the process.
pub fn is_source_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 40
        && value.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
}

/// An employer id of a board source: a plain slug, never a URL, a path or a key.
pub fn is_employer_id(value: &str) -> bool {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) if first.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    value.len() <= 63 && chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
}

/// The source choices command of the agent: list, switch, add or remove an employer. The arguments
/// are checked here first, so only plain names reach the process.
pub fn source_settings(args: &[&str]) -> Result<String> {
    match args {
        ["list", "--json"] => {}
        ["enable" | "disable", source] if is_source_id(source) => {}
        ["add-tenant" | "remove-tenant", source, employer] if is_source_id(source) && is_employer_id(employer) => {}
        _ => anyhow::bail!("unknown source choice"),
    }
    let output = node_command()
        .arg("src/source-settings-cli.ts")
        .args(args)
        .output()
        .context("starting the source settings command")?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if !output.status.success() {
        // A program that was stopped from outside prints nothing: say so, instead of showing an empty reason.
        let reason = [stderr.trim(), stdout.trim()].into_iter().find(|text| !text.is_empty()).unwrap_or("the agent was stopped before it finished");
        anyhow::bail!("{reason}");
    }
    Ok(stdout)
}

#[cfg(test)]
mod source_choice_tests {
    use super::{is_employer_id, is_source_id};

    #[test]
    fn a_source_id_is_a_short_plain_name() {
        assert!(is_source_id("greenhouse"));
        assert!(is_source_id("iprogrammatori"));
        assert!(!is_source_id(""));
        assert!(!is_source_id("../etc"));
        assert!(!is_source_id("a b"));
        assert!(!is_source_id("a/b"));
    }

    #[test]
    fn an_employer_id_is_a_slug_never_a_url_or_a_path() {
        assert!(is_employer_id("acme"));
        assert!(is_employer_id("beta-co"));
        assert!(!is_employer_id("-leading"));
        assert!(!is_employer_id("https://evil.example"));
        assert!(!is_employer_id("a/b"));
        assert!(!is_employer_id("a_b"));
    }
}

/// The CV extractor entry, relative to the agent package, with the document kind. The text
/// travels on stdin, never in argv; the kind is one of two fixed words.
pub fn extract_cv_args(kind: &str) -> Result<Vec<String>> {
    if kind != "cv" && kind != "portfolio" {
        anyhow::bail!("the kind must be cv or portfolio");
    }
    Ok(vec!["src/extract-cv-cli.ts".to_string(), "--kind".to_string(), kind.to_string()])
}

/// Map the extractor's exit code to what the UI shows. Exit 0 (a proposal) and 1 (a fallback
/// with its fixed reason) both return the JSON verdict; exit 2 is a refusal whose reason the
/// CLI printed; anything else is an error, never a silent success.
pub fn interpret_extract(exit_code: Option<i32>, stdout: &str, stderr: &str) -> Result<String> {
    match exit_code {
        Some(0) | Some(1) => Ok(stdout.trim().to_string()),
        Some(2) => {
            let reason = stderr.trim();
            anyhow::bail!("{}", if reason.is_empty() { "the CV could not be extracted" } else { reason })
        }
        _ => anyhow::bail!("the CV extractor did not finish"),
    }
}

/// The Node binary the agent scripts run on. A window opened from Finder does not load the shell
/// profile, so `node` from nvm or Homebrew is not on its PATH: look in the usual places.
fn node_binary() -> PathBuf {
    if let Some(explicit) = std::env::var_os("JOBSHELL_NODE") {
        return PathBuf::from(explicit);
    }
    if let Some(node) = platform::bundled_node(cfg!(windows), platform::resources()) {
        return node;
    }
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from("/opt/homebrew/bin/node"),
        PathBuf::from("/usr/local/bin/node"),
    ];
    if let Some(home) = home_dir() {
        let versions = home.join(".nvm/versions/node");
        if let Ok(entries) = std::fs::read_dir(&versions) {
            let mut installed: Vec<PathBuf> = entries
                .flatten()
                .map(|entry| entry.path().join("bin/node"))
                .filter(|path| path.exists())
                .collect();
            installed.sort();
            // The newest version is the last one in name order.
            candidates.extend(installed.into_iter().rev());
        }
    }
    candidates
        .into_iter()
        .find(|path| path.exists())
        .unwrap_or_else(|| PathBuf::from("node"))
}

/// Node, ready to run one agent script from the agent folder, without a console window.
fn node_command() -> Command {
    let mut command = Command::new(node_binary());
    command.current_dir(agent_dir());
    platform::hide_console(&mut command);
    command
}

/// Read the text of a PDF with the agent's PDF reader. The bytes go in on stdin.
pub fn run_read_pdf(bytes: &[u8]) -> Result<String> {
    let (code, stdout, stderr) = pipe_to_agent_script(&["src/pdf-text-cli.ts".to_string()], bytes, &[])?;
    match code {
        Some(0) => Ok(stdout),
        Some(2) => {
            let reason = stderr.trim();
            anyhow::bail!("{}", if reason.is_empty() { "the PDF could not be read" } else { reason })
        }
        _ => anyhow::bail!("the PDF reader did not finish"),
    }
}

/// Run one agent script with `input` on stdin, from the agent package. Returns the exit code,
/// stdout and stderr. The input never goes in argv.
fn pipe_to_agent_script(
    script: &[String],
    input: impl AsRef<[u8]>,
    env: &[(String, String)],
) -> Result<(Option<i32>, String, String)> {
    use std::io::Write;
    use std::process::Stdio;

    let mut command = node_command();
    platform::give_keys(&mut command, script.first().map(String::as_str).unwrap_or_default());
    let mut child = command
        .args(script)
        .envs(env.iter().map(|(name, value)| (name.as_str(), value.as_str())))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("starting an agent script")?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(input.as_ref()).context("sending input to the agent script")?;
    }
    let output = child.wait_with_output().context("waiting for the agent script")?;
    Ok((
        output.status.code(),
        String::from_utf8_lossy(&output.stdout).to_string(),
        String::from_utf8_lossy(&output.stderr).to_string(),
    ))
}

/// Run the extractor on one CV or portfolio text and return its JSON verdict.
pub fn run_extract_cv(cv: &str, kind: &str, env: &[(String, String)]) -> Result<String> {
    let (code, stdout, stderr) = pipe_to_agent_script(&extract_cv_args(kind)?, cv, env)?;
    interpret_extract(code, &stdout, &stderr)
}

/// Map the portfolio check's exit code to what the UI shows. Exit 0 (the link answers) and 1 (it
/// does not answer) both return the JSON verdict; exit 2 is a refusal whose reason the CLI printed;
/// anything else is an error, never a silent success.
pub fn interpret_portfolio_check(exit_code: Option<i32>, stdout: &str, stderr: &str) -> Result<String> {
    match exit_code {
        Some(0) | Some(1) => Ok(stdout.trim().to_string()),
        Some(2) => {
            let reason = stderr.trim();
            anyhow::bail!("{}", if reason.is_empty() { "the portfolio link was refused" } else { reason })
        }
        _ => anyhow::bail!("the portfolio check did not finish"),
    }
}

/// Check that a portfolio link is public and answers. The link goes in on stdin, never in argv.
pub fn run_check_portfolio(link: &str) -> Result<String> {
    let (code, stdout, stderr) = pipe_to_agent_script(&["src/portfolio-link-cli.ts".to_string()], link, &[])?;
    interpret_portfolio_check(code, &stdout, &stderr)
}

/// Read the validator's verdict: Ok only for an explicit `{"ok":true}` with exit 0.
pub fn interpret_validation(exit_code: Option<i32>, stdout: &str) -> Result<()> {
    let verdict: serde_json::Value = match serde_json::from_str(stdout.trim()) {
        Ok(value) => value,
        Err(_) => anyhow::bail!("the profile validator did not return a verdict"),
    };
    match (exit_code, verdict.get("ok").and_then(Value::as_bool)) {
        (Some(0), Some(true)) => Ok(()),
        (Some(1), Some(false)) => {
            let reason = verdict.get("error").and_then(Value::as_str).unwrap_or("the profile is not valid");
            anyhow::bail!("{reason}")
        }
        _ => anyhow::bail!("the profile validator did not return a verdict"),
    }
}

/// Ask the agent, the single validator, whether a profile payload is valid.
pub fn run_validate_profile(payload: &str) -> Result<()> {
    let (code, stdout, _stderr) =
        pipe_to_agent_script(&["src/validate-profile-cli.ts".to_string()], payload, &[])?;
    interpret_validation(code, &stdout)
}

/// The browser the app drives: a dedicated Chrome for Testing, because a branded Chrome
/// ignores `--load-extension` (the finding recorded in the Phase 0 evidence). `JOBSHELL_CHROME`
/// names one the user installed; otherwise the agent downloads its pinned version once.
pub fn chrome_path() -> Result<PathBuf> {
    if let Some(path) = std::env::var_os("JOBSHELL_CHROME") {
        return Ok(PathBuf::from(path));
    }
    let args = browser_args(&evidence_dir().join("browser"));
    let (code, stdout, stderr) = pipe_to_agent_script(&args, "", &[])?;
    interpret_exit(code, &stdout, &stderr, "browser download").map(PathBuf::from)
}

/// The command that prints where the dedicated browser is, downloading it when it is missing.
pub fn browser_args(dir: &Path) -> Vec<String> {
    vec!["src/browser-cli.ts".to_string(), "--dir".to_string(), dir.display().to_string()]
}

/// A profile the app owns, so the user's everyday browser is never touched.
pub fn browser_profile_dir() -> PathBuf {
    evidence_dir().join("browser-profile")
}

/// The extension that reads a page when the user asks it to.
pub fn extension_dir() -> PathBuf {
    agent_dir().join("extension")
}

/// The arguments the dedicated browser starts with. Pure, so the shape is tested.
pub fn chrome_args(profile: &Path, extension: &Path) -> Vec<String> {
    vec![
        format!("--user-data-dir={}", profile.display()),
        format!("--load-extension={}", extension.display()),
        "--no-first-run".to_string(),
        "--no-default-browser-check".to_string(),
    ]
}

/// Whether the bridge is already answering on its port.
pub fn bridge_is_up() -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], 8787));
    TcpStream::connect_timeout(&address, Duration::from_millis(300)).is_ok()
}

/// Start the bridge if it is not already running, and hand the child back to the caller.
pub fn start_bridge() -> Result<Option<Child>> {
    if bridge_is_up() {
        return Ok(None);
    }
    let mut command = node_command();
    platform::give_keys(&mut command, "src/bridge-cli.ts");
    let child = command
        .args([
            "src/bridge-cli.ts",
            "--profile",
            &profile_path().display().to_string(),
        ])
        .spawn()
        .context("starting the bridge")?;
    Ok(Some(child))
}

/// Open the dedicated browser on the sources that need a login.
pub fn open_browser(chrome: &Path) -> Result<Child> {
    if !chrome.exists() {
        anyhow::bail!(
            "no browser at {}. Check JOBSHELL_CHROME, or unset it to use the downloaded one.",
            chrome.display()
        );
    }
    let profile = browser_profile_dir();
    std::fs::create_dir_all(&profile).with_context(|| format!("creating {}", profile.display()))?;

    let mut child = Command::new(chrome)
        .args(chrome_args(&profile, &extension_dir()))
        .spawn()
        .with_context(|| format!("starting {}", chrome.display()))?;
    ensure_still_running(&mut child, Duration::from_secs(3))?;
    Ok(child)
}

/// A browser that dies at once must not be reported as open (a Linux system that refuses its
/// sandbox does exactly that). A launch handed over to a running browser leaves with success.
pub fn ensure_still_running(child: &mut Child, wait: Duration) -> Result<()> {
    std::thread::sleep(wait);
    if let Some(status) = child.try_wait().context("checking the browser")? {
        anyhow::ensure!(
            status.success(),
            "the browser closed as soon as it started ({status}). On Linux it may need its sandbox allowed, or set JOBSHELL_CHROME to a Chrome for Testing installed by your system."
        );
    }
    Ok(())
}

/// Read the newest run, if there is one.
pub fn read_latest(dir: &Path) -> Result<Option<AgentRunView>> {
    let Some(path) = latest_run(dir)? else {
        return Ok(None);
    };
    let raw = std::fs::read_to_string(&path).with_context(|| format!("reading {}", path.display()))?;
    let view = project_run(&raw, &path.display().to_string())?;
    Ok(Some(view))
}

#[cfg(test)]
mod tests {
    use super::*;

    const RUN: &str = r#"{
      "run_at": "2026-11-09T10:13:44.430Z",
      "queries": { "list": ["desktop app"], "source": "fallback", "reason": null },
      "sources": [{ "source": "remoteok", "policy": "allowed", "url": "https://remoteok.com/api", "pages": 1, "status": 200, "postings": 99, "challenge": null, "ms": 1170, "skipped": null }],
      "funnel": { "fetched": 538, "kept": 114, "dropped": { "stale": 335, "remote_mode": 87, "language": 2 }, "unknown_date": 0, "unknown_language": 0, "unknown_remote": 0 },
      "scoring": { "threshold": 0.9, "judged": 114, "budget": 120, "above_threshold": 1, "below_threshold": 113, "input_tokens": 17100, "ms": 2400 },
      "selected": [
        { "key": "remoteok:1", "title": "Fullstack Engineer", "company": "Acme", "url": "https://example.test/1", "source": "remoteok", "probability": 0.93, "verdict": "yes_with_gap", "stack_stance": "not_specified", "gaps": ["stack"] }
      ],
      "overflow": []
    }"#;

    #[test]
    fn a_portfolio_check_answers_or_refuses_and_never_invents_a_verdict() {
        // Exit 0 and 1 both carry the JSON verdict: an answering link, or one that does not answer.
        assert!(interpret_portfolio_check(Some(0), r#"{"reachable":true,"status":200,"text":"x"}"#, "").is_ok());
        assert!(interpret_portfolio_check(Some(1), r#"{"reachable":false,"status":404,"text":""}"#, "").is_ok());
        // Exit 2 is a refusal whose reason the CLI printed; anything else is an error.
        let refused = interpret_portfolio_check(Some(2), "", "the portfolio link must be a public https address");
        assert!(refused.unwrap_err().to_string().contains("public https address"));
        assert!(interpret_portfolio_check(None, "", "").is_err());
    }

    #[test]
    fn a_run_is_projected_into_what_the_window_shows() {
        let view = project_run(RUN, "/tmp/run-1.json").expect("project");

        assert_eq!(view.evidence_path, "/tmp/run-1.json");
        assert_eq!(view.summary.run_at, "2026-11-09T10:13:44.430Z");
        assert_eq!(view.summary.fetched, 538);
        assert_eq!(view.summary.kept, 114);
        assert_eq!(view.summary.judged, 114);
        assert_eq!(view.summary.budget, 120, "the window can say what the ceiling was");
        assert_eq!(view.summary.threshold, 0.9, "the window shows the threshold the run used");
        assert_eq!(view.summary.input_tokens, 17100);
        assert_eq!(view.summary.selected.len(), 1);

        let first = &view.summary.selected[0];
        assert_eq!(first.key, "remoteok:1");
        assert_eq!(first.title, "Fullstack Engineer");
        assert_eq!(first.company.as_deref(), Some("Acme"));
        assert_eq!(first.probability, 0.93);
        assert_eq!(first.verdict, "yes_with_gap");
        assert_eq!(first.gaps, vec!["stack".to_string()]);
    }

    #[test]
    fn dropped_reasons_come_back_biggest_first() {
        let view = project_run(RUN, "/tmp/run-1.json").expect("project");
        let reasons: Vec<&str> = view.summary.dropped.iter().map(|drop| drop.reason.as_str()).collect();
        assert_eq!(reasons, vec!["stale", "remote_mode", "language"]);
        assert_eq!(view.summary.dropped[0].count, 335);
    }

    #[test]
    fn a_quiet_day_projects_an_empty_selection() {
        let quiet = RUN.replace(r#""selected": [
        { "key": "remoteok:1", "title": "Fullstack Engineer", "company": "Acme", "url": "https://example.test/1", "source": "remoteok", "probability": 0.93, "verdict": "yes_with_gap", "stack_stance": "not_specified", "gaps": ["stack"] }
      ]"#, r#""selected": []"#);
        let view = project_run(&quiet, "/tmp/run-2.json").expect("project");
        assert!(view.summary.selected.is_empty());
        assert_eq!(view.summary.fetched, 538);
    }

    #[test]
    fn a_posting_without_a_url_is_skipped_instead_of_breaking_the_list() {
        let broken = RUN.replace(r#""url": "https://example.test/1""#, r#""url": """#);
        let view = project_run(&broken, "/tmp/run-3.json").expect("project");
        assert!(view.summary.selected.is_empty(), "an entry that cannot be opened is not shown");
    }

    #[test]
    fn an_invalid_file_is_an_error_not_a_silent_empty_list() {
        assert!(project_run("not json", "/tmp/x.json").is_err());
        assert!(project_run("[]", "/tmp/x.json").is_err());
    }

    #[test]
    fn a_dry_run_carries_the_profile_and_the_flag() {
        let args = run_args(Path::new("/tmp/p.json"), true);
        assert_eq!(args, vec!["src/cli.ts", "--profile", "/tmp/p.json", "--dry-run"]);
    }

    #[test]
    fn a_real_run_does_not_carry_the_flag() {
        let args = run_args(Path::new("/tmp/p.json"), false);
        assert_eq!(args, vec!["src/cli.ts", "--profile", "/tmp/p.json"]);
    }

    #[test]
    fn the_starter_profile_is_written_once_and_never_overwritten() {
        let dir = std::env::temp_dir().join(format!("jobshell-profile-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("profile.json");

        assert!(ensure_profile(&path).expect("first write"), "the first call creates it");
        assert!(std::fs::read_to_string(&path).expect("read").contains("capabilities"));

        std::fs::write(&path, "{\"headline\":\"mine\"}").expect("edit");
        assert!(!ensure_profile(&path).expect("second call"), "an edited profile is left alone");
        assert!(std::fs::read_to_string(&path).expect("read").contains("mine"));

        std::fs::remove_dir_all(&dir).expect("cleanup");
    }

    #[test]
    fn the_agent_directory_points_at_the_package() {
        let dir = agent_dir();
        assert!(dir.join("src/cli.ts").exists(), "expected the agent package at {}", dir.display());
    }

    #[test]
    fn the_browser_starts_with_its_own_profile_and_the_extension() {
        let args = chrome_args(Path::new("/tmp/profile"), Path::new("/tmp/ext"));
        assert_eq!(
            args,
            vec![
                "--user-data-dir=/tmp/profile",
                "--load-extension=/tmp/ext",
                "--no-first-run",
                "--no-default-browser-check",
            ]
        );
    }

    #[test]
    fn the_browser_profile_lives_under_the_app_data_directory() {
        let dir = browser_profile_dir();
        assert!(dir.ends_with("browser-profile"), "unexpected profile dir {}", dir.display());
        assert!(extension_dir().join("manifest.json").exists(), "the extension ships with the agent");
    }

    #[test]
    fn the_newest_run_wins_and_a_missing_directory_is_not_an_error() {
        let dir = std::env::temp_dir().join(format!("jobshell-evidence-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        assert!(latest_run(&dir).expect("missing dir").is_none(), "no directory yet is an empty answer");

        std::fs::create_dir_all(&dir).expect("create");
        std::fs::write(dir.join("run-2026-11-08T10-00-00-000Z.json"), "{}").expect("write");
        std::fs::write(dir.join("run-2026-11-09T10-00-00-000Z.json"), "{}").expect("write");
        std::fs::write(dir.join("seen.json"), "[]").expect("write");

        let newest = latest_run(&dir).expect("latest").expect("one file");
        assert_eq!(
            newest.file_name().unwrap().to_string_lossy(),
            "run-2026-11-09T10-00-00-000Z.json"
        );

        std::fs::remove_dir_all(&dir).expect("cleanup");
    }
}

#[cfg(test)]
mod search_profile_tests {
    use super::*;

    #[test]
    fn a_search_profile_lives_in_the_searches_folder_under_its_id() {
        let path = search_profile_path("9f2c1a7b3d4e5f60").expect("a plain id is accepted");
        assert!(path.ends_with("searches/9f2c1a7b3d4e5f60.json"), "got {}", path.display());
    }

    #[test]
    fn an_id_that_could_leave_the_folder_is_refused() {
        assert!(search_profile_path("../profile").is_err(), "a parent path is refused");
        assert!(search_profile_path("a/b").is_err(), "a separator is refused");
        assert!(search_profile_path("").is_err(), "an empty id is refused");
    }
}

#[cfg(test)]
mod cv_extract_tests {
    use super::*;

    #[test]
    fn the_extractor_is_the_cli_entry_with_the_document_kind() {
        assert_eq!(
            extract_cv_args("portfolio").expect("portfolio"),
            ["src/extract-cv-cli.ts", "--kind", "portfolio"]
        );
        assert_eq!(extract_cv_args("cv").expect("cv")[2], "cv");
    }

    #[test]
    fn a_document_kind_other_than_cv_or_portfolio_is_refused() {
        assert!(extract_cv_args("resume").is_err(), "the kind is one of two values");
    }

    #[test]
    fn a_proposal_and_a_fallback_are_both_handed_back_as_the_json_verdict() {
        let proposal = r#"{"source":"model","reason":null,"fields":{}}"#;
        assert_eq!(interpret_extract(Some(0), proposal, "").expect("proposal"), proposal);
        let fallback = r#"{"source":"fallback","reason":"provider answered 401","fields":{}}"#;
        assert_eq!(interpret_extract(Some(1), fallback, "").expect("fallback"), fallback);
    }

    #[test]
    fn a_refusal_is_an_error_carrying_the_cli_reason() {
        let error = interpret_extract(Some(2), "", "no Anthropic key is stored\n").expect_err("refused");
        assert!(error.to_string().contains("no Anthropic key is stored"));
    }

    #[test]
    fn a_killed_or_unexpected_exit_is_an_error_not_a_success() {
        assert!(interpret_extract(None, "{}", "").is_err(), "no status is not success");
        assert!(interpret_extract(Some(99), "{}", "").is_err(), "an unknown code is not success");
    }
}

#[cfg(test)]
mod validate_profile_tests {
    use super::*;

    #[test]
    fn a_valid_profile_is_accepted() {
        assert!(interpret_validation(Some(0), r#"{"ok":true}"#).is_ok());
    }

    #[test]
    fn an_invalid_profile_returns_the_validators_reason() {
        let error = interpret_validation(Some(1), r#"{"ok":false,"error":"headline must be a non-empty string"}"#)
            .expect_err("invalid");
        assert_eq!(error.to_string(), "headline must be a non-empty string");
    }

    #[test]
    fn an_unreadable_verdict_is_an_error_not_a_pass() {
        assert!(interpret_validation(Some(0), "not json").is_err());
        assert!(interpret_validation(None, "").is_err());
    }
}

/// The report request for one selected posting: its own fields from the run's evidence, plus the
/// CV from the profile. Refused with a fixed message when the posting is not in the run.
pub fn report_request_for(evidence_raw: &str, key: &str, cv: &str, candidate: &Value) -> Result<String> {
    let parsed: Value = serde_json::from_str(evidence_raw).context("the evidence file is not valid JSON")?;
    let selected = parsed
        .get("selected")
        .and_then(Value::as_array)
        .context("the latest run has no selected postings")?;
    let posting = selected
        .iter()
        .find(|item| item.get("key").and_then(Value::as_str) == Some(key))
        .context("that posting is not in the latest run")?;

    let gaps: Vec<String> = posting
        .get("gaps")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(|item| item.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    let request = serde_json::json!({
        "posting": {
            "title": text(posting.get("title")).unwrap_or_default(),
            "company": text(posting.get("company")),
            "url": text(posting.get("url")).unwrap_or_default(),
            "description": text(posting.get("description")),
        },
        "cv": cv,
        "verdict": text(posting.get("verdict")).unwrap_or_else(|| "unknown".to_string()),
        "gaps": gaps,
        "candidate": candidate,
    });
    Ok(request.to_string())
}

/// Run the report CLI on one request. Exit 0 (model) and 1 (fallback) both return the JSON line,
/// which carries the reason on a fallback; exit 2 is a refusal whose reason the CLI printed.
pub fn run_report(request_json: &str, env: &[(String, String)]) -> Result<String> {
    let (code, stdout, stderr) = pipe_to_agent_script(&["src/report-cli.ts".to_string()], request_json, env)?;
    match code {
        Some(0) | Some(1) => Ok(stdout),
        Some(2) => {
            let reason = stderr.trim();
            anyhow::bail!("{}", if reason.is_empty() { "the report could not be written" } else { reason })
        }
        _ => anyhow::bail!("the report did not finish"),
    }
}

#[cfg(test)]
mod report_request_tests {
    use super::report_request_for;
    use serde_json::Value;

    const EVIDENCE: &str = r#"{
        "selected": [{
            "key": "remoteok:1", "title": "Senior Rust Engineer", "company": "Acme",
            "url": "https://example.test/1", "source": "remoteok", "description": "We build apps.",
            "probability": 0.95, "verdict": "yes", "stack_stance": "preferred", "gaps": ["on-site"]
        }]
    }"#;

    #[test]
    fn a_selected_posting_becomes_a_report_request_with_its_cv() {
        let raw = report_request_for(EVIDENCE, "remoteok:1", "Twelve years with Rust.", &Value::Null).unwrap();
        let value: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(value["posting"]["title"], "Senior Rust Engineer");
        assert_eq!(value["posting"]["description"], "We build apps.");
        assert_eq!(value["cv"], "Twelve years with Rust.");
        assert_eq!(value["verdict"], "yes");
        assert_eq!(value["gaps"][0], "on-site");
    }

    #[test]
    fn a_posting_missing_from_the_run_is_refused_with_a_fixed_message() {
        let error = report_request_for(EVIDENCE, "remoteok:9", "cv", &Value::Null).unwrap_err();
        assert_eq!(error.to_string(), "that posting is not in the latest run");
    }

    #[test]
    fn an_absent_description_is_null_not_an_empty_string() {
        let raw = r#"{"selected":[{"key":"k:1","title":"T","url":"u","verdict":"yes"}]}"#;
        let value: Value = serde_json::from_str(&report_request_for(raw, "k:1", "cv", &Value::Null).unwrap()).unwrap();
        assert!(value["posting"]["description"].is_null());
    }
}

/// Where the tailored CV PDF of one posting is written: inside the evidence folder, with a file
/// name made only of letters, digits, dash and underscore, so no key can name another path.
pub fn cv_pdf_path(key: &str) -> PathBuf {
    evidence_dir().join("cv").join(format!("{}.pdf", safe_file_stem(key)))
}

/// The file name a key becomes: letters, digits, dash and underscore only.
fn safe_file_stem(key: &str) -> String {
    key.chars()
        .map(|character| if character.is_ascii_alphanumeric() || character == '-' || character == '_' { character } else { '_' })
        .collect()
}

/// Where the user's copy of one tailored CV goes: the Downloads folder, named after the posting.
pub fn download_path(key: &str, downloads: &Path) -> PathBuf {
    downloads.join(format!("cv-su-misura-{}.pdf", safe_file_stem(key)))
}

/// A link the window may open in the browser: http or https, with no spaces or control characters.
pub fn is_web_address(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://"))
        && url.len() > "https://".len()
        && url.chars().all(|character| !character.is_whitespace() && !character.is_control())
}

/// Open a web address in the system's browser. The address is passed as one argument, never
/// through a shell, and only after `is_web_address` accepts it.
pub fn open_in_browser(url: &str) -> Result<()> {
    anyhow::ensure!(is_web_address(url), "only http and https addresses can be opened");
    let status = if cfg!(target_os = "macos") {
        Command::new("open").arg(url).status()
    } else if cfg!(target_os = "windows") {
        Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).status()
    } else {
        Command::new("xdg-open").arg(url).status()
    }
    .context("starting the browser")?;
    anyhow::ensure!(status.success(), "the browser did not open the address");
    Ok(())
}

/// Copy a tailored CV PDF into Downloads. An earlier copy is never overwritten: the new one gets
/// a number after its name, so every version the user downloaded stays where it is.
pub fn copy_cv_to_downloads(source: &Path, downloads: &Path, key: &str) -> Result<PathBuf> {
    std::fs::create_dir_all(downloads).context("creating the Downloads folder")?;
    let first = download_path(key, downloads);
    let stem = first.file_stem().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
    let mut target = first.clone();
    let mut number = 2;
    while target.exists() {
        target = downloads.join(format!("{stem}-{number}.pdf"));
        number += 1;
    }
    std::fs::copy(source, &target).context("copying the tailored CV")?;
    Ok(target)
}

/// The wizard's facts about the candidate, read from the saved profile. A missing fact stays
/// missing (null or an empty list): nothing is made up, and the CV text is not repeated here.
pub fn candidate_from_profile(profile: &Value) -> Value {
    let text_of = |name: &str| profile.get(name).and_then(Value::as_str).map(str::to_string);
    let list_of = |name: &str| -> Vec<String> {
        profile
            .get(name)
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(|item| item.as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    };
    serde_json::json!({
        "headline": text_of("headline"),
        "capabilities": list_of("capabilities"),
        "seniority": text_of("seniority"),
        "years_experience": profile.get("years_experience").and_then(Value::as_u64),
        "languages": list_of("languages"),
        "portfolio": text_of("portfolio"),
    })
}

/// Run the tailored-CV CLI on one request, writing the PDF to `pdf`. Exit 0 and 1 return the JSON
/// line; exit 2 is a refusal whose reason the CLI printed.
pub fn run_tailor(request_json: &str, pdf: &Path, env: &[(String, String)]) -> Result<String> {
    let script = vec!["src/tailor-cli.ts".to_string(), "--pdf".to_string(), pdf.display().to_string()];
    let (code, stdout, stderr) = pipe_to_agent_script(&script, request_json, env)?;
    match code {
        Some(0) | Some(1) => Ok(stdout),
        Some(2) => {
            let reason = stderr.trim();
            anyhow::bail!("{}", if reason.is_empty() { "the tailored CV could not be written" } else { reason })
        }
        _ => anyhow::bail!("the tailored CV did not finish"),
    }
}

#[cfg(test)]
mod tailor_path_tests {
    use super::cv_pdf_path;

    #[test]
    fn a_key_becomes_a_pdf_name_inside_the_evidence_folder() {
        let path = cv_pdf_path("remoteok:1");
        assert!(path.ends_with("cv/remoteok_1.pdf"), "got {}", path.display());
    }

    #[test]
    fn a_key_with_path_parts_cannot_leave_the_folder() {
        let path = cv_pdf_path("../../etc/passwd");
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        assert!(!name.contains('/') && !name.contains(".."), "got {name}");
        assert!(path.parent().unwrap().ends_with("cv"));
    }
}

#[cfg(test)]
mod progress_tests {
    use super::*;

    #[test]
    fn a_progress_line_yields_its_message() {
        assert_eq!(progress_message("jobshell-progress: scoring 1/2"), Some("scoring 1/2".to_string()));
    }

    #[test]
    fn other_stderr_lines_are_not_progress() {
        assert_eq!(progress_message("jobshell: the match threshold is invalid"), None);
        assert_eq!(progress_message("  jobshell-progress: indented"), None);
    }
}

#[cfg(test)]
mod download_tests {
    use super::*;

    #[test]
    fn the_download_is_named_after_the_posting_inside_downloads() {
        assert_eq!(
            download_path("k:1", Path::new("/Users/someone/Downloads")),
            PathBuf::from("/Users/someone/Downloads/cv-su-misura-k_1.pdf")
        );
    }
}

#[cfg(test)]
mod candidate_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_candidate_facts_come_from_the_profile_and_nothing_else() {
        let profile = json!({
            "headline": "Backend developer",
            "capabilities": ["Rust", "Tauri"],
            "seniority": "senior",
            "years_experience": 12,
            "languages": ["it", "en"],
            "portfolio": "https://portfolio.example.test/mario",
            "cv": "the CV text stays in its own field"
        });
        let candidate = candidate_from_profile(&profile);
        assert_eq!(candidate["headline"], "Backend developer");
        assert_eq!(candidate["years_experience"], 12);
        assert_eq!(candidate["capabilities"], json!(["Rust", "Tauri"]));
        assert_eq!(candidate["portfolio"], "https://portfolio.example.test/mario");
        assert!(candidate.get("cv").is_none());
    }

    #[test]
    fn a_missing_fact_is_null_or_empty_never_made_up() {
        let candidate = candidate_from_profile(&json!({}));
        assert!(candidate["headline"].is_null());
        assert_eq!(candidate["capabilities"], json!([]));
        assert!(candidate["years_experience"].is_null());
    }
}

#[cfg(test)]
mod copy_tests {
    use super::*;

    #[test]
    fn a_copy_lands_in_downloads_and_never_overwrites_an_earlier_one() {
        let base = std::env::temp_dir().join(format!("jobshell-copy-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let source = base.join("source.pdf");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(&source, b"%PDF-1.4 first").unwrap();
        let downloads = base.join("Downloads");

        let first = copy_cv_to_downloads(&source, &downloads, "k:1").unwrap();
        assert_eq!(first, downloads.join("cv-su-misura-k_1.pdf"));
        std::fs::write(&source, b"%PDF-1.4 second").unwrap();
        let second = copy_cv_to_downloads(&source, &downloads, "k:1").unwrap();
        assert_eq!(second, downloads.join("cv-su-misura-k_1-2.pdf"));

        assert_eq!(std::fs::read(&first).unwrap(), b"%PDF-1.4 first");
        assert_eq!(std::fs::read(&second).unwrap(), b"%PDF-1.4 second");
        let _ = std::fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod open_tests {
    use super::*;

    #[test]
    fn only_plain_web_addresses_are_opened() {
        assert!(is_web_address("https://example.test/jobs/1"));
        assert!(is_web_address("http://example.test/a?b=c"));
        assert!(!is_web_address("file:///etc/passwd"));
        assert!(!is_web_address("javascript:alert(1)"));
        assert!(!is_web_address("https://example.test/a b"));
        assert!(!is_web_address("https://example.test/\n"));
        assert!(!is_web_address(""));
    }
}

#[cfg(test)]
mod active_profile_tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let base = std::env::temp_dir().join(format!("jobshell-active-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        base
    }

    #[test]
    fn the_saved_identity_replaces_the_starter_profile_the_run_reads() {
        let base = scratch("replace");
        let path = base.join("evidence").join("profile.json");
        ensure_profile(&path).unwrap();
        write_active_profile(&path, r#"{"headline":"Laravel developer","capabilities":["Laravel"]}"#).unwrap();
        let written: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(written["headline"], "Laravel developer");
        let leftovers: Vec<_> = std::fs::read_dir(path.parent().unwrap()).unwrap().filter_map(|entry| entry.ok()).filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp")).collect();
        assert!(leftovers.is_empty(), "no temporary file is left behind");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn the_file_the_identity_replaces_is_kept_once_beside_it() {
        let base = scratch("backup");
        let path = base.join("profile.json");
        std::fs::write(&path, r#"{"headline":"hand edited"}"#).unwrap();
        write_active_profile(&path, r#"{"headline":"from the wizard"}"#).unwrap();
        let kept = std::fs::read_to_string(path.with_extension("json.bak")).unwrap();
        assert!(kept.contains("hand edited"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_payload_that_is_not_a_json_object_never_touches_the_profile() {
        let base = scratch("refuse");
        let path = base.join("profile.json");
        std::fs::write(&path, r#"{"headline":"kept"}"#).unwrap();
        assert!(write_active_profile(&path, "[1,2]").is_err());
        assert!(write_active_profile(&path, "not json").is_err());
        let kept: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(kept["headline"], "kept");
        let _ = std::fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod lead_tests {
    use super::*;

    #[test]
    fn a_lead_run_launches_the_lead_script_with_the_profile_and_only_a_dry_run_adds_the_flag() {
        let profile = Path::new("/tmp/profile.json");
        assert_eq!(lead_run_args(profile, false, None), vec!["src/leads/cli.ts", "--profile", "/tmp/profile.json"]);
        assert_eq!(lead_run_args(profile, true, None), vec!["src/leads/cli.ts", "--profile", "/tmp/profile.json", "--dry-run"]);
        assert_eq!(
            lead_run_args(profile, false, Some(Path::new("/tmp/prefs.json"))),
            vec!["src/leads/cli.ts", "--profile", "/tmp/profile.json", "--preferences", "/tmp/prefs.json"],
            "the weights travel as a file path, never as text on the command line"
        );
    }

    #[test]
    fn the_run_summary_points_only_at_a_lead_document_inside_the_evidence_folder() {
        let dir = evidence_dir();
        let inside = dir.join("lead-run-2026-11-24T10-00-00-000Z.json");
        let line = |path: &Path| format!("jobshell-progress: x\n{{\"path\":{},\"qualified\":2}}\n", serde_json::to_string(&path.display().to_string()).unwrap());
        assert_eq!(lead_document_path(&line(&inside)).unwrap(), inside);
        assert!(lead_document_path(&line(Path::new("/etc/passwd"))).is_err(), "a path outside is refused");
        assert!(lead_document_path(&line(&dir.join("profile.json"))).is_err(), "another file in the folder is refused");
        assert!(lead_document_path(&line(&dir.join("../lead-run-x.json"))).is_err(), "a parent segment is refused");
        assert!(lead_document_path("not json").is_err());
        assert!(lead_document_path("").is_err());
    }

    #[test]
    fn an_import_travels_as_json_on_stdin_never_in_the_arguments() {
        let request: Value = serde_json::from_str(&import_request_json(Some("a post \"quoted\""), Some("https://x.test/p"))).unwrap();
        assert_eq!(request["text"], "a post \"quoted\"");
        assert_eq!(request["url"], "https://x.test/p");
        let empty: Value = serde_json::from_str(&import_request_json(None, None)).unwrap();
        assert!(empty["text"].is_null() && empty["url"].is_null());
        assert_eq!(import_args(), vec!["src/leads/import-cli.ts"]);
    }

    #[test]
    fn an_import_that_works_returns_its_summary_and_a_refusal_returns_its_reason() {
        assert_eq!(interpret_import(Some(0), "{\"id\":\"a\"}\n", "").unwrap(), "{\"id\":\"a\"}");
        let refused = interpret_import(Some(2), "", "facebook.com needs a login\n").unwrap_err().to_string();
        assert_eq!(refused, "facebook.com needs a login");
        assert!(interpret_import(Some(2), "", "").is_err());
        assert!(interpret_import(None, "", "").is_err());
        assert!(interpret_import(Some(1), "x", "").is_err());
    }
}

#[cfg(test)]
mod strategy_tests {
    use super::*;

    #[test]
    fn the_strategy_command_names_the_profile_and_only_get_and_set_exist() {
        let profile = Path::new("/tmp/p.json");
        assert_eq!(strategy_args("get", profile).unwrap(), vec!["src/leads/strategy-cli.ts", "get", "--profile", "/tmp/p.json"]);
        assert_eq!(strategy_args("set", profile).unwrap()[1], "set");
        assert!(strategy_args("delete", profile).is_err());
        assert!(strategy_args("get --profile /etc/passwd", profile).is_err());
    }

    #[test]
    fn a_strategy_answer_is_the_json_it_printed_and_a_refusal_is_its_reason() {
        assert_eq!(interpret_exit(Some(0), "{\"threshold\":60}\n", "", "strategy change").unwrap(), "{\"threshold\":60}");
        let refused = interpret_exit(Some(2), "", "leads strategy: threshold is invalid\n", "strategy change").unwrap_err().to_string();
        assert_eq!(refused, "leads strategy: threshold is invalid");
        assert_eq!(interpret_exit(Some(2), "", "", "strategy change").unwrap_err().to_string(), "the strategy change was refused");
        assert_eq!(interpret_exit(Some(9), "", "", "strategy change").unwrap_err().to_string(), "the strategy change did not finish");
    }
}

#[cfg(test)]
mod program_tests {
    use super::*;

    #[test]
    fn the_usual_places_are_searched_and_every_nvm_version_with_them() {
        let dirs = program_dirs(Path::new("/home/u"), "/usr/bin:/bin", &["v22.1.0".to_string(), "v24.0.0".to_string()], false);
        for expected in ["/usr/bin", "/home/u/.local/bin", "/home/u/.bun/bin", "/opt/homebrew/bin", "/home/u/.nvm/versions/node/v24.0.0/bin"] {
            assert!(dirs.contains(&PathBuf::from(expected)), "{expected}");
        }
    }

    #[test]
    fn a_program_is_found_when_one_of_the_places_holds_it() {
        let dirs = program_dirs(Path::new("/home/u"), "", &[], false);
        let found = installed_programs(&dirs, &|path| path == Path::new("/home/u/.local/bin/claude") || path == Path::new("/opt/homebrew/bin/codex"), false);
        assert_eq!(found, vec![
            ("claude".to_string(), true), ("codex".to_string(), true), ("gemini".to_string(), false), ("opencode".to_string(), false),
        ]);
    }

    #[test]
    fn the_dedicated_browser_is_asked_for_in_the_folder_the_app_owns() {
        assert_eq!(super::browser_args(Path::new("/data/browser")), vec!["src/browser-cli.ts", "--dir", "/data/browser"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_browser_that_dies_at_once_is_an_error_and_a_living_one_is_not() {
        let wait = Duration::from_millis(300);
        let mut dead = Command::new("false").spawn().expect("false");
        assert!(super::ensure_still_running(&mut dead, wait).is_err());
        let mut handed_over = Command::new("true").spawn().expect("true");
        assert!(super::ensure_still_running(&mut handed_over, wait).is_ok());
        let mut alive = Command::new("sleep").arg("5").spawn().expect("sleep");
        assert!(super::ensure_still_running(&mut alive, wait).is_ok());
        let _ = alive.kill();
        let _ = alive.wait();
    }

    #[test]
    fn windows_finds_exe_and_cmd_programs_where_its_installers_put_them() {
        let home = Path::new("C:/Users/u");
        let dirs = program_dirs(home, "C:/tools;D:/bin", &[], true);
        for expected in ["C:/tools", "D:/bin", "C:/Users/u/.local/bin", "C:/Users/u/AppData/Roaming/npm"] {
            assert!(dirs.contains(&PathBuf::from(expected)), "{expected}");
        }
        let found = installed_programs(&dirs, &|path| path == Path::new("C:/tools/claude.exe") || path == Path::new("D:/bin/codex.cmd") || path == Path::new("D:/bin/gemini"), true);
        assert_eq!(found.iter().map(|(_, ok)| *ok).collect::<Vec<_>>(), vec![true, true, false, false]);
    }
}
