//! What differs between a developer's checkout and an installed app on Windows, macOS or Linux:
//! where the user's folder is, where the agent and Node live, and how the agent gets the keys.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

/// The folder the installer put its resources in, set once at startup.
static RESOURCES: OnceLock<PathBuf> = OnceLock::new();

pub fn set_resource_dir(dir: PathBuf) {
    let _ = RESOURCES.set(dir);
}

/// The user's folder: `USERPROFILE` on Windows, `HOME` elsewhere. The agent uses the same one.
pub fn home_from(windows: bool, var: &dyn Fn(&str) -> Option<PathBuf>) -> Option<PathBuf> {
    var(if windows { "USERPROFILE" } else { "HOME" }).filter(|path| !path.as_os_str().is_empty())
}

pub fn home_dir() -> Option<PathBuf> {
    home_from(cfg!(windows), &|name| std::env::var_os(name).map(PathBuf::from))
}

/// The agent: an explicit folder, else the one in the installer, else the checkout that built the app.
pub fn agent_dir_from(explicit: Option<PathBuf>, resources: Option<&Path>, checkout: PathBuf) -> PathBuf {
    explicit
        .or_else(|| resources.map(|dir| dir.join("agent")).filter(|dir| dir.join("src").is_dir()))
        .unwrap_or(checkout)
}

pub fn agent_dir() -> PathBuf {
    agent_dir_from(
        std::env::var_os("JOBSHELL_AGENT_DIR").map(PathBuf::from),
        RESOURCES.get().map(PathBuf::as_path),
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../job-agent"),
    )
}

/// The Node the installer carries, when it carries one.
pub fn bundled_node(windows: bool, resources: Option<&Path>) -> Option<PathBuf> {
    let name = if windows { "node.exe" } else { "node" };
    resources.map(|dir| dir.join("runtime").join(name)).filter(|path| path.is_file())
}

pub fn resources() -> Option<&'static Path> {
    RESOURCES.get().map(PathBuf::as_path)
}

/// The accounts the agent reads, as the settings page writes them.
const AGENT_ACCOUNTS: [&str; 5] = ["anthropic", "openai", "gemini", "qwen", "typesafe"];

/// The saved keys as the variables the agent reads outside macOS. An account with no key is absent.
pub fn handed_keys(read: &dyn Fn(&str) -> Option<String>) -> Vec<(String, String)> {
    AGENT_ACCOUNTS
        .iter()
        .filter_map(|account| read(account).map(|key| (format!("JOBSHELL_KEY_{}", account.to_uppercase()), key)))
        .collect()
}

/// On macOS the agent reads the keychain itself. Elsewhere the app reads its keyring and hands the
/// keys to the one process it starts, in memory only.
pub fn give_keys(command: &mut Command) {
    if cfg!(target_os = "macos") {
        return;
    }
    let keys = handed_keys(&|account| match session_poc_core::secrets::read_secret(account) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("keyring: {error:#}");
            None
        }
    });
    command.envs(keys);
}

/// A window program that starts Node must not flash a console on Windows.
pub fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_user_folder_comes_from_the_variable_of_the_system() {
        let var = |name: &str| match name {
            "HOME" => Some(PathBuf::from("/home/u")),
            "USERPROFILE" => Some(PathBuf::from("C:/Users/u")),
            _ => None,
        };
        assert_eq!(home_from(false, &var), Some(PathBuf::from("/home/u")));
        assert_eq!(home_from(true, &var), Some(PathBuf::from("C:/Users/u")));
        assert_eq!(home_from(true, &|_| None), None);
    }

    #[test]
    fn an_installed_app_uses_its_own_agent_and_a_checkout_uses_the_repository() {
        let root = std::env::temp_dir().join(format!("jobshell-platform-{}", std::process::id()));
        std::fs::create_dir_all(root.join("agent/src")).expect("agent");
        std::fs::create_dir_all(root.join("runtime")).expect("runtime");
        std::fs::write(root.join("runtime/node"), "").expect("node");
        let checkout = PathBuf::from("/checkout");

        assert_eq!(agent_dir_from(None, Some(&root), checkout.clone()), root.join("agent"));
        assert_eq!(agent_dir_from(None, Some(Path::new("/nowhere")), checkout.clone()), checkout);
        assert_eq!(agent_dir_from(None, None, checkout.clone()), checkout);
        assert_eq!(agent_dir_from(Some("/explicit".into()), Some(&root), checkout), PathBuf::from("/explicit"));
        assert_eq!(bundled_node(false, Some(&root)), Some(root.join("runtime/node")));
        assert_eq!(bundled_node(true, Some(&root)), None, "Windows needs node.exe");
        assert_eq!(bundled_node(false, None), None);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn only_saved_keys_are_handed_over_each_under_its_account() {
        let keys = handed_keys(&|account| (account == "openai").then(|| "sk-test".to_string()));
        assert_eq!(keys, vec![("JOBSHELL_KEY_OPENAI".to_string(), "sk-test".to_string())]);
    }
}
