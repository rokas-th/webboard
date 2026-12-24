use tauri::ipc::InvokeBody;
use webboard_core::error::Result;
use webboard_core::CommandError;

#[cfg(target_os = "android")]
pub(crate) use base64_bytes as bytes;
#[cfg(not(target_os = "android"))]
pub(crate) use raw_bytes as bytes;

#[cfg(not(target_os = "android"))]
pub(crate) fn raw_bytes(body: &InvokeBody, cmd: &str, code: &str) -> Result<Vec<u8>> {
    match body {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err(CommandError::new(code, format!("{cmd} expects raw bytes"))),
    }
}

// Tauri on Android delivers every request body as JSON, so the page sends its bytes as text there.
#[cfg(any(target_os = "android", test))]
pub(crate) fn base64_bytes(body: &InvokeBody, cmd: &str, code: &str) -> Result<Vec<u8>> {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    let text = match body {
        InvokeBody::Json(serde_json::Value::Object(args)) if args.len() == 1 => {
            args.get("bytes").and_then(|bytes| bytes.as_str())
        }
        _ => None,
    }
    .ok_or_else(|| {
        CommandError::new(
            code,
            format!("{cmd} expects one argument, bytes, as base64 text"),
        )
    })?;
    STANDARD
        .decode(text)
        .map_err(|e| CommandError::new(code, format!("{cmd} got bytes that are not base64: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[derive(serde::Deserialize)]
    struct Vector {
        bytes: Vec<u8>,
        base64: String,
    }

    fn vectors() -> Vec<Vector> {
        serde_json::from_str(include_str!("../../../src/test/fixtures/base64.json")).unwrap()
    }

    fn refused(body: Value) -> String {
        let e = base64_bytes(&InvokeBody::Json(body), "store_append", "store.io").unwrap_err();
        assert_eq!(e.code, "store.io");
        e.message
    }

    #[test]
    fn the_text_the_page_writes_reads_back_byte_for_byte() {
        let vectors = vectors();
        assert!(vectors.iter().any(|v| v.bytes.len() == 256));
        vectors.into_iter().for_each(|Vector { bytes, base64 }| {
            let body = InvokeBody::Json(json!({ "bytes": base64 }));
            assert_eq!(
                base64_bytes(&body, "store_append", "store.io"),
                Ok(bytes),
                "{base64}"
            );
        });
    }

    #[test]
    fn text_that_is_not_strict_base64_is_refused_by_name() {
        [
            "AAA", "AA", "A", "AA=", "AA=A", "AAAA=", "AB==", "AAAA\n", " AAAA", "_-__", "AA*A",
        ]
        .into_iter()
        .for_each(|bad| {
            let message = refused(json!({ "bytes": bad }));
            assert!(
                message.starts_with("store_append got bytes that are not base64: "),
                "{bad:?}: {message}"
            );
        });
    }

    #[test]
    fn anything_but_one_text_argument_is_refused() {
        [
            json!({}),
            json!(null),
            json!([0, 1, 2]),
            json!("AAAA"),
            json!({ "bytes": [0, 1, 2] }),
            json!({ "bytes": null }),
            json!({ "bytes": "AAAA", "doc": "p1" }),
            json!({ "text": "AAAA" }),
        ]
        .into_iter()
        .for_each(|bad| {
            assert_eq!(
                refused(bad.clone()),
                "store_append expects one argument, bytes, as base64 text",
                "{bad}"
            )
        });
        assert_eq!(
            base64_bytes(&InvokeBody::Raw(vec![1]), "plan_export", "file.io"),
            Err(CommandError::new(
                "file.io",
                "plan_export expects one argument, bytes, as base64 text"
            ))
        );
    }

    #[test]
    fn raw_bytes_take_no_json() {
        assert_eq!(
            raw_bytes(&InvokeBody::Raw(vec![0, 255]), "store_append", "store.io"),
            Ok(vec![0, 255])
        );
        assert_eq!(
            raw_bytes(
                &InvokeBody::Json(json!({ "bytes": "AAAA" })),
                "store_compact",
                "store.io"
            ),
            Err(CommandError::new(
                "store.io",
                "store_compact expects raw bytes"
            ))
        );
    }
}
