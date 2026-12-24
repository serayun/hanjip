// 한집 전용 창(12-17, 12-15 카운슬 "브라우저를 빌리지 않고 전용 창, .bat 없이").
// 하는 일은 셋뿐: ① "여는 중" 창을 띄우고 ② 같이 들어 있는 Node로 한집을 켜고(이미 켜져 있으면 그대로)
// ③ 한집이 준 입장권 주소로 이 창을 옮긴다. 한집 본체는 건드리지 않는다. 한집 코드는 "내 한집 폴더"에서 돌고 한집 안의 [업데이트]로 바뀐다.
// 지키는 것: 창은 127.0.0.1만 연다(다른 주소는 윈도 기본 브라우저로), 입장권 주소는 어디에도 적지 않는다,
// 콘솔 창은 안 띄운다, 데이터는 한집이 원래 쓰는 곳(%USERPROFILE%\HanjipData) 그대로.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Arc;
use std::thread;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};

const NO_WINDOW: u32 = 0x0800_0000; // CREATE_NO_WINDOW

// 어느 한집을 켤까(12-17 윤 "설치 파일을 바꾸지 않는 업그레이드"):
// ① 설정 파일 <설정 폴더>\desktop.json {"root": "C:\\Users\\me\\Hanjip"} — 이미 쓰던 한집(그 폴더에 app.js·pc\process.cjs가 있을 때만)
// ② 아니면 "내 한집 폴더"(<내 앱 데이터>\hanjip). 처음엔 설치 파일에 든 한집을 여기로 복사하고, 그 뒤로는 한집 안의 [업데이트]가
//    이 폴더를 바꾼다. 그래서 설치 파일을 다시 받지 않아도 새 버전이 되고, 설치 폴더와 서로 덮어쓰지 않는다.
//    설치 파일에 든 한집이 더 새 버전일 때만(새 설치 파일을 깐 경우) 그걸로 덮는다 — 업데이트로 받은 새 버전을 옛것으로 되돌리지 않음.
fn configured_root(conf: Option<PathBuf>) -> Option<PathBuf> {
    let t = std::fs::read_to_string(conf?.join("desktop.json")).ok()?;
    let v = serde_json::from_str::<serde_json::Value>(&t).ok()?;
    let p = PathBuf::from(v.get("root")?.as_str()?);
    (p.is_absolute() && is_hanjip(&p)).then_some(p)
}

fn is_hanjip(p: &Path) -> bool {
    p.join("app.js").is_file() && p.join("pc").join("process.cjs").is_file() && p.join("package.json").is_file()
}

// package.json "version": "1.13.2" → (1, 13, 2). 못 읽으면 (0, 0, 0)
fn version_of(dir: &Path) -> (u64, u64, u64) {
    let v = std::fs::read_to_string(dir.join("package.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|j| j.get("version").and_then(|x| x.as_str()).map(String::from))
        .unwrap_or_default();
    let n: Vec<u64> = v.split('.').map(|x| x.parse().unwrap_or(0)).collect();
    (n.first().copied().unwrap_or(0), n.get(1).copied().unwrap_or(0), n.get(2).copied().unwrap_or(0))
}

// 한집 업데이트와 같은 규칙: 데이터·Git·의존성 폴더는 건너뛴다. 덮어쓰기만 하고 지우지는 않는다.
fn copy_over(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let name = e.file_name();
        if matches!(name.to_str(), Some(".local" | ".git" | "node_modules" | "HanjipData")) {
            continue;
        }
        let ty = e.file_type()?;
        if ty.is_symlink() {
            continue;
        }
        if ty.is_dir() {
            copy_over(&e.path(), &to.join(&name))?;
        } else {
            std::fs::copy(e.path(), to.join(&name))?;
        }
    }
    Ok(())
}

fn hanjip_root(res: &Path, conf: Option<PathBuf>, data: Option<PathBuf>) -> PathBuf {
    if let Some(p) = configured_root(conf) {
        return p;
    }
    let bundled = res.join("hanjip");
    let Some(mine) = data.map(|d| d.join("hanjip")) else { return bundled };
    let fresh = !is_hanjip(&mine);
    if fresh || version_of(&bundled) > version_of(&mine) {
        // package.json은 마지막에: 복사가 중간에 끊기면 다음에 다시 "더 새 버전"으로 보여 다시 복사한다
        let pj = mine.join("package.json");
        if !fresh {
            let _ = std::fs::remove_file(&pj);
        }
        if copy_over(&bundled, &mine).is_err() || !is_hanjip(&mine) {
            return bundled;
        }
    }
    mine
}

fn node_cmd(res: &Path, root: &Path, args: &[&str]) -> Command {
    let node = res.join("node").join(if cfg!(windows) { "node.exe" } else { "node" });
    let mut c = Command::new(node);
    c.args(args).current_dir(root);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = NO_WINDOW;
    c
}

fn is_loopback(u: &Url) -> bool {
    u.scheme() == "http" && u.host_str() == Some("127.0.0.1") && u.username().is_empty() && u.password().is_none()
}

// 한집 주소인가: 확인된 한집 포트(home)의 http://127.0.0.1:<포트>/... 만. 쿠키는 포트를 안 가리니까 다른 포트로는 창이 못 가게(세라 #6235)
fn is_home(u: &Url, home: &AtomicU16) -> bool {
    let p = home.load(Ordering::SeqCst);
    p != 0 && is_loopback(u) && u.port() == Some(p)
}

// 껍데기 안 화면(여는 중·실패 안내)
fn is_shell(u: &Url) -> bool {
    matches!(u.scheme(), "tauri" | "about" | "data") || (u.scheme() == "http" && u.host_str() == Some("tauri.localhost")) || (u.scheme() == "https" && u.host_str() == Some("tauri.localhost"))
}

// 밖 주소(http·https만)는 윈도 기본 브라우저로. 다른 형식(file:·javascript: 등)은 아무것도 안 함.
fn open_outside(u: &Url) {
    if !matches!(u.scheme(), "http" | "https") {
        return;
    }
    let s = u.as_str().to_string();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("explorer.exe").arg(&s).creation_flags(NO_WINDOW).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(&s).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(&s).spawn();
    }
}

// 한집 확인은 Node 쪽 `url` 명령이 한다(입장권을 아는 한집만 맞는 답을 만듦 — 세라 #6235). 확인 못 한 주소로는 절대 안 간다.
// (`url`이 없는 아주 옛 판은 열지 않고 안내 화면을 보여 준다 — 입장권·쿠키를 확인 안 된 포트로 보내지 않으려고)
fn start_and_find(res: &PathBuf, root: &PathBuf) -> Result<Url, String> {
    // start: 이미 켜져 있으면 한집이 스스로 알아서 끝난다(같은 포트 두 번 못 염)
    node_cmd(res, root, &["pc/process.cjs", "start"]).status().map_err(|e| format!("node: {e}"))?;
    // url-proven: 진짜 한집 확인 뒤에만 주소를 내는 이름. 확인 없이 `url`을 내던 옛 판은 이 이름을 몰라 실패 → 입장권을 안 받는다(세라 1.14.0 검증 P1)
    let out = node_cmd(res, root, &["pc/process.cjs", "url-proven"]).output().map_err(|e| format!("node: {e}"))?;
    let line = String::from_utf8_lossy(&out.stdout).trim().to_string();
    match Url::parse(&line) {
        Ok(url) if out.status.success() && is_loopback(&url) && url.port().is_some() => Ok(url),
        _ => Err("not-up".into()),
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let home = Arc::new(AtomicU16::new(0));
            let (h1, h2, h3) = (home.clone(), home.clone(), home.clone());
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Hanjip")
                .inner_size(1320.0, 860.0)
                .min_inner_size(420.0, 520.0)
                .center()
                .on_navigation(move |u| {
                    if is_home(u, &h1) {
                        true
                    } else if is_shell(u) {
                        // 한집이 열린 뒤에는 껍데기(여는 중) 화면으로 돌아가지 않는다 — 뒤로 가기(백스페이스·마우스 뒤 단추)로
                        // 여는 중 화면에 갇히던 문제(윤 12-21 새 계정 시험: 멤버 추가 뒤 백스페이스 → "한집을 여는 중이에요"에서 멈춤)
                        h1.load(Ordering::SeqCst) == 0
                    } else {
                        open_outside(u);
                        false
                    }
                })
                .on_new_window(move |u, _| {
                    // 새 창(target=_blank·window.open): 확인된 한집 주소면 같은 쿠키를 쓰는 새 한집 창, 밖이면 기본 브라우저.
                    // 새 창도 확인된 포트 밖으로는 못 간다(Allow로 만든 창은 같은 웹뷰 설정을 물려받지 않을 수 있어 Allow는 첫 주소만 본다)
                    if is_home(&u, &h2) {
                        return NewWindowResponse::Allow;
                    }
                    open_outside(&u);
                    NewWindowResponse::Deny
                })
                .build()?;
            let res = app.path().resource_dir()?;
            let conf = app.path().app_config_dir().ok();
            let data = app.path().app_local_data_dir().ok();
            thread::spawn(move || match start_and_find(&res, &hanjip_root(&res, conf, data)) {
                Ok(url) => {
                    h3.store(url.port().unwrap_or(0), Ordering::SeqCst);
                    let _ = win.navigate(url);
                }
                Err(why) => {
                    let code = if why.starts_with("node") { "node" } else { "up" };
                    let _ = win.eval(&format!("window.hjFail && window.hjFail('{code}')"));
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("hanjip window");
}
