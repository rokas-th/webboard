use std::ffi::{c_void, OsStr};

use gtk::glib::translate::ToGlibPtr;
use gtk::prelude::*;
use wayland_client::backend::{Backend, InvalidId, ObjectId};
use wayland_client::globals::{registry_queue_init, GlobalListContents};
use wayland_client::protocol::{wl_compositor, wl_region, wl_registry, wl_surface};
use wayland_client::{delegate_noop, Connection, Dispatch, Proxy, QueueHandle, WEnum};

pub mod ext_bg {
    use wayland_client;
    use wayland_client::protocol::*;

    pub mod __interfaces {
        use wayland_client::protocol::__interfaces::*;
        wayland_scanner::generate_interfaces!("protocols/ext-background-effect-v1.xml");
    }
    use self::__interfaces::*;

    wayland_scanner::generate_client_code!("protocols/ext-background-effect-v1.xml");
}

use ext_bg::ext_background_effect_manager_v1::{self as manager_v1, ExtBackgroundEffectManagerV1};
use ext_bg::ext_background_effect_surface_v1::{self as effect_v1, ExtBackgroundEffectSurfaceV1};

pub const BLUR: &str = "blur";
pub const NONE: &str = "none";

const MANAGER: &str = "ext_background_effect_manager_v1";
const BLUR_CAPABILITY: u32 = 1;
const WAYLAND_DISPLAY: &str = "GdkWaylandDisplay";

extern "C" {
    fn gdk_wayland_display_get_wl_display(display: *mut c_void) -> *mut c_void;
    fn gdk_wayland_window_get_wl_surface(window: *mut c_void) -> *mut c_void;
}

fn intent_from(
    wayland_display: Option<&OsStr>,
    gdk_backend: Option<&OsStr>,
) -> Result<&'static str, String> {
    let display = wayland_display.filter(|d| !d.is_empty());
    let backends = gdk_backend
        .filter(|b| !b.is_empty())
        .map(OsStr::to_string_lossy);
    let first = backends
        .as_deref()
        .map(|all| all.split_once(',').map_or(all, |(first, _)| first).trim());
    match (first, display) {
        (Some("wayland"), _) | (None | Some("*"), Some(_)) => Ok(BLUR),
        (None | Some("*"), None) => {
            Err("WAYLAND_DISPLAY is not set, so this is no Wayland session".to_string())
        }
        (Some(_), Some(display)) => Err(format!(
            "GDK_BACKEND is {:?}, so GTK does not open the Wayland display {display:?} first",
            backends.as_deref().unwrap_or_default()
        )),
        (Some(_), None) => Err(format!(
            "GDK_BACKEND is {:?} and WAYLAND_DISPLAY is not set, so GTK opens no Wayland display",
            backends.as_deref().unwrap_or_default()
        )),
    }
}

pub(crate) fn intent() -> Result<&'static str, String> {
    intent_from(
        std::env::var_os("WAYLAND_DISPLAY").as_deref(),
        std::env::var_os("GDK_BACKEND").as_deref(),
    )
}

pub fn backend() -> &'static str {
    match intent() {
        Ok(name) => name,
        Err(reason) => {
            eprintln!("glass: {reason}; WebBoard runs flat");
            NONE
        }
    }
}

fn wants_blur(backend: &str) -> Result<bool, String> {
    match backend {
        BLUR => Ok(true),
        NONE => Ok(false),
        other => Err(format!("{other:?} is not a glass backend")),
    }
}

fn blur_offered(capabilities: Option<u32>) -> Result<(), String> {
    match capabilities {
        None => Err(format!("the compositor sent no capabilities for {MANAGER}")),
        Some(bits) if bits & BLUR_CAPABILITY != 0 => Ok(()),
        Some(bits) => Err(format!(
            "the compositor offers {MANAGER} without blur (capabilities {bits:#x})"
        )),
    }
}

fn sent<T>(what: &str, result: Result<T, InvalidId>) -> Result<T, String> {
    result.map_err(|e| format!("{what} did not reach the compositor: {e}"))
}

#[derive(Default)]
struct State {
    capabilities: Option<u32>,
}

impl Dispatch<wl_registry::WlRegistry, GlobalListContents> for State {
    fn event(
        _: &mut Self,
        _: &wl_registry::WlRegistry,
        _: wl_registry::Event,
        _: &GlobalListContents,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }
}

impl Dispatch<ExtBackgroundEffectManagerV1, ()> for State {
    fn event(
        state: &mut Self,
        _: &ExtBackgroundEffectManagerV1,
        event: manager_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        let manager_v1::Event::Capabilities { flags } = event;
        state.capabilities = Some(match flags {
            WEnum::Value(value) => value.bits(),
            WEnum::Unknown(raw) => raw,
        });
    }
}

delegate_noop!(State: ignore ExtBackgroundEffectSurfaceV1);
delegate_noop!(State: ignore wl_compositor::WlCompositor);
delegate_noop!(State: ignore wl_region::WlRegion);
delegate_noop!(State: ignore wl_surface::WlSurface);

pub fn attach(window: &tauri::WebviewWindow, backend: &str) -> Result<(), String> {
    let blur = wants_blur(backend)?;
    let gtk_window = window
        .gtk_window()
        .map_err(|e| format!("the main window has no GTK window: {e}"))?;
    gtk_window.set_app_paintable(false);
    if !blur {
        return Ok(());
    }
    let gdk_window = gtk_window
        .window()
        .ok_or_else(|| "the main GTK window is not realised".to_string())?;
    let display = WidgetExt::display(&gtk_window);
    let kind = display.type_().name();
    if kind != WAYLAND_DISPLAY {
        return Err(format!("GDK opened a {kind}, not a Wayland display"));
    }
    let display_ptr: *mut gtk::gdk::ffi::GdkDisplay =
        ToGlibPtr::<*mut gtk::gdk::ffi::GdkDisplay>::to_glib_none(&display).0;
    let window_ptr: *mut gtk::gdk::ffi::GdkWindow =
        ToGlibPtr::<*mut gtk::gdk::ffi::GdkWindow>::to_glib_none(&gdk_window).0;
    let (wl_display, wl_surface) = unsafe {
        (
            gdk_wayland_display_get_wl_display(display_ptr.cast()),
            gdk_wayland_window_get_wl_surface(window_ptr.cast()),
        )
    };
    if wl_display.is_null() {
        return Err("GDK's Wayland display has no wl_display".to_string());
    }
    if wl_surface.is_null() {
        return Err("the main GDK window has no wl_surface".to_string());
    }
    unsafe { attach_blur(wl_display, wl_surface) }?;
    eprintln!("glass: attached the {MANAGER} blur");
    Ok(())
}

unsafe fn attach_blur(wl_display: *mut c_void, wl_surface: *mut c_void) -> Result<(), String> {
    let conn = Connection::from_backend(Backend::from_foreign_display(wl_display.cast()));
    let (globals, mut queue) = registry_queue_init::<State>(&conn)
        .map_err(|e| format!("the Wayland registry did not answer: {e}"))?;
    let qh = queue.handle();
    let manager: ExtBackgroundEffectManagerV1 = globals
        .bind(&qh, 1..=1, ())
        .map_err(|e| format!("the compositor does not offer {MANAGER} ({e})"))?;
    let compositor: wl_compositor::WlCompositor = globals
        .bind(&qh, 1..=6, ())
        .map_err(|e| format!("the compositor does not offer wl_compositor ({e})"))?;
    let mut state = State::default();
    queue
        .roundtrip(&mut state)
        .map_err(|e| format!("the Wayland roundtrip for {MANAGER} failed: {e}"))?;
    if let Err(reason) = blur_offered(state.capabilities) {
        manager
            .send_request(manager_v1::Request::Destroy)
            .map_err(|e| format!("{reason}, and releasing {MANAGER} failed: {e}"))?;
        conn.flush()
            .map_err(|e| format!("{reason}, and releasing {MANAGER} failed: {e}"))?;
        return Err(reason);
    }
    let id = ObjectId::from_ptr(wl_surface::WlSurface::interface(), wl_surface.cast())
        .map_err(|e| format!("GDK's wl_surface is not a Wayland object: {e}"))?;
    let surface = wl_surface::WlSurface::from_id(&conn, id)
        .map_err(|e| format!("GDK's wl_surface cannot be used on its own connection: {e}"))?;
    let effect: ExtBackgroundEffectSurfaceV1 = sent(
        "the request for the window's blur object",
        manager.send_constructor(
            manager_v1::Request::GetBackgroundEffect {
                surface: surface.clone(),
            },
            qh.make_data::<ExtBackgroundEffectSurfaceV1, ()>(()),
        ),
    )?;
    let region: wl_region::WlRegion = sent(
        "the request for the blur region",
        compositor.send_constructor(
            wl_compositor::Request::CreateRegion {},
            qh.make_data::<wl_region::WlRegion, ()>(()),
        ),
    )?;
    sent(
        "the size of the blur region",
        region.send_request(wl_region::Request::Add {
            x: 0,
            y: 0,
            width: i32::MAX / 2,
            height: i32::MAX / 2,
        }),
    )?;
    sent(
        "the blur region",
        effect.send_request(effect_v1::Request::SetBlurRegion {
            region: Some(region.clone()),
        }),
    )?;
    sent(
        "the release of the blur region",
        region.send_request(wl_region::Request::Destroy),
    )?;
    sent(
        "the commit of the blur",
        surface.send_request(wl_surface::Request::Commit),
    )?;
    queue
        .roundtrip(&mut state)
        .map_err(|e| format!("the compositor did not accept the blur: {e}"))?;
    if !effect.is_alive() {
        return Err("the compositor no longer knows the window's blur object".to_string());
    }
    std::mem::forget(effect);
    std::mem::forget(manager);
    std::mem::forget(queue);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{blur_offered, intent_from, wants_blur, BLUR};
    use std::ffi::OsStr;

    fn intent(display: Option<&str>, backend: Option<&str>) -> Result<&'static str, String> {
        intent_from(display.map(OsStr::new), backend.map(OsStr::new))
    }

    #[test]
    fn a_wayland_session_intends_the_blur() {
        assert_eq!(intent(Some("wayland-0"), None), Ok(BLUR));
        assert_eq!(intent(Some("wayland-1"), Some("")), Ok(BLUR));
        assert_eq!(intent(Some("wayland-0"), Some("wayland")), Ok(BLUR));
        assert_eq!(intent(Some("wayland-0"), Some("wayland,x11")), Ok(BLUR));
        assert_eq!(intent(Some("wayland-0"), Some("*")), Ok(BLUR));
        assert_eq!(intent(None, Some("wayland")), Ok(BLUR));
        assert_eq!(intent(Some(""), Some("wayland,x11")), Ok(BLUR));
    }

    #[test]
    fn an_x11_session_or_gtk_forced_onto_x11_intends_none_and_says_why() {
        assert_eq!(
            intent(None, None),
            Err("WAYLAND_DISPLAY is not set, so this is no Wayland session".to_string())
        );
        assert_eq!(
            intent(Some(""), Some("*")),
            Err("WAYLAND_DISPLAY is not set, so this is no Wayland session".to_string())
        );
        assert_eq!(
            intent(None, Some("x11")),
            Err(
                "GDK_BACKEND is \"x11\" and WAYLAND_DISPLAY is not set, so GTK opens no Wayland display"
                    .to_string()
            )
        );
        assert_eq!(
            intent(Some("wayland-0"), Some("x11")),
            Err(
                "GDK_BACKEND is \"x11\", so GTK does not open the Wayland display \"wayland-0\" first"
                    .to_string()
            )
        );
        assert_eq!(
            intent(Some("wayland-0"), Some("x11,wayland")),
            Err(
                "GDK_BACKEND is \"x11,wayland\", so GTK does not open the Wayland display \"wayland-0\" first"
                    .to_string()
            )
        );
    }

    #[test]
    fn only_blur_and_none_are_linux_backends() {
        assert_eq!(wants_blur("blur"), Ok(true));
        assert_eq!(wants_blur("none"), Ok(false));
        assert_eq!(
            wants_blur("liquid"),
            Err("\"liquid\" is not a glass backend".to_string())
        );
    }

    #[test]
    fn the_blur_attaches_only_when_the_compositor_offers_it() {
        assert_eq!(blur_offered(Some(1)), Ok(()));
        assert_eq!(blur_offered(Some(3)), Ok(()));
        assert_eq!(
            blur_offered(Some(0)),
            Err(
                "the compositor offers ext_background_effect_manager_v1 without blur (capabilities 0x0)"
                    .to_string()
            )
        );
        assert_eq!(
            blur_offered(Some(2)),
            Err(
                "the compositor offers ext_background_effect_manager_v1 without blur (capabilities 0x2)"
                    .to_string()
            )
        );
        assert_eq!(
            blur_offered(None),
            Err(
                "the compositor sent no capabilities for ext_background_effect_manager_v1"
                    .to_string()
            )
        );
    }

    fn body_of(item: &str) -> &'static str {
        include_str!("glass_linux.rs")
            .split_once("#[cfg(test)]")
            .map(|(code, _)| code)
            .and_then(|code| code.split_once(item))
            .and_then(|(_, rest)| rest.split_once("\n}\n"))
            .map(|(body, _)| body)
            .unwrap_or_else(|| panic!("glass_linux.rs does not define {item}"))
    }

    #[test]
    fn gtk_paints_the_ground_for_every_backend_before_the_blur_is_tried() {
        let attach = body_of("pub fn attach(");
        let unpainted = attach.find("gtk_window.set_app_paintable(false);").expect(
            "attach leaves the window app-paintable, so tao's draw handler paints the ground white",
        );
        let none_returns = attach
            .find("if !blur {")
            .expect("attach does not return early for none");
        assert!(
            unpainted < none_returns,
            "attach hands the ground back to GTK only when it tries the blur"
        );
    }

    #[test]
    fn every_blur_request_is_checked_and_the_compositor_answers_before_blur_is_reported() {
        let blur = body_of("unsafe fn attach_blur(");
        [
            ".get_background_effect(",
            ".create_region(",
            ".set_blur_region(",
            ".add(",
            ".commit()",
            ".destroy()",
        ]
        .into_iter()
        .for_each(|unchecked| {
            assert!(
                !blur.contains(unchecked),
                "attach_blur sends {unchecked} through a generated method that drops its error"
            )
        });
        let committed = blur
            .find("wl_surface::Request::Commit")
            .expect("attach_blur does not commit the blur");
        let answered = blur
            .rfind(".roundtrip(&mut state)")
            .expect("attach_blur never waits for the compositor");
        let alive = blur
            .find("effect.is_alive()")
            .expect("attach_blur does not check that the blur object survived");
        assert!(committed < answered && answered < alive);
    }
}
