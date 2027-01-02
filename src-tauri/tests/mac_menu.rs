#[cfg(target_os = "macos")]
mod mac {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSEventModifierFlags, NSMenu};
    use tauri::menu::{Menu, MenuItemKind};
    use tauri::test::MockRuntime;
    use webboard_lib::menu::Language;

    #[cfg(not(feature = "dev-copy"))]
    const NAME: &str = "WebBoard";
    #[cfg(feature = "dev-copy")]
    const NAME: &str = "WebBoard DEV";

    #[derive(Debug, Clone, PartialEq, Eq)]
    struct Node {
        id: String,
        kind: &'static str,
        title: String,
        key: String,
        modifiers: usize,
        enabled: bool,
        action: Option<String>,
        children: Vec<Node>,
    }

    fn id_of(id: &str) -> String {
        if !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) {
            "<generated>".to_string()
        } else {
            id.to_string()
        }
    }

    fn kind_of(item: &MenuItemKind<MockRuntime>) -> &'static str {
        match item {
            MenuItemKind::MenuItem(_) => "item",
            MenuItemKind::Submenu(_) => "submenu",
            MenuItemKind::Predefined(_) => "predefined",
            MenuItemKind::Check(_) => "check",
            MenuItemKind::Icon(_) => "icon",
        }
    }

    fn walk(items: Vec<MenuItemKind<MockRuntime>>, native: &NSMenu) -> Vec<Node> {
        let count =
            usize::try_from(native.numberOfItems()).expect("a menu has a non-negative item count");
        assert_eq!(
            items.len(),
            count,
            "tauri and AppKit disagree on the number of items in a menu"
        );
        items
            .iter()
            .enumerate()
            .map(|(index, item)| {
                let at = isize::try_from(index).expect("a menu index fits an NSInteger");
                let ns = native
                    .itemAtIndex(at)
                    .expect("AppKit has an item at every index tauri lists");
                let children = match item.as_submenu() {
                    Some(sub) => walk(
                        sub.items().expect("a submenu lists its items"),
                        &ns.submenu()
                            .expect("AppKit has a submenu where tauri has one"),
                    ),
                    None => Vec::new(),
                };
                Node {
                    id: id_of(item.id().as_ref()),
                    kind: kind_of(item),
                    title: ns.title().to_string(),
                    key: ns.keyEquivalent().to_string(),
                    modifiers: ns.keyEquivalentModifierMask().0,
                    enabled: ns.isEnabled(),
                    action: ns
                        .action()
                        .map(|action| action.name().to_string_lossy().into_owned()),
                    children,
                }
            })
            .collect()
    }

    fn shown(app: &tauri::App<MockRuntime>) -> Vec<Node> {
        let menu = app.handle().menu().expect("the app has a menu");
        let mtm = MainThreadMarker::new().expect("this test runs on the main thread");
        let main = NSApplication::sharedApplication(mtm)
            .mainMenu()
            .expect("NSApp has the menu as its main menu");
        walk(menu.items().expect("the menu lists its items"), &main)
    }

    fn native(app: &tauri::App<MockRuntime>, menu: Menu<MockRuntime>) -> Vec<Node> {
        app.handle()
            .set_menu(menu)
            .expect("the menu becomes the app menu");
        shown(app)
    }

    fn spoken(app: &tauri::App<MockRuntime>, lang: Language) -> Vec<Node> {
        webboard_lib::menu::show(app.handle(), lang).expect("WebBoard shows its menu");
        shown(app)
    }

    fn titles(menu: &[Node]) -> Vec<(&str, Vec<&str>)> {
        menu.iter()
            .map(|submenu| {
                (
                    submenu.title.as_str(),
                    submenu
                        .children
                        .iter()
                        .map(|item| item.title.as_str())
                        .collect(),
                )
            })
            .collect()
    }

    fn untitled(menu: &[Node]) -> Vec<Node> {
        menu.iter()
            .map(|node| Node {
                title: String::new(),
                children: untitled(&node.children),
                ..node.clone()
            })
            .collect()
    }

    fn roles() -> [Option<String>; 2] {
        let mtm = MainThreadMarker::new().expect("this test runs on the main thread");
        let app = NSApplication::sharedApplication(mtm);
        let main = app.mainMenu().expect("NSApp has a main menu");
        [app.windowsMenu(), app.helpMenu()].map(|role| {
            let role = role?;
            main.itemArray()
                .to_vec()
                .iter()
                .find(|item| {
                    item.submenu()
                        .is_some_and(|menu| std::ptr::eq(&*menu, &*role))
                })
                .map(|item| item.title().to_string())
        })
    }

    fn named(roles: [&str; 2]) -> [Option<String>; 2] {
        roles.map(|role| Some(role.to_string()))
    }

    pub fn run() {
        let app = tauri::test::mock_app();
        let default = native(
            &app,
            Menu::default(app.handle()).expect("tauri builds its default menu"),
        );
        let ours = native(
            &app,
            webboard_lib::menu::app_menu(app.handle(), Language::default())
                .expect("WebBoard builds its app menu"),
        );

        let default_quit = default
            .first()
            .and_then(|app_menu| app_menu.children.last())
            .expect("the default app submenu ends in an item")
            .clone();
        assert_eq!(
            (
                default_quit.kind,
                default_quit.key.as_str(),
                default_quit.modifiers
            ),
            ("predefined", "q", NSEventModifierFlags::Command.0),
            "the default app submenu no longer ends in the predefined ⌘Q Quit: {default_quit:?}"
        );

        let ours_quit = ours
            .first()
            .and_then(|app_menu| app_menu.children.last())
            .expect("WebBoard's app submenu ends in an item")
            .clone();
        assert_eq!(
            ours_quit,
            Node {
                id: webboard_lib::menu::QUIT_MENU_ID.to_string(),
                kind: "item",
                title: format!("Quit {NAME}"),
                key: "q".to_string(),
                modifiers: NSEventModifierFlags::Command.0,
                enabled: true,
                action: Some("customAction:".to_string()),
                children: Vec::new(),
            },
            "WebBoard's Quit is not the custom ⌘Q item that closes the windows first"
        );

        let shortcuts = Node {
            id: webboard_lib::menu::SHORTCUTS_MENU_ID.to_string(),
            kind: "item",
            title: "Shortcuts".to_string(),
            key: String::new(),
            modifiers: 0,
            enabled: true,
            action: Some("customAction:".to_string()),
            children: Vec::new(),
        };
        let last = default.len() - 1;
        let expected: Vec<Node> = default
            .iter()
            .enumerate()
            .map(|(index, submenu)| {
                if index == 0 {
                    let mut children = submenu.children.clone();
                    children.pop();
                    children.push(ours_quit.clone());
                    Node {
                        children,
                        ..submenu.clone()
                    }
                } else if index == last {
                    Node {
                        children: vec![shortcuts.clone()],
                        ..submenu.clone()
                    }
                } else {
                    submenu.clone()
                }
            })
            .collect();
        assert_eq!(
            ours, expected,
            "WebBoard's app menu differs from tauri's default menu in more than the Quit and Shortcuts items"
        );

        let app_name = ours[0].children[0]
            .title
            .strip_prefix("About ")
            .expect("the first item is About")
            .to_string();
        let english = [
            (
                ours[0].title.as_str(),
                vec![
                    format!("About {app_name}"),
                    String::new(),
                    "Services".to_string(),
                    String::new(),
                    format!("Hide {app_name}"),
                    "Hide Others".to_string(),
                    String::new(),
                    format!("Quit {NAME}"),
                ],
            ),
            ("File", vec!["Close Window".to_string()]),
            (
                "Edit",
                ["Undo", "Redo", "", "Cut", "Copy", "Paste", "Select All"]
                    .map(str::to_string)
                    .to_vec(),
            ),
            ("View", vec!["Toggle Full Screen".to_string()]),
            (
                "Window",
                ["Minimize", "Zoom", "", "Close Window"]
                    .map(str::to_string)
                    .to_vec(),
            ),
            ("Help", vec!["Shortcuts".to_string()]),
        ];
        assert_eq!(
            titles(&ours),
            english
                .iter()
                .map(|(title, items)| (*title, items.iter().map(String::as_str).collect()))
                .collect::<Vec<_>>(),
            "a word of the English app menu changed"
        );
        assert_eq!(roles(), named(["Window", "Help"]));

        let german = spoken(&app, Language::German);
        let [about, hide, quit] = [
            format!("Über {NAME}"),
            format!("{NAME} ausblenden"),
            format!("{NAME} beenden"),
        ];
        assert_eq!(
            titles(&german),
            [
                (
                    ours[0].title.as_str(),
                    vec![
                        about.as_str(),
                        "",
                        "Dienste",
                        "",
                        hide.as_str(),
                        "Andere ausblenden",
                        "",
                        quit.as_str(),
                    ]
                ),
                ("Ablage", vec!["Fenster schliessen"]),
                (
                    "Bearbeiten",
                    vec![
                        "Widerrufen",
                        "Wiederholen",
                        "",
                        "Ausschneiden",
                        "Kopieren",
                        "Einsetzen",
                        "Alles auswählen",
                    ]
                ),
                ("Darstellung", vec!["Vollbild"]),
                (
                    "Fenster",
                    vec!["Im Dock ablegen", "Zoomen", "", "Fenster schliessen"]
                ),
                ("Hilfe", vec!["Tastaturkurzbefehle"]),
            ]
        );
        assert_eq!(
            untitled(&german),
            untitled(&ours),
            "the German app menu differs from the English one in more than its words"
        );
        assert_eq!(roles(), named(["Fenster", "Hilfe"]));

        assert_eq!(
            spoken(&app, Language::English),
            ours,
            "the English app menu is not the same after a German one"
        );
        assert_eq!(roles(), named(["Window", "Help"]));

        println!(
            "mac_menu: {} submenus, {} items match tauri's default menu apart from Quit and Shortcuts",
            ours.len(),
            ours.iter()
                .map(|submenu| submenu.children.len())
                .sum::<usize>()
        );
    }
}

fn main() {
    #[cfg(target_os = "macos")]
    mac::run();
}
