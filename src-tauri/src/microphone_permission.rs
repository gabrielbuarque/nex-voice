#[cfg(test)]
mod tests {
    use super::permission_status;

    #[test]
    fn distinguishes_microphone_permission_states() {
        assert_eq!(permission_status(0), "notDetermined");
        assert_eq!(permission_status(1), "restricted");
        assert_eq!(permission_status(2), "denied");
        assert_eq!(permission_status(3), "authorized");
        assert_eq!(permission_status(99), "restricted");
    }

    #[test]
    fn reads_system_microphone_permission() {
        assert!(matches!(super::status(), "notDetermined" | "restricted" | "denied" | "authorized"));
    }
}
use block2::RcBlock;
use objc2::{class, msg_send, runtime::Bool};
use objc2_foundation::ns_string;

#[link(name = "AVFoundation", kind = "framework")]
extern "C" {}

fn permission_status(status: isize) -> &'static str {
    match status {
        0 => "notDetermined",
        2 => "denied",
        3 => "authorized",
        _ => "restricted",
    }
}

pub fn status() -> &'static str {
    let status: isize = unsafe { msg_send![class!(AVCaptureDevice), authorizationStatusForMediaType: ns_string!("soun")] };
    permission_status(status)
}

pub async fn request() -> &'static str {
    if status() == "notDetermined" {
        let (tx, rx) = tokio::sync::oneshot::channel();
        {
            let tx = std::sync::Mutex::new(Some(tx));
            let callback = RcBlock::new(move |_: Bool| {
                if let Some(tx) = tx.lock().unwrap().take() {
                    let _ = tx.send(());
                }
            });
            unsafe {
                let _: () = msg_send![class!(AVCaptureDevice), requestAccessForMediaType: ns_string!("soun"), completionHandler: &*callback];
            }
        }
        let _ = rx.await;
    }
    status()
}

