use serde::de::DeserializeOwned;
use serde::Serialize;
use tauri::plugin::mobile::PluginInvokeError;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Wry};
use webboard_core::CommandError;

use crate::commands::Started;

#[derive(Clone)]
pub struct Native(PluginHandle<Wry>);

fn reason(e: PluginInvokeError) -> String {
    match e {
        PluginInvokeError::InvokeRejected(tauri::plugin::mobile::ErrorResponse {
            message: Some(message),
            ..
        }) => message,
        other => other.to_string(),
    }
}

impl Native {
    pub async fn tell(&self, command: &str, args: impl Serialize) -> Result<(), String> {
        self.0
            .run_mobile_plugin_async(command, args)
            .await
            .map_err(reason)
    }

    pub fn ask<T: DeserializeOwned>(
        &self,
        command: &str,
        args: impl Serialize,
    ) -> Result<T, String> {
        self.0.run_mobile_plugin(command, args).map_err(reason)
    }
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("webboard-native")
        .setup(|app, api| {
            let native = api
                .register_android_plugin("org.rokass.webboard", "NativePlugin")
                .map(Native)
                .map_err(|e| {
                    CommandError::new(
                        "app.native",
                        format!("WebBoard could not reach its Android part: {e}"),
                    )
                });
            app.manage(Started::new(native));
            Ok(())
        })
        .build()
}
