use objc2::msg_send;
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject};
use objc2_app_kit::NSVisualEffectMaterial;
use objc2_foundation::NSRect;

pub const LIQUID: &str = "liquid";
pub const VIBRANCY: &str = "vibrancy";
pub const NONE: &str = "none";

const GLASS_CLASS: &std::ffi::CStr = c"NSGlassEffectView";
const VIBRANCY_CLASS: &std::ffi::CStr = c"NSVisualEffectView";
const BLENDING_BEHIND_WINDOW: isize = 0;
const STATE_FOLLOWS_WINDOW: isize = 0;
const WIDTH_AND_HEIGHT_SIZABLE: usize = 2 | 16;
const CORNER_RADIUS: f64 = 12.0;
const BELOW: isize = -1;

fn backend_from(glass: bool, vibrancy: bool) -> Result<&'static str, String> {
    match (glass, vibrancy) {
        (true, _) => Ok(LIQUID),
        (false, true) => Ok(VIBRANCY),
        (false, false) => {
            Err("neither NSGlassEffectView nor NSVisualEffectView exists on this Mac".to_string())
        }
    }
}

pub fn backend() -> &'static str {
    match backend_from(
        AnyClass::get(GLASS_CLASS).is_some(),
        AnyClass::get(VIBRANCY_CLASS).is_some(),
    ) {
        Ok(name) => name,
        Err(reason) => {
            eprintln!("glass: {reason}; WebBoard runs flat");
            NONE
        }
    }
}

fn class_of(backend: &str) -> Result<Option<(&'static AnyClass, bool)>, String> {
    let (name, liquid) = match backend {
        LIQUID => (GLASS_CLASS, true),
        VIBRANCY => (VIBRANCY_CLASS, false),
        NONE => return Ok(None),
        other => return Err(format!("{other:?} is not a glass backend")),
    };
    AnyClass::get(name)
        .map(|class| Some((class, liquid)))
        .ok_or_else(|| format!("the class {name:?} for the {backend} glass does not exist"))
}

pub fn attach(window: &tauri::WebviewWindow, backend: &str) -> Result<(), String> {
    let Some((class, liquid)) = class_of(backend)? else {
        return Ok(());
    };
    let ns_window = window
        .ns_window()
        .map_err(|e| format!("the main window has no NSWindow: {e}"))?;
    if ns_window.is_null() {
        return Err("the main window's NSWindow is null".to_string());
    }
    unsafe { attach_view(ns_window.cast(), class, liquid) }?;
    eprintln!(
        "glass: attached {}",
        if liquid {
            "NSGlassEffectView"
        } else {
            "NSVisualEffectView"
        }
    );
    Ok(())
}

unsafe fn attach_view(
    ns_window: *mut AnyObject,
    class: &AnyClass,
    liquid: bool,
) -> Result<(), String> {
    let content_view: *mut AnyObject = msg_send![ns_window, contentView];
    if content_view.is_null() {
        return Err("the NSWindow has no contentView".to_string());
    }
    let bounds: NSRect = msg_send![content_view, bounds];
    let allocated: Allocated<AnyObject> = msg_send![class, alloc];
    let view: Option<Retained<AnyObject>> = msg_send![allocated, initWithFrame: bounds];
    let view = view.ok_or_else(|| {
        format!(
            "{} initWithFrame: returned nil",
            class.name().to_string_lossy()
        )
    })?;
    let view: &AnyObject = &view;
    if !liquid {
        let _: () = msg_send![view, setMaterial: NSVisualEffectMaterial::UnderWindowBackground];
        let _: () = msg_send![view, setBlendingMode: BLENDING_BEHIND_WINDOW];
        let _: () = msg_send![view, setState: STATE_FOLLOWS_WINDOW];
    }
    let _: () = msg_send![view, setAutoresizingMask: WIDTH_AND_HEIGHT_SIZABLE];
    let _: () = msg_send![view, setWantsLayer: true];
    let layer: *mut AnyObject = msg_send![view, layer];
    if layer.is_null() {
        return Err(format!(
            "{} made no backing layer",
            class.name().to_string_lossy()
        ));
    }
    let _: () = msg_send![layer, setCornerRadius: CORNER_RADIUS];
    let _: () = msg_send![layer, setMasksToBounds: true];
    let nil: *const AnyObject = std::ptr::null();
    let _: () = msg_send![content_view, addSubview: view, positioned: BELOW, relativeTo: nil];
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{backend, backend_from, class_of, LIQUID, NONE, VIBRANCY};

    #[test]
    fn liquid_glass_wins_over_vibrancy_and_neither_is_named() {
        assert_eq!(backend_from(true, true), Ok(LIQUID));
        assert_eq!(backend_from(true, false), Ok(LIQUID));
        assert_eq!(backend_from(false, true), Ok(VIBRANCY));
        assert_eq!(
            backend_from(false, false),
            Err("neither NSGlassEffectView nor NSVisualEffectView exists on this Mac".to_string())
        );
    }

    #[test]
    fn this_mac_has_a_material_and_its_class() {
        let found = backend();
        assert_ne!(found, NONE, "this Mac attaches no glass");
        let (_, liquid) = class_of(found)
            .unwrap_or_else(|e| panic!("{e}"))
            .unwrap_or_else(|| panic!("{found} names no class"));
        assert_eq!(liquid, found == LIQUID);
    }

    #[test]
    fn none_attaches_nothing_and_an_unknown_backend_is_refused() {
        assert!(matches!(class_of(NONE), Ok(None)));
        assert_eq!(
            class_of("blur").map(|c| c.is_some()),
            Err("\"blur\" is not a glass backend".to_string())
        );
    }

    #[test]
    fn vibrancy_is_always_there_on_a_mac() {
        assert!(matches!(class_of(VIBRANCY), Ok(Some((_, false)))));
    }
}
