use webboard_core::error::Result;
use webboard_core::CommandError;

use super::Started;
use crate::android::Native;

#[tauri::command]
pub async fn leave_app(native: tauri::State<'_, Started<Native>>) -> Result<()> {
    native.get()?.tell("leave", ()).await.map_err(|why| {
        CommandError::new(
            "leave.refused",
            format!("WebBoard could not go to the background: {why}."),
        )
    })
}
