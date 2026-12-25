use std::fs;
use std::io::{self, Write};
use std::path::Path;

pub fn swap_file(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<Option<io::Error>> {
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!("{name}.tmp"));
    let mut file = fs::File::create(&tmp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, dir.join(name))?;
    Ok(sync_dir(dir).err())
}

pub fn replace_file(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    swap_file(dir, name, bytes)?.map_or(Ok(()), Err)
}

#[cfg(unix)]
pub fn sync_dir(dir: &Path) -> std::io::Result<()> {
    fs::File::open(dir)?.sync_all()
}

#[cfg(target_os = "windows")]
pub fn sync_dir(dir: &Path) -> std::io::Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    fs::OpenOptions::new()
        .write(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(dir)?
        .sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn replace_file_swaps_the_whole_file_and_leaves_no_temp() {
        let tmp = TempDir::new().expect("temp dir");
        let dir = tmp.path().join("nested");
        replace_file(&dir, "state.json", b"first").expect("first write");
        replace_file(&dir, "state.json", b"second").expect("second write");
        assert_eq!(fs::read(dir.join("state.json")).expect("read"), b"second");
        assert!(!dir.join("state.json.tmp").exists());
    }

    #[test]
    fn replace_file_swaps_a_file_that_is_open_for_reading() {
        use std::io::Read;
        let tmp = TempDir::new().expect("temp dir");
        replace_file(tmp.path(), "state.json", b"first").expect("first write");
        let mut open = fs::File::open(tmp.path().join("state.json")).expect("open");
        replace_file(tmp.path(), "state.json", b"second").expect("write over the open file");
        assert_eq!(
            fs::read(tmp.path().join("state.json")).expect("read"),
            b"second"
        );
        let mut held = Vec::new();
        open.read_to_end(&mut held).expect("read the old file");
        assert_eq!(held, b"first");
    }

    #[cfg(unix)]
    #[test]
    fn swap_file_tells_a_failed_folder_sync_from_a_file_that_was_not_replaced() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().expect("temp dir");
        let dir = tmp.path();
        let mode = |m: u32| fs::set_permissions(dir, fs::Permissions::from_mode(m)).expect("chmod");
        assert!(swap_file(dir, "state.json", b"first")
            .expect("a swap")
            .is_none());
        mode(0o333);
        let synced = sync_dir(dir);
        let swapped = swap_file(dir, "state.json", b"second");
        let after_swap = fs::read(dir.join("state.json"));
        let replaced = replace_file(dir, "state.json", b"third");
        let after_replace = fs::read(dir.join("state.json"));
        mode(0o555);
        let refused = swap_file(dir, "state.json", b"fourth");
        mode(0o755);
        synced.expect_err("a folder that cannot be opened");
        assert!(swapped.expect("the file was replaced").is_some());
        assert_eq!(after_swap.expect("read"), b"second");
        replaced.expect_err("the folder sync failed");
        assert_eq!(after_replace.expect("read"), b"third");
        refused.expect_err("a read-only folder");
        assert_eq!(fs::read(dir.join("state.json")).expect("read"), b"third");
    }

    #[test]
    fn sync_dir_syncs_a_folder_and_names_a_missing_one() {
        let tmp = TempDir::new().expect("temp dir");
        fs::write(tmp.path().join("state.json"), b"first").expect("write");
        sync_dir(tmp.path()).expect("sync the folder");
        assert_eq!(
            sync_dir(&tmp.path().join("missing"))
                .expect_err("a missing folder")
                .kind(),
            std::io::ErrorKind::NotFound
        );
    }
}
