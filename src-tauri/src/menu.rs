use tauri::menu::{
    AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID,
    WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime};

pub use crate::commands::device::Language;
use crate::{bring_back, close_every_window, exit_request, Quit};

pub const QUIT_MENU_ID: &str = "webboard-quit";
pub const SHORTCUTS_MENU_ID: &str = "webboard-shortcuts";

const SHORTCUTS_ASKED: &str = "shortcuts-asked";

pub(crate) fn menu_quit(id: &str, open_windows: usize) -> Option<Quit> {
    (id == QUIT_MENU_ID).then(|| exit_request(open_windows))
}

#[cfg(not(feature = "dev-copy"))]
macro_rules! app_name {
    () => {
        "WebBoard"
    };
}

#[cfg(feature = "dev-copy")]
macro_rules! app_name {
    () => {
        "WebBoard DEV"
    };
}

struct Words {
    about: Option<&'static str>,
    services: Option<&'static str>,
    hide: Option<&'static str>,
    hide_others: Option<&'static str>,
    quit: &'static str,
    file: &'static str,
    close_window: Option<&'static str>,
    edit: &'static str,
    undo: Option<&'static str>,
    redo: Option<&'static str>,
    cut: Option<&'static str>,
    copy: Option<&'static str>,
    paste: Option<&'static str>,
    select_all: Option<&'static str>,
    view: &'static str,
    fullscreen: Option<&'static str>,
    window: &'static str,
    minimize: Option<&'static str>,
    maximize: Option<&'static str>,
    help: &'static str,
    shortcuts: &'static str,
}

const ENGLISH: Words = Words {
    about: None,
    services: None,
    hide: None,
    hide_others: None,
    quit: concat!("Quit ", app_name!()),
    file: "File",
    close_window: None,
    edit: "Edit",
    undo: None,
    redo: None,
    cut: None,
    copy: None,
    paste: None,
    select_all: None,
    view: "View",
    fullscreen: None,
    window: "Window",
    minimize: None,
    maximize: None,
    help: "Help",
    shortcuts: "Shortcuts",
};

const GERMAN: Words = Words {
    about: Some(concat!("Über ", app_name!())),
    services: Some("Dienste"),
    hide: Some(concat!(app_name!(), " ausblenden")),
    hide_others: Some("Andere ausblenden"),
    quit: concat!(app_name!(), " beenden"),
    file: "Ablage",
    close_window: Some("Fenster schliessen"),
    edit: "Bearbeiten",
    undo: Some("Widerrufen"),
    redo: Some("Wiederholen"),
    cut: Some("Ausschneiden"),
    copy: Some("Kopieren"),
    paste: Some("Einsetzen"),
    select_all: Some("Alles auswählen"),
    view: "Darstellung",
    fullscreen: Some("Vollbild"),
    window: "Fenster",
    minimize: Some("Im Dock ablegen"),
    maximize: Some("Zoomen"),
    help: "Hilfe",
    shortcuts: "Tastaturkurzbefehle",
};

fn words(lang: Language) -> &'static Words {
    match lang {
        Language::English => &ENGLISH,
        Language::German => &GERMAN,
    }
}

pub(crate) fn first_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    app_menu(app, Language::default())
}

pub fn show<R: Runtime>(app: &AppHandle<R>, lang: Language) -> tauri::Result<()> {
    app.set_menu(app_menu(app, lang)?).map(|_| ())
}

pub fn app_menu<R: Runtime>(app: &AppHandle<R>, lang: Language) -> tauri::Result<Menu<R>> {
    let words = words(lang);
    let pkg_info = app.package_info();
    let config = app.config();
    let about_metadata = AboutMetadata {
        name: Some(pkg_info.name.clone()),
        version: Some(pkg_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };

    let window_menu = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        words.window,
        true,
        &[
            &PredefinedMenuItem::minimize(app, words.minimize)?,
            &PredefinedMenuItem::maximize(app, words.maximize)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, words.close_window)?,
        ],
    )?;

    let help_menu = Submenu::with_id_and_items(
        app,
        HELP_SUBMENU_ID,
        words.help,
        true,
        &[&MenuItem::with_id(
            app,
            SHORTCUTS_MENU_ID,
            words.shortcuts,
            true,
            None::<&str>,
        )?],
    )?;

    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                pkg_info.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app, words.about, Some(about_metadata))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, words.services)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, words.hide)?,
                    &PredefinedMenuItem::hide_others(app, words.hide_others)?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, QUIT_MENU_ID, words.quit, true, Some("CmdOrCtrl+Q"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                words.file,
                true,
                &[&PredefinedMenuItem::close_window(app, words.close_window)?],
            )?,
            &Submenu::with_items(
                app,
                words.edit,
                true,
                &[
                    &PredefinedMenuItem::undo(app, words.undo)?,
                    &PredefinedMenuItem::redo(app, words.redo)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, words.cut)?,
                    &PredefinedMenuItem::copy(app, words.copy)?,
                    &PredefinedMenuItem::paste(app, words.paste)?,
                    &PredefinedMenuItem::select_all(app, words.select_all)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                words.view,
                true,
                &[&PredefinedMenuItem::fullscreen(app, words.fullscreen)?],
            )?,
            &window_menu,
            &help_menu,
        ],
    )
}

fn ask_for_shortcuts<R: Runtime>(app: &AppHandle<R>) {
    app.webview_windows().values().for_each(|window| {
        if let Err(e) = bring_back(window) {
            eprintln!("webboard: could not bring {} back: {e}", window.label());
        }
        let target = EventTarget::webview_window(window.label());
        if let Err(e) = window.emit_to(target, SHORTCUTS_ASKED, ()) {
            eprintln!(
                "webboard: could not ask {} for the shortcuts: {e}",
                window.label()
            );
        }
    });
}

pub(crate) fn on_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    if event.id().as_ref() == SHORTCUTS_MENU_ID {
        ask_for_shortcuts(app);
        return;
    }
    let windows = app.webview_windows();
    match menu_quit(event.id().as_ref(), windows.len()) {
        Some(Quit::CloseEveryWindow) => close_every_window(&windows),
        Some(Quit::Exit) => app.exit(0),
        None => {}
    }
}

#[cfg(test)]
mod tests {
    use super::{on_menu_event, SHORTCUTS_ASKED, SHORTCUTS_MENU_ID};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tauri::menu::{MenuEvent, MenuId};
    use tauri::Listener;

    #[test]
    fn the_shortcuts_item_asks_the_page_and_closes_nothing() {
        let app = tauri::test::mock_app();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
            .build()
            .expect("the mock app opens a window");
        let heard = Arc::new(AtomicUsize::new(0));
        let count = heard.clone();
        window.listen(SHORTCUTS_ASKED, move |_| {
            count.fetch_add(1, Ordering::SeqCst);
        });
        on_menu_event(
            app.handle(),
            MenuEvent {
                id: MenuId::new("webboard-other"),
            },
        );
        assert_eq!(heard.load(Ordering::SeqCst), 0);
        on_menu_event(
            app.handle(),
            MenuEvent {
                id: MenuId::new(SHORTCUTS_MENU_ID),
            },
        );
        assert_eq!(heard.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn the_shortcuts_item_brings_the_window_back_before_it_asks() {
        let source = include_str!("menu.rs");
        let body = &source[source
            .find("fn ask_for_shortcuts")
            .expect("menu.rs does not define ask_for_shortcuts")..];
        let back = body
            .find("bring_back(window)")
            .expect("ask_for_shortcuts does not bring the window back");
        let ask = body
            .find("window.emit_to(")
            .expect("ask_for_shortcuts does not ask the page");
        assert!(back < ask);
    }

    #[test]
    fn the_menu_names_the_app_as_its_configuration_does() {
        #[cfg(not(feature = "dev-copy"))]
        const CONF: &str = include_str!("../tauri.conf.json");
        #[cfg(feature = "dev-copy")]
        const CONF: &str = include_str!("../tauri.dev-copy.conf.json");
        let conf: serde_json::Value =
            serde_json::from_str(CONF).expect("the configuration is JSON");
        assert_eq!(conf["productName"].as_str(), Some(app_name!()));
    }
}
