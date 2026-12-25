//! The page cannot name a path. It hands over contents, and the person picks where they go.

use std::fs;
use std::path::{Component, Path};

use base64::{engine::general_purpose::STANDARD, Engine};
use tauri_plugin_dialog::DialogExt;

#[derive(serde::Deserialize)]
pub struct NamedFile {
    name: String,
    /// A number array, the other option over IPC, is several times larger for photos.
    base64: String,
}

impl NamedFile {
    fn bytes(&self) -> Result<Vec<u8>, String> {
        STANDARD.decode(&self.base64).map_err(|e| format!("{}: {e}", self.name))
    }
}

/// Returns the saved path, or None when the person cancelled.
#[tauri::command(async)]
pub fn save_file(app: tauri::AppHandle, file: NamedFile) -> Result<Option<String>, String> {
    let name = plain_name(&file.name)?;
    let Some(target) = app.dialog().file().set_file_name(name).blocking_save_file() else {
        return Ok(None);
    };
    let path = target.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, file.bytes()?).map_err(|e| e.to_string())?;
    Ok(Some(path.display().to_string()))
}

/// Creates a new folder called `name` inside the one the person picks.
#[tauri::command(async)]
pub fn save_folder(app: tauri::AppHandle, name: String, files: Vec<NamedFile>) -> Result<Option<String>, String> {
    let name = plain_name(&name)?;
    let Some(parent) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let folder = parent.into_path().map_err(|e| e.to_string())?.join(name);
    write_folder(&folder, &files)?;
    Ok(Some(folder.display().to_string()))
}

fn write_folder(folder: &Path, files: &[NamedFile]) -> Result<(), String> {
    for file in files {
        plain_name(&file.name)?;
    }
    // Fails if it already exists, so an earlier export is never overwritten.
    fs::create_dir(folder).map_err(|e| format!("{}: {e}", folder.display()))?;
    for file in files {
        fs::write(folder.join(&file.name), file.bytes()?).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Rejects anything that would escape the chosen folder.
fn plain_name(name: &str) -> Result<&str, String> {
    let mut parts = Path::new(name).components();
    match (parts.next(), parts.next()) {
        (Some(Component::Normal(only)), None) if only == name => Ok(name),
        _ => Err(format!("Not a usable file name: {name}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str) -> NamedFile {
        NamedFile { name: name.into(), base64: "eA==".into() }
    }

    #[test]
    fn names_cannot_leave_the_folder() {
        for bad in ["", ".", "..", "../x", "/etc/x", "a/b", "a/"] {
            assert!(plain_name(bad).is_err(), "{bad}");
        }
        assert!(plain_name("step-01.jpg").is_ok());
    }

    #[test]
    fn exports_never_overwrite() {
        let folder = std::env::temp_dir().join(format!("flashbulb-test-{}", std::process::id()));
        write_folder(&folder, &[file("a.jpg")]).unwrap();
        assert!(write_folder(&folder, &[file("b.jpg")]).is_err());
        assert!(!folder.join("b.jpg").exists());
        fs::remove_dir_all(&folder).unwrap();
        assert!(write_folder(&folder, &[file("../b.jpg")]).is_err());
        assert!(!folder.exists());
    }
}
