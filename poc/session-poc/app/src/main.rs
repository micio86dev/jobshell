//! Tauri 2 desktop shell for the Phase 0 spike.
//!
//! The shell is intentionally thin: every piece of behaviour lives in
//! `session_poc_core`, which the headless self-test exercises in separate
//! processes. What this binary proves is that the desktop stack builds, launches
//! and exposes those capabilities over Tauri commands.

// A released Windows build is a window, not a console program.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod agent;
mod key_check;
mod leads;
mod learning;
mod platform;
mod settings;
mod profile;
mod schedule;
mod ziprecruiter;

use leads::{lead_detail, lead_effort, lead_event, lead_forget, lead_list, lead_purge, lead_review, lead_runs};
use profile::{
    cv_extract, cv_read_pdf, draft_get, draft_save, portfolio_check, profile_validate, identity_get, identity_save, onboarding_complete, onboarding_status, search_create, search_duplicate,
    search_history, search_list, search_save, search_set_status,
};

use std::process::Child;
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result};
use serde::Serialize;
use session_poc_core::{complete_task, default_data_dir, enqueue_task, get_task, open_database, recover_interrupted, secrets};
use sqlx::{Pool, Sqlite};
use tauri::{Manager, State};

struct AppState {
    pool: Pool<Sqlite>,
}

/// The two processes the window owns while the user browses the sources that need a login.
#[derive(Default)]
struct Sources {
    bridge: Option<Child>,
    browser: Option<Child>,
}

fn stop_bridge(sources: &Mutex<Sources>) {
    if let Ok(mut held) = sources.lock() {
        if let Some(mut bridge) = held.bridge.take() {
            let _ = bridge.kill();
            let _ = bridge.wait();
        }
    }
}

fn stop_sources(sources: &Mutex<Sources>) {
    if let Ok(mut held) = sources.lock() {
        if let Some(mut bridge) = held.bridge.take() {
            let _ = bridge.kill();
        }
        if let Some(mut browser) = held.browser.take() {
            let _ = browser.kill();
        }
    }
}

#[derive(Serialize)]
struct TaskView {
    id: i64,
    kind: String,
    state: String,
    attempts: i64,
    result: Option<String>,
}

#[tauri::command]
async fn enqueue_probe(state: State<'_, Arc<AppState>>, kind: String) -> Result<i64, String> {
    enqueue_task(&state.pool, &kind, "{}").await.map_err(|error| error.to_string())
}

#[tauri::command]
async fn list_tasks(state: State<'_, Arc<AppState>>) -> Result<Vec<TaskView>, String> {
    let rows = sqlx::query_as::<_, (i64, String, String, i64, Option<String>)>(
        "SELECT id, kind, state, attempts, result FROM tasks ORDER BY id DESC LIMIT 50",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|error| error.to_string())?;
    Ok(rows
        .into_iter()
        .map(|(id, kind, state, attempts, result)| TaskView { id, kind, state, attempts, result })
        .collect())
}

#[tauri::command]
async fn recover_tasks(state: State<'_, Arc<AppState>>) -> Result<Vec<i64>, String> {
    recover_interrupted(&state.pool).await.map_err(|error| error.to_string())
}

#[tauri::command]
async fn finish_task(state: State<'_, Arc<AppState>>, id: i64, result: String) -> Result<String, String> {
    // Always through the core, so a completion from the UI leaves the same audit
    // row as one from the scheduler.
    complete_task(&state.pool, id, &result)
        .await
        .map_err(|error| error.to_string())?;
    Ok("done".to_string())
}

/// Begin one execution of a task, counting an attempt.
///
/// Accepts a `queued` task (first attempt) and an `interrupted` one (the next
/// attempt after a crash), so this is the command that makes `attempts` and the
/// `running` state reachable from the UI at all.
#[tauri::command]
async fn start_task(state: State<'_, Arc<AppState>>, id: i64) -> Result<String, String> {
    session_poc_core::start_task(&state.pool, id)
        .await
        .map_err(|error| error.to_string())?;
    Ok("running".to_string())
}

/// Record a terminal failure for a running task, with the reason as its result.
#[tauri::command]
async fn fail_task(
    state: State<'_, Arc<AppState>>,
    id: i64,
    reason: String,
) -> Result<String, String> {
    session_poc_core::fail_task(&state.pool, id, &reason)
        .await
        .map_err(|error| error.to_string())?;
    Ok("failed".to_string())
}

/// The accounts the settings view can hold a key for.
const KEY_ACCOUNTS: [&str; 5] = ["typesafe", "anthropic", "openai", "gemini", "qwen"];

/// Store an API key in the OS keyring.
///
/// The desktop app writes it natively, through the `keyring` crate, so the secret never
/// touches a file and never appears in a process argument list — the two things `AGENTS.md`
/// forbids. The agent reads it back through the same keychain.
#[tauri::command]
fn agent_save_key(account: String, value: String, sources: State<'_, Arc<Mutex<Sources>>>) -> Result<(), String> {
    if !KEY_ACCOUNTS.contains(&account.as_str()) {
        return Err(format!("unknown key account: {account}"));
    }
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("the key is empty".to_string());
    }
    secrets::store_secret(&account, trimmed).map_err(|error| error.to_string())?;
    // Outside macOS the bridge holds the keys it started with: stop it, the next open starts it again.
    if !cfg!(target_os = "macos") {
        stop_bridge(&sources);
    }
    Ok(())
}

/// Tell the window one step of a run has happened. A failed emit only loses a progress line.
fn emit_agent_progress(app: &tauri::AppHandle, message: &str) {
    use tauri::Emitter;
    let _ = app.emit("agent-progress", message);
}

/// Run the agent from the window. `dry_run` fetches and filters without buying a judgment.
#[tauri::command]
async fn agent_run(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    dry_run: bool,
) -> Result<String, String> {
    // The identity the user saved in the wizard is the profile a run reads.
    if agent::profile_is_app_owned() {
        if let Some(identity) = session_poc_core::profile_store::current_identity(&state.pool)
            .await
            .map_err(|error| error.to_string())?
        {
            agent::write_active_profile(&agent::profile_path(), &identity.payload)
                .map_err(|error| error.to_string())?;
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        agent::run_once(dry_run, &|message| emit_agent_progress(&app, message))
    })
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Run the agent on one saved search. Only an active search runs: a paused or deleted one
/// is refused before anything is written or launched.
#[tauri::command]
async fn agent_run_search(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    dry_run: bool,
) -> Result<String, String> {
    let listed = profile::search_list_active(&state.pool, &id).await?;
    let payload = listed.ok_or_else(|| "this search is paused or deleted, so it does not run".to_string())?;
    tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<String> {
        let path = agent::write_search_profile(&id, &payload)?;
        agent::run_with_profile(&path, dry_run, &|message| emit_agent_progress(&app, message))
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

/// One lead search: the saved identity becomes the profile, the pipeline runs, and its document is
/// stored. Shared by the button and the schedule, which hold the same lock. Returns the summary the
/// pipeline printed, with what the store kept added to it.
async fn run_lead_job(
    app: tauri::AppHandle,
    pool: &Pool<Sqlite>,
    dry_run: bool,
) -> Result<(serde_json::Value, session_poc_core::lead_store::IngestSummary), String> {
    ensure_active_profile(pool).await?;
    let profile = agent::profile_path();
    // The user's own decisions weigh in only when they turned that on, and only when some source has
    // enough of them; otherwise the file is removed so a run never reads a stale one.
    let preferences = learning_preferences(pool).await?;
    let progress_app = app.clone();
    let stdout = tauri::async_runtime::spawn_blocking(move || {
        agent::run_leads(&profile, dry_run, preferences.as_deref(), &|message| emit_agent_progress(&progress_app, message))
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;

    let path = agent::lead_document_path(&stdout).map_err(|error| error.to_string())?;
    let document = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let stored = session_poc_core::lead_store::ingest_run(pool, &document)
        .await
        .map_err(|error| error.to_string())?;
    let mut summary: serde_json::Value = stdout
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .and_then(|line| serde_json::from_str(line).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    summary["stored_leads"] = stored.leads.into();
    summary["skipped_unevidenced"] = stored.skipped_unevidenced.into();
    summary["new_qualified"] = stored.new_qualified.into();
    Ok((summary, stored))
}

/// Run the lead pipeline from the window and store what it found. `dry_run` reads the sources and
/// applies the free filters and buys nothing. Only one search runs at a time.
#[tauri::command]
async fn lead_run(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    lock: State<'_, schedule::RunLock>,
    dry_run: bool,
) -> Result<String, String> {
    let _guard = lock.try_acquire().ok_or_else(|| "a search is already running".to_string())?;
    let (summary, _stored) = run_lead_job(app, &state.pool, dry_run).await?;
    Ok(summary.to_string())
}

fn learning_flag_path() -> std::path::PathBuf {
    settings_path().with_file_name("lead-learning.json")
}

fn preferences_path() -> std::path::PathBuf {
    agent::evidence_dir().join("lead-preferences.json")
}

/// The preferences file for this run, or none.
async fn learning_preferences(pool: &Pool<Sqlite>) -> Result<Option<std::path::PathBuf>, String> {
    let path = preferences_path();
    let enabled = learning::load(&learning_flag_path()).map_err(|error| error.to_string())?.enabled;
    let items = if enabled {
        let decisions = session_poc_core::lead_store::source_decisions(pool).await.map_err(|error| error.to_string())?;
        learning::learn(&decisions)
    } else {
        Vec::new()
    };
    let written = learning::write_preferences(&path, &items).map_err(|error| error.to_string())?;
    Ok(written.then_some(path))
}

/// What the user's decisions say about each source, and whether it is switched on. Every number shown
/// here is what a search would use; nothing else is stored.
#[tauri::command]
async fn lead_learning_get(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let enabled = learning::load(&learning_flag_path()).map_err(|error| error.to_string())?.enabled;
    let decisions = session_poc_core::lead_store::source_decisions(&state.pool).await.map_err(|error| error.to_string())?;
    Ok(serde_json::json!({ "enabled": enabled, "min_decided": learning::MIN_DECIDED, "sources": learning::learn(&decisions) }))
}

/// Turn the learning on or off. Off puts the order back to the score alone at the next search.
#[tauri::command]
fn lead_learning_set(enabled: bool) -> Result<(), String> {
    learning::save(&learning_flag_path(), &learning::Flag { enabled }).map_err(|error| error.to_string())
}

/// The automatic search: how often it runs, and when it last started.
#[tauri::command]
fn lead_schedule_get() -> Result<schedule::Schedule, String> {
    schedule::load(&schedule_path()).map_err(|error| error.to_string())
}

/// Change how often the automatic search runs. Zero turns it off.
#[tauri::command]
fn lead_schedule_set(every_hours: u32) -> Result<schedule::Schedule, String> {
    let current = schedule::load(&schedule_path()).map_err(|error| error.to_string())?;
    let next = schedule::with_hours(&current, every_hours, epoch_seconds());
    schedule::save(&schedule_path(), &next).map_err(|error| error.to_string())?;
    Ok(next)
}

fn schedule_path() -> std::path::PathBuf {
    settings_path().with_file_name("lead-schedule.json")
}

fn epoch_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// One look at the clock: start a search when the schedule says it is due and none is running, and
/// tell the user when it found someone new. The attempt is written before the search starts.
async fn scheduler_tick(app: &tauri::AppHandle, pool: &Pool<Sqlite>, lock: &schedule::RunLock) {
    use tauri_plugin_notification::NotificationExt;

    let Ok(mut current) = schedule::load(&schedule_path()) else { return };
    let now = epoch_seconds();
    if !schedule::due(&current, now) {
        return;
    }
    let Some(_guard) = lock.try_acquire() else { return };
    current.last_attempt = Some(now);
    if schedule::save(&schedule_path(), &current).is_err() {
        return;
    }
    match run_lead_job(app.clone(), pool, false).await {
        Ok((_summary, stored)) => {
            // The next search that works clears an earlier failure from the settings page.
            if current.last_error.is_some() {
                current.last_error = None;
                let _ = schedule::save(&schedule_path(), &current);
            }
            if stored.new_qualified > 0 {
                let body = format!("{} new client(s) to review", stored.new_qualified);
                // A refused permission only loses the banner: the leads are on the page.
                let _ = app.notification().builder().title("Jobshell").body(body).show();
            }
        }
        Err(reason) => {
            // A failed scheduled search leaves its reason where the user will look, not nowhere.
            current.last_error = Some(reason.chars().take(300).collect());
            let _ = schedule::save(&schedule_path(), &current);
        }
    }
}

/// Queue a pasted post or a public link for the next lead run. A link behind a login is refused
/// with the instruction to paste the text instead.
#[tauri::command]
async fn lead_import(text: Option<String>, url: Option<String>) -> Result<String, String> {
    let env = settings::load(&settings_path()).map_err(|error| error.to_string())?.agent_env();
    tauri::async_runtime::spawn_blocking(move || agent::run_import(text.as_deref(), url.as_deref(), &env))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Write the profile the agent reads from the identity the user saved, when the app owns that file. The
/// agent needs it for anything that follows the profile, not only for a search: without it the strategy
/// could not even be read on a fresh install, before the first search.
async fn ensure_active_profile(pool: &Pool<Sqlite>) -> Result<(), String> {
    if agent::profile_is_app_owned() {
        if let Some(identity) = session_poc_core::profile_store::current_identity(pool).await.map_err(|error| error.to_string())? {
            agent::write_active_profile(&agent::profile_path(), &identity.payload).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// The client-search strategy a run would use, as JSON.
#[tauri::command]
async fn lead_strategy_get(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    ensure_active_profile(&state.pool).await?;
    let env = settings::load(&settings_path()).map_err(|error| error.to_string())?.agent_env();
    tauri::async_runtime::spawn_blocking(move || agent::run_strategy(None, &env))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Change some fields of the strategy. The agent validates them and writes only what was set.
#[tauri::command]
async fn lead_strategy_set(state: State<'_, Arc<AppState>>, change: String) -> Result<String, String> {
    if change.len() > 8192 {
        return Err("the change is too long".to_string());
    }
    ensure_active_profile(&state.pool).await?;
    let env = settings::load(&settings_path()).map_err(|error| error.to_string())?.agent_env();
    tauri::async_runtime::spawn_blocking(move || agent::run_strategy(Some(&change), &env))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Connect ZipRecruiter: open the consent page, wait for the loopback redirect, exchange
/// the code and keep the token in the keyring.
///
/// `client_id` is the URL the maintainer publishes the metadata document at; ZipRecruiter
/// fetches it to identify this client, which is why the app needs no registered secret.
#[tauri::command]
async fn ziprecruiter_connect(client_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let pair = ziprecruiter::pkce().map_err(|error| error.to_string())?;
        let state = uuid_like().map_err(|error| error.to_string())?;
        let url = ziprecruiter::authorize_url(&client_id, &state, &pair.challenge);

        agent::open_in_browser(&url).map_err(|error| format!("non riesco ad aprire il browser: {error}"))?;

        let code = ziprecruiter::wait_for_callback(&state, std::time::Duration::from_secs(180))
            .map_err(|error| error.to_string())?;
        let token = ziprecruiter::exchange_code(&client_id, &code, &pair.verifier)
            .map_err(|error| error.to_string())?;

        // The keyring, not a file: this is the same rule the API keys follow.
        secrets::store_secret("ziprecruiter", &token.access_token)
            .map_err(|error| format!("token non salvato nel portachiavi: {error}"))?;
        // The refresh token is what makes the connection survive an hour, so it is kept too.
        if let Some(refresh) = token.refresh_token.as_deref() {
            secrets::store_secret("ziprecruiter-refresh", refresh)
                .map_err(|error| format!("refresh token non salvato: {error}"))?;
        }

        Ok(match token.expires_in {
            Some(seconds) => format!("ZipRecruiter collegato; il token scade in {seconds} secondi"),
            None => "ZipRecruiter collegato".to_string(),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Write the metadata document to publish, generated from the same code the client uses,
/// so the redirect in the file and the listener in the app cannot drift apart.
#[tauri::command]
async fn ziprecruiter_client_document(client_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let path = agent::evidence_dir().join("jobshell-client.json");
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("creo {}: {error}", parent.display()))?;
        }
        std::fs::write(&path, ziprecruiter::client_document(&client_id))
            .map_err(|error| format!("scrivo {}: {error}", path.display()))?;
        Ok(path.display().to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Fetch postings through ZipRecruiter's MCP server and leave them where the agent reads
/// them, so one judging path and one evidence format stay in place.
#[tauri::command]
async fn ziprecruiter_fetch(query: String, location: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let token = secrets::read_secret("ziprecruiter")
            .map_err(|error| error.to_string())?
            .ok_or("ZipRecruiter non è collegato: usa il pulsante Collega nelle impostazioni")?;

        // Every MCP session starts with initialize; the server answers with its capabilities.
        ziprecruiter::call_mcp(&token, &ziprecruiter::initialize_request(1))
            .map_err(|error| error.to_string())?;

        let answer = ziprecruiter::call_mcp(
            &token,
            &ziprecruiter::search_request(2, &query, location.as_deref()),
        )
        .map_err(|error| error.to_string())?;

        let postings = ziprecruiter::postings_from_response(&answer).map_err(|error| error.to_string())?;
        ziprecruiter::write_postings(&postings).map_err(|error| error.to_string())?;

        Ok(format!(
            "{} annunci ZipRecruiter salvati: il prossimo giro li giudica",
            postings.len()
        ))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// A random-enough state value for one authorization attempt.
fn uuid_like() -> anyhow::Result<String> {
    let mut bytes = [0u8; 16];
    ziprecruiter::random_bytes(&mut bytes)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Start the bridge if needed and open the dedicated browser with the extension loaded,
/// so the user never manages a profile, an extension or a token.
#[tauri::command]
async fn agent_open_sources(sources: State<'_, Arc<Mutex<Sources>>>) -> Result<String, String> {
    let held = Arc::clone(&sources);
    tauri::async_runtime::spawn_blocking(move || {
        // One opening at a time: a second click must not start a second download or bridge.
        static OPENING: Mutex<()> = Mutex::new(());
        let Ok(_opening) = OPENING.try_lock() else {
            return Err("sto già aprendo le fonti".to_string());
        };
        // The browser first: it may take minutes to download, and nothing is left running if it fails.
        let chrome = agent::chrome_path().map_err(|error| error.to_string())?;
        if let Some(child) = agent::start_bridge().map_err(|error| error.to_string())? {
            held.lock().map_err(|error| error.to_string())?.bridge = Some(child);
        }
        let open = held
            .lock()
            .map_err(|error| error.to_string())?
            .browser
            .as_mut()
            .is_some_and(|browser| matches!(browser.try_wait(), Ok(None)));
        if !open {
            let browser = agent::open_browser(&chrome).map_err(|error| error.to_string())?;
            held.lock().map_err(|error| error.to_string())?.browser = Some(browser);
        }
        Ok::<String, String>(format!(
            "bridge on 127.0.0.1:8787 · browser profile {}",
            agent::browser_profile_dir().display()
        ))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Close what the window started.
#[tauri::command]
fn agent_stop_sources(sources: State<'_, Arc<Mutex<Sources>>>) -> Result<(), String> {
    stop_sources(&sources);
    Ok(())
}

/// The sources and their switches, as the agent's source command prints them (JSON).
#[tauri::command]
async fn sources_list() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| agent::source_settings(&["list", "--json"]))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Switch a source on or off.
#[tauri::command]
async fn source_switch(id: String, enabled: bool) -> Result<String, String> {
    let action = if enabled { "enable" } else { "disable" };
    tauri::async_runtime::spawn_blocking(move || agent::source_settings(&[action, id.as_str()]))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Add or remove an employer on a board source.
#[tauri::command]
async fn source_employer(id: String, employer: String, add: bool) -> Result<String, String> {
    let action = if add { "add-tenant" } else { "remove-tenant" };
    tauri::async_runtime::spawn_blocking(move || agent::source_settings(&[action, id.as_str(), employer.as_str()]))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Which accounts have a key, without returning any of them.
#[tauri::command]
fn agent_key_status() -> Result<std::collections::BTreeMap<String, bool>, String> {
    let mut status = std::collections::BTreeMap::new();
    for account in KEY_ACCOUNTS {
        let present = secrets::read_secret(account).map_err(|error| error.to_string())?.is_some();
        status.insert(account.to_string(), present);
    }
    Ok(status)
}

/// Where the provider choice is saved. Names and an address only: keys stay in the keychain.
pub(crate) fn settings_path() -> std::path::PathBuf {
    default_data_dir("jobshell").join("provider-settings.json")
}

/// The provider and model the user chose in Settings.
#[tauri::command]
fn agent_get_settings() -> Result<settings::ProviderSettings, String> {
    settings::load(&settings_path()).map_err(|error| error.to_string())
}

/// Save the provider and model choice. A refused choice is not written.
#[tauri::command]
fn agent_save_settings(settings: settings::ProviderSettings) -> Result<(), String> {
    settings::save(&settings_path(), &settings).map_err(|error| error.to_string())
}

/// Which of the command-line programs of a subscription are installed on this computer.
#[tauri::command]
fn agent_cli_status() -> std::collections::HashMap<String, bool> {
    agent::cli_status().into_iter().collect()
}

/// The models a provider offers to the stored key. The key is read here and never returned.
#[tauri::command]
async fn agent_list_models(account: String) -> Result<Vec<String>, String> {
    if !KEY_ACCOUNTS.contains(&account.as_str()) {
        return Err(format!("unknown key account: {account}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let key = secrets::read_secret(&account)
            .map_err(|error| error.to_string())?
            .ok_or_else(|| format!("no {account} key is stored: add it first"))?;
        key_check::fetch_model_names(&account, key.trim())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Check the key stored for one account with its provider, without spending tokens.
#[tauri::command]
async fn agent_verify_key(account: String) -> Result<key_check::KeyCheckReport, String> {
    if !KEY_ACCOUNTS.contains(&account.as_str()) {
        return Err(format!("unknown key account: {account}"));
    }
    tauri::async_runtime::spawn_blocking(move || key_check::verify_stored_key(&account))
        .await
        .map_err(|error| error.to_string())?
}

/// The last job-agent run, projected for the results view. `None` means the agent has
/// never run in this profile: the window says so instead of showing an empty table.
#[tauri::command]
async fn agent_last_run() -> Result<Option<agent::AgentRunView>, String> {
    let dir = agent::evidence_dir();
    tauri::async_runtime::spawn_blocking(move || agent::read_latest(&dir))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// The A-to-G report for one selected posting of the latest run. The CV comes from the profile;
/// the model call runs in the agent's report CLI, with the provider the user chose in Settings.
#[tauri::command]
async fn agent_report(key: String) -> Result<String, String> {
    let env = settings::load(&settings_path())
        .map_err(|error| error.to_string())?
        .agent_env();
    tauri::async_runtime::spawn_blocking(move || {
        let request = selected_request(&key)?;
        agent::run_report(&request, &env)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

/// The tailored CV for one selected posting, with its PDF written in the evidence folder. The
/// CV is rewritten from the profile's CV and the posting; nothing is added that the CV lacks.
#[tauri::command]
async fn agent_tailored_cv(key: String) -> Result<String, String> {
    let env = settings::load(&settings_path())
        .map_err(|error| error.to_string())?
        .agent_env();
    tauri::async_runtime::spawn_blocking(move || {
        let request = selected_request(&key)?;
        let pdf = agent::cv_pdf_path(&key);
        if let Some(folder) = pdf.parent() {
            std::fs::create_dir_all(folder).context("creating the CV folder")?;
        }
        agent::run_tailor(&request, &pdf, &env)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

/// Open a posting's real page in the system browser, from the title in the window.
#[tauri::command]
async fn agent_open_posting(url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || agent::open_in_browser(&url))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Copy one tailored CV PDF into the user's Downloads folder and return where it landed.
#[tauri::command]
async fn agent_download_cv(key: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<String> {
        let downloads = platform::home_dir().context("the home folder is not set")?.join("Downloads");
        let target = agent::copy_cv_to_downloads(&agent::cv_pdf_path(&key), &downloads, &key)?;
        Ok(target.display().to_string())
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

/// The request for one selected posting of the latest run, with the CV from the profile.
fn selected_request(key: &str) -> anyhow::Result<String> {
    let dir = agent::evidence_dir();
    let run = agent::latest_run(&dir)?.context("no run yet: run a search first")?;
    let evidence = std::fs::read_to_string(&run).context("reading the latest run")?;
    let profile: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(agent::profile_path()).context("reading the profile")?,
    )
    .context("the profile is not valid JSON")?;
    let cv = profile.get("cv").and_then(serde_json::Value::as_str).unwrap_or_default();
    let candidate = agent::candidate_from_profile(&profile);
    agent::report_request_for(&evidence, key, cv, &candidate)
}

#[tauri::command]
fn keyring_probe(account: String) -> Result<bool, String> {
    secrets::store_secret(&account, "probe-value").map_err(|error| error.to_string())?;
    let value = secrets::read_secret(&account).map_err(|error| error.to_string())?;
    secrets::delete_secret(&account).map_err(|error| error.to_string())?;
    Ok(value.as_deref() == Some("probe-value"))
}

#[tauri::command]
async fn task_detail(state: State<'_, Arc<AppState>>, id: i64) -> Result<TaskView, String> {
    let task = get_task(&state.pool, id).await.map_err(|error| error.to_string())?;
    Ok(TaskView {
        id: task.id,
        kind: task.kind,
        state: task.state.as_str().to_string(),
        attempts: task.attempts,
        result: task.result,
    })
}

/// The data directory is created by `open_database`; logging it makes the spike
/// honest about where a candidate's local state lives.
fn tracing_hint(data_dir: &std::path::Path) {
    eprintln!("phase0 spike data directory: {}", data_dir.display());
}

fn main() {
    let data_dir = default_data_dir("jobshell");
    let pool = tauri::async_runtime::block_on(async { open_database(&data_dir.join("spike.sqlite")).await })
        .expect("open sqlite database");

    tracing_hint(&data_dir);
    let state = Arc::new(AppState { pool });
    let run_lock = schedule::RunLock::default();
    let sources: Arc<Mutex<Sources>> = Arc::new(Mutex::new(Sources::default()));

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(Arc::clone(&state))
        .manage(run_lock.clone())
        .manage(Arc::clone(&sources))
        .setup(move |app| {
            // An installed app runs the agent and the Node it carries; a checkout build has neither.
            if let Ok(resources) = app.path().resource_dir() {
                platform::set_resource_dir(resources.join("bundle"));
            }
            // CI starts the installed app with this set: run one offline agent script exactly as the
            // window would, then leave with the answer as the exit code.
            if std::env::var_os("JOBSHELL_SELF_CHECK").is_some() {
                let outcome = agent::source_settings(&["list", "--json"]);
                if let Err(error) = &outcome {
                    eprintln!("self-check: {error:#}");
                }
                std::process::exit(i32::from(outcome.is_err()));
            }
            // Once a minute the schedule is asked whether a search is due; it is off until the user turns it on.
            let handle = app.handle().clone();
            let pool = state.pool.clone();
            let lock = run_lock.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                    // Each look is its own task, so a panic in one ends that look and not the schedule.
                    let (handle, pool, lock) = (handle.clone(), pool.clone(), lock.clone());
                    let _ = tauri::async_runtime::spawn(async move { scheduler_tick(&handle, &pool, &lock).await }).await;
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            enqueue_probe,
            list_tasks,
            recover_tasks,
            finish_task,
            start_task,
            fail_task,
            keyring_probe,
            task_detail,
            agent_last_run,
            agent_report,
            agent_tailored_cv,
            agent_download_cv,
            agent_open_posting,
            agent_save_key,
            agent_key_status,
            sources_list,
            source_switch,
            source_employer,
            agent_verify_key,
            agent_get_settings,
            agent_save_settings,
            agent_list_models,
            agent_cli_status,
            agent_run,
            agent_open_sources,
            agent_stop_sources,
            ziprecruiter_connect,
            ziprecruiter_fetch,
            ziprecruiter_client_document,
            onboarding_status,
            onboarding_complete,
            identity_get,
            identity_save,
            cv_extract,
            cv_read_pdf,
            portfolio_check,
            profile_validate,
            draft_save,
            draft_get,
            search_list,
            search_create,
            search_save,
            search_duplicate,
            search_set_status,
            search_history,
            agent_run_search,
            lead_run,
            lead_import,
            lead_schedule_get,
            lead_schedule_set,
            lead_strategy_get,
            lead_strategy_set,
            lead_list,
            lead_detail,
            lead_event,
            lead_forget,
            lead_purge,
            lead_review,
            lead_effort,
            lead_learning_get,
            lead_learning_set,
            lead_runs
        ])
        .build(tauri::generate_context!())
        .expect("error while building the Tauri application")
        .run(move |_handle, event| {
            // A bridge or browser left running after the window closes is a process the
            // user did not ask for and cannot see.
            if let tauri::RunEvent::Exit = event {
                stop_sources(&sources);
            }
        });
}

#[cfg(test)]
mod state_tests {
    #[test]
    fn each_sign_in_state_is_random_on_every_system() {
        let first = super::uuid_like().expect("state");
        assert_eq!(first.len(), 32);
        assert_ne!(first, "0".repeat(32));
        assert_ne!(first, super::uuid_like().expect("state"));
    }
}
