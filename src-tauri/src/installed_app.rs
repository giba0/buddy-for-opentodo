//! Opens an address of the user's server in the web app installed for it: a
//! Safari web app on macOS, or an Edge app on Windows. Everything that is run
//! is found and checked here; the window never chooses a program or argument.
//! Callers fall back to the default browser whenever this returns `false`.

use reqwest::Url;

/// Whether an installed app for this server exists.
pub fn exists(server: &Url) -> bool {
    platform::find(server).is_some()
}

/// Opens `url` in the installed app of its server.
pub fn open(url: &Url) -> bool {
    platform::find(url).is_some_and(|app| platform::launch(&app, url))
}

/// Whether a Safari web app with this identifier and start address belongs to
/// the server.
#[cfg(any(target_os = "macos", test))]
fn is_web_app_of(bundle_id: &str, start_url: &str, server: &Url) -> bool {
    let known = bundle_id
        .strip_prefix("com.apple.Safari.WebApp.")
        .is_some_and(|id| {
            !id.is_empty()
                && id
                    .bytes()
                    .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        });
    known && Url::parse(start_url).is_ok_and(|start| start.origin() == server.origin())
}

/// Edge names the package of an installed site `<host>-<hexadecimal>`. The name
/// carries no port, so only servers on the default one are recognised.
#[cfg(any(windows, test))]
fn is_package_of(name: &str, server: &Url) -> bool {
    let (Some(host), None) = (server.host_str(), server.port()) else {
        return false;
    };
    server.scheme() == "https"
        && name
            .to_ascii_lowercase()
            .strip_prefix(&host.to_ascii_lowercase())
            .and_then(|rest| rest.strip_prefix('-'))
            .is_some_and(|suffix| {
                (4..=16).contains(&suffix.len())
                    && suffix.bytes().all(|byte| byte.is_ascii_hexdigit())
            })
}

/// The arguments that start an Edge app, read from its package manifest. Only
/// the ones that identify the app are kept, each in an expected form.
#[cfg(any(windows, test))]
fn edge_app_arguments(manifest: &str) -> Option<Vec<String>> {
    if !manifest.contains("uap10:HostId=\"PWA\"") {
        return None;
    }
    let parameters = manifest
        .split_once("uap10:Parameters=\"")?
        .1
        .split_once('"')?
        .0
        .replace("&quot;", "\"")
        .replace("&amp;", "&");

    let mut words = Vec::new();
    let mut word = String::new();
    let mut quoted = false;
    for character in parameters.chars() {
        match character {
            '"' => quoted = !quoted,
            ' ' if !quoted => {
                words.extend(Some(std::mem::take(&mut word)).filter(|w| !w.is_empty()))
            }
            _ => word.push(character),
        }
    }
    words.extend(Some(word).filter(|w| !w.is_empty()));

    let only = |value: &str, extra: &str| {
        !value.is_empty()
            && value.len() <= 128
            && value
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
    };
    let mut arguments = Vec::new();
    let mut has_app = false;
    for word in words {
        let Some((flag, value)) = word.split_once('=') else {
            continue;
        };
        let accepted = match flag {
            "--app-id" => {
                let valid = value.len() == 32 && value.bytes().all(|b| (b'a'..=b'p').contains(&b));
                has_app |= valid;
                valid
            }
            "--profile-directory" => only(value, " _-"),
            // Another Edge channel would need another program to start it.
            "--ip-edge-aumid" => {
                if !value.starts_with("Microsoft.MicrosoftEdge.Stable_") {
                    return None;
                }
                only(value, "._!-")
            }
            _ => false,
        };
        if accepted {
            arguments.push(word);
        }
    }
    has_app.then_some(arguments)
}

#[cfg(target_os = "macos")]
mod platform {
    use std::{fs, path::PathBuf, process::Command};

    use reqwest::Url;

    pub struct App {
        bundle_id: String,
    }

    pub fn find(server: &Url) -> Option<App> {
        let folder = PathBuf::from(std::env::var_os("HOME")?).join("Applications");
        fs::read_dir(folder)
            .ok()?
            .filter_map(Result::ok)
            .take(500)
            .find_map(|entry| {
                let info =
                    plist::Value::from_file(entry.path().join("Contents/Info.plist")).ok()?;
                let info = info.as_dictionary()?;
                let bundle_id = info.get("CFBundleIdentifier")?.as_string()?;
                let start = info
                    .get("Manifest")?
                    .as_dictionary()?
                    .get("start_url")?
                    .as_string()?;
                super::is_web_app_of(bundle_id, start, server).then(|| App {
                    bundle_id: bundle_id.to_owned(),
                })
            })
    }

    pub fn launch(app: &App, url: &Url) -> bool {
        Command::new("/usr/bin/open")
            .args(["-b", &app.bundle_id, url.as_str()])
            .status()
            .is_ok_and(|status| status.success())
    }
}

#[cfg(windows)]
mod platform {
    use std::{fs, path::PathBuf, process::Command};

    use reqwest::Url;
    use windows::{core::HSTRING, Management::Deployment::PackageManager};

    pub struct App {
        program: PathBuf,
        arguments: Vec<String>,
    }

    pub fn find(server: &Url) -> Option<App> {
        let program = edge_proxy()?;
        // An empty user identifier means the current user, which needs no elevation.
        let packages = PackageManager::new()
            .ok()?
            .FindPackagesByUserSecurityId(&HSTRING::new())
            .ok()?;
        let arguments = packages.into_iter().find_map(|package| {
            let name = package.Id().ok()?.Name().ok()?.to_string();
            if !super::is_package_of(&name, server) {
                return None;
            }
            let folder = package.InstalledPath().ok()?.to_string();
            let manifest =
                fs::read_to_string(PathBuf::from(folder).join("AppxManifest.xml")).ok()?;
            super::edge_app_arguments(&manifest)
        })?;
        Some(App { program, arguments })
    }

    fn edge_proxy() -> Option<PathBuf> {
        ["ProgramFiles(x86)", "ProgramFiles"]
            .iter()
            .filter_map(std::env::var_os)
            .map(|root| PathBuf::from(root).join(r"Microsoft\Edge\Application\msedge_proxy.exe"))
            .find(|path| path.is_file())
    }

    pub fn launch(app: &App, url: &Url) -> bool {
        // The option is Chromium's own, used by the app's shortcut menu.
        Command::new(&app.program)
            .args(&app.arguments)
            .arg(format!("--app-launch-url-for-shortcuts-menu-item={url}"))
            .spawn()
            .is_ok()
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod platform {
    use reqwest::Url;

    pub struct App;

    pub fn find(_server: &Url) -> Option<App> {
        None
    }

    pub fn launch(_app: &App, _url: &Url) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(address: &str) -> Url {
        Url::parse(address).unwrap()
    }

    #[test]
    fn a_web_app_must_belong_to_the_same_server() {
        let id = "com.apple.Safari.WebApp.1A2B-3C4D";
        let home = server("https://todo.example.com/?task=1");
        assert!(is_web_app_of(id, "https://todo.example.com/", &home));
        assert!(!is_web_app_of(id, "https://other.example.com/", &home));
        assert!(!is_web_app_of(id, "https://todo.example.com:8443/", &home));
        assert!(!is_web_app_of(id, "/", &home));
        assert!(!is_web_app_of(
            "com.example.app",
            "https://todo.example.com/",
            &home
        ));
    }

    #[test]
    fn a_package_is_matched_by_the_whole_host() {
        let home = server("https://todo.example.com");
        assert!(is_package_of("todo.example.com-6F2F915", &home));
        assert!(!is_package_of("todo.example.com.evil.test-6F2F915", &home));
        assert!(!is_package_of("example.com-6F2F915", &home));
        assert!(!is_package_of("todo.example.com-helper", &home));
        assert!(!is_package_of(
            "todo.example.com-6F2F915",
            &server("https://todo.example.com:8443")
        ));
    }

    #[test]
    fn only_expected_edge_arguments_are_kept() {
        let id = "abcdefghijklmnopabcdefghijklmnop";
        let manifest = format!(
            r#"<Application Id="App" uap10:HostId="PWA" uap10:Parameters="--app-id={id} --profile-directory=&quot;Profile 1&quot; --ip-edge-aumid=Microsoft.MicrosoftEdge.Stable_x!MSEDGE --load-extension=C:\x">"#
        );
        assert_eq!(
            edge_app_arguments(&manifest).unwrap(),
            [
                format!("--app-id={id}"),
                "--profile-directory=Profile 1".to_owned(),
                "--ip-edge-aumid=Microsoft.MicrosoftEdge.Stable_x!MSEDGE".to_owned(),
            ]
        );
        assert!(edge_app_arguments(&manifest.replace("Stable_", "Beta_")).is_none());
        assert!(edge_app_arguments(&manifest.replace(id, "short")).is_none());
        assert!(edge_app_arguments(&manifest.replace("\"PWA\"", "\"Other\"")).is_none());
    }
}
