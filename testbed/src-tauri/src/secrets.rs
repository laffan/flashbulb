//! API keys live in the macOS Keychain, one item per connection. On other systems, which exist only
//! for development, they are held in memory and forgotten when the app closes.

use std::collections::HashMap;
use std::sync::Mutex;

#[cfg(target_os = "macos")]
const SERVICE: &str = "art.flashbulb.testbed";

/// Avoids asking the Keychain, and possibly the person, again for every model call.
#[derive(Default)]
pub struct Session(Mutex<HashMap<String, Option<String>>>);

#[tauri::command(async)]
pub fn secret_get(name: String, session: tauri::State<Session>) -> Result<Option<String>, String> {
    if let Some(known) = session.0.lock().unwrap().get(&name) {
        return Ok(known.clone());
    }
    let value = store::get(&name)?;
    session.0.lock().unwrap().insert(name, value.clone());
    Ok(value)
}

#[tauri::command(async)]
pub fn secret_set(name: String, value: String, session: tauri::State<Session>) -> Result<(), String> {
    store::set(&name, &value)?;
    session.0.lock().unwrap().insert(name, Some(value));
    Ok(())
}

#[tauri::command(async)]
pub fn secret_delete(name: String, session: tauri::State<Session>) -> Result<(), String> {
    store::delete(&name)?;
    session.0.lock().unwrap().insert(name, None);
    Ok(())
}

#[cfg(target_os = "macos")]
mod store {
    use super::SERVICE;
    use keyring::{Entry, Error};

    fn entry(name: &str) -> Result<Entry, String> {
        Entry::new(SERVICE, name).map_err(explain)
    }

    fn explain(e: Error) -> String {
        format!("The Keychain did not allow this: {e}")
    }

    pub fn get(name: &str) -> Result<Option<String>, String> {
        match entry(name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(explain(e)),
        }
    }

    pub fn set(name: &str, value: &str) -> Result<(), String> {
        entry(name)?.set_password(value).map_err(explain)
    }

    pub fn delete(name: &str) -> Result<(), String> {
        match entry(name)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(explain(e)),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod store {
    pub fn get(_: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    pub fn set(_: &str, _: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn delete(_: &str) -> Result<(), String> {
        Ok(())
    }
}
