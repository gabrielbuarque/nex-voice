#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fn_hold_starts_and_release_finishes_without_triggering_combinations() {
        let mut state = FnTap::default();
        assert_eq!(state.update(true, false), Some(FnAction::Start));
        assert_eq!(state.update(true, false), None);
        assert_eq!(state.update(false, false), Some(FnAction::Finish));
        assert_eq!(state.update(true, false), Some(FnAction::Start));
        assert_eq!(state.update(true, true), Some(FnAction::Cancel));
        assert_eq!(state.update(false, false), None);
        assert_eq!(state.update(false, false), None);
    }
}
#[derive(Default)]
struct FnTap {
    down: bool,
    combined: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FnAction { Start, Finish, Cancel }

impl FnTap {
    fn update(&mut self, down: bool, other_key: bool) -> Option<FnAction> {
        if down {
            if !self.down {
                self.combined = other_key;
                self.down = true;
                return if other_key { None } else { Some(FnAction::Start) };
            }
            self.down = true;
            if other_key && !self.combined {
                self.combined = true;
                return Some(FnAction::Cancel);
            }
            None
        } else {
            let finish = self.down && !self.combined && !other_key;
            self.down = false;
            if finish { Some(FnAction::Finish) } else { None }
        }
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{FnAction, FnTap};
    use std::{ffi::c_void, ptr, sync::atomic::{AtomicBool, Ordering}};
    use tauri::AppHandle;

    static STARTED: AtomicBool = AtomicBool::new(false);

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn CGPreflightListenEventAccess() -> bool;
        fn CGRequestListenEventAccess() -> bool;
        fn CGEventTapCreate(tap: u32, place: u32, options: u32, mask: u64, callback: extern "C" fn(*mut c_void, u32, *mut c_void, *mut c_void) -> *mut c_void, data: *mut c_void) -> *mut c_void;
        fn CGEventTapEnable(tap: *mut c_void, enable: bool);
        fn CGEventGetFlags(event: *mut c_void) -> u64;
        fn CGEventGetIntegerValueField(event: *mut c_void, field: u32) -> i64;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFMachPortCreateRunLoopSource(allocator: *const c_void, port: *mut c_void, order: isize) -> *mut c_void;
        fn CFRunLoopGetCurrent() -> *mut c_void;
        fn CFRunLoopAddSource(run_loop: *mut c_void, source: *mut c_void, mode: *const c_void);
        fn CFRunLoopRun();
        fn CFRelease(value: *const c_void);
        static kCFRunLoopCommonModes: *const c_void;
    }

    struct Context { events: tokio::sync::mpsc::UnboundedSender<FnAction>, state: FnTap, tap: *mut c_void }

    extern "C" fn callback(_: *mut c_void, kind: u32, event: *mut c_void, data: *mut c_void) -> *mut c_void {
        let ctx = unsafe { &mut *(data as *mut Context) };
        if kind == u32::MAX || kind == u32::MAX - 1 {
            unsafe { CGEventTapEnable(ctx.tap, true) };
            if ctx.state.down && !ctx.state.combined { let _ = ctx.events.send(FnAction::Cancel); }
            ctx.state = FnTap::default();
            return event;
        }
        let flags = unsafe { CGEventGetFlags(event) };
        let down = flags & (1 << 23) != 0;
        let keycode = unsafe { CGEventGetIntegerValueField(event, 9) };
        let other_key = kind == 10 || (kind == 12 && keycode != 63);
        if let Some(action) = ctx.state.update(down, other_key) {
            let _ = ctx.events.send(action);
        }
        event
    }

    pub fn authorized() -> bool { unsafe { CGPreflightListenEventAccess() } }
    pub fn request() -> bool { unsafe { CGRequestListenEventAccess() } }

    pub fn start(app: AppHandle) -> Result<(), String> {
        if STARTED.swap(true, Ordering::SeqCst) { return Ok(()); }
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let (events, mut event_rx) = tokio::sync::mpsc::unbounded_channel();
        tauri::async_runtime::spawn(async move {
            while let Some(action) = event_rx.recv().await {
                match action {
                    FnAction::Start => crate::begin_or_finish_listening_inner(app.clone(), true).await,
                    FnAction::Finish => crate::finish_fn_listening(app.clone(), false).await,
                    FnAction::Cancel => crate::finish_fn_listening(app.clone(), true).await,
                }
            }
        });
        std::thread::spawn(move || unsafe {
            let ctx = Box::into_raw(Box::new(Context { events, state: FnTap::default(), tap: ptr::null_mut() }));
            let tap = CGEventTapCreate(1, 0, 1, (1 << 10) | (1 << 12), callback, ctx.cast());
            if tap.is_null() {
                drop(Box::from_raw(ctx));
                STARTED.store(false, Ordering::SeqCst);
                let _ = tx.send(false);
                return;
            }
            (*ctx).tap = tap;
            let source = CFMachPortCreateRunLoopSource(ptr::null(), tap, 0);
            if source.is_null() {
                CFRelease(tap);
                drop(Box::from_raw(ctx));
                STARTED.store(false, Ordering::SeqCst);
                let _ = tx.send(false);
                return;
            }
            CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
            CGEventTapEnable(tap, true);
            let _ = tx.send(true);
            CFRunLoopRun();
            CFRelease(source);
            CFRelease(tap);
            drop(Box::from_raw(ctx));
            STARTED.store(false, Ordering::SeqCst);
        });
        match rx.recv_timeout(std::time::Duration::from_secs(5)) {
            Ok(true) => Ok(()),
            _ => Err("Não foi possível iniciar o atalho Fn.".into()),
        }
    }
}

#[cfg(target_os = "macos")]
pub use macos::{authorized, request, start};
