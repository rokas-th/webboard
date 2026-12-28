fn git(dir: &std::path::Path, args: &[&str]) -> Result<String, String> {
    let asked = format!("git {} in {}", args.join(" "), dir.display());
    let out = std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .map_err(|e| format!("{asked} did not run: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "{asked} failed ({}): {}",
            out.status,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    String::from_utf8(out.stdout)
        .map(|text| text.trim_end().to_string())
        .map_err(|e| format!("{asked} answered no text: {e}"))
}

pub fn built_from(release: bool, manifest_dir: &std::path::Path) -> Result<String, String> {
    if !release {
        return Ok("development".to_string());
    }
    let place = git(manifest_dir, &["rev-parse", "--show-prefix"])?;
    if place != "src-tauri/" {
        return Err(format!(
            "{} is not the src-tauri folder of a git checkout, but {place:?} in one: a release build names the commit it was made from, so build it in a checkout",
            manifest_dir.display()
        ));
    }
    let commit = git(manifest_dir, &["rev-parse", "--short=12", "HEAD"])?;
    let changes = git(
        manifest_dir,
        &[
            "--no-optional-locks",
            "status",
            "--porcelain",
            "--untracked-files=normal",
        ],
    )?;
    Ok(if changes.is_empty() {
        commit
    } else {
        format!("{commit}-changed")
    })
}
