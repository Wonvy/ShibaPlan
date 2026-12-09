use base64::Engine;
use chrono::{DateTime, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::{resolve_data_dir, write_log_line};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CalDavCalendarInfo {
    pub url: String,
    pub display_name: String,
    pub color: Option<String>,
    pub supports_vevent: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CalDavDiscoveryResult {
    pub principal_url: String,
    pub calendar_home_url: String,
    pub calendars: Vec<CalDavCalendarInfo>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSyncEventInput {
    pub uid: String,
    pub summary: String,
    #[serde(default)]
    pub description: Option<String>,
    pub due_date: String, // YYYY-MM-DD
    #[serde(default)]
    pub start_time: Option<String>, // HH:mm
    #[serde(default)]
    pub duration_minutes: Option<i64>,
    #[serde(default)]
    pub reminder_minutes: Option<i64>,
    #[serde(default)]
    pub all_day_reminder_hour: Option<i64>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub source_kind: String, // "task" | "memo"
    #[serde(default)]
    pub rrule: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PulledCalendarEvent {
    pub uid: String,
    pub action: String, // "upsert" | "deleted"
    pub summary: String,
    pub description: Option<String>,
    pub due_date: String, // YYYY-MM-DD
    pub start_time: Option<String>, // HH:mm
    pub duration_minutes: Option<i64>,
    pub href: String,
    pub etag: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CalDavSyncResult {
    pub ok: bool,
    pub created_or_updated: usize,
    pub deleted: usize,
    pub unchanged: usize,
    pub pulled_upserted: usize,
    pub pulled_deleted: usize,
    pub failed: usize,
    pub errors: Vec<String>,
    pub pulled_events: Vec<PulledCalendarEvent>,
    pub synced_at: String,
}

#[derive(Debug, Serialize, Deserialize, Default, Clone)]
struct SyncedEventRecord {
    hash: String,
    href: String,
    #[serde(default)]
    etag: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct CalendarSyncStateFile {
    // Keyed by normalized calendar collection URL
    calendars: HashMap<String, HashMap<String, SyncedEventRecord>>,
}

struct TempFileGuard {
    path: PathBuf,
}

impl TempFileGuard {
    fn new(prefix: &str, ext: &str) -> PathBuf {
        let id = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        std::env::temp_dir().join(format!("shibaplan_{}_{}_{}.{}", prefix, pid, id, ext))
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

struct HttpResponse {
    status: u16,
    #[allow(dead_code)]
    headers: HashMap<String, String>,
    body: String,
    final_url: String,
}

fn apply_no_window(_cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        _cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
}

fn extract_origin(url: &str) -> Option<String> {
    let scheme_end = url.find("://")?;
    let rest = &url[scheme_end + 3..];
    let authority_end = rest.find('/').unwrap_or(rest.len());
    Some(format!(
        "{}{}",
        &url[..scheme_end + 3],
        &rest[..authority_end]
    ))
}

fn extract_host(url: &str) -> Option<String> {
    let scheme_end = url.find("://")?;
    let rest = &url[scheme_end + 3..];
    let authority = &rest[..rest.find('/').unwrap_or(rest.len())];
    let host_port = authority.rsplit('@').next().unwrap_or(authority);
    let host = host_port.split(':').next().unwrap_or(host_port);
    if host.is_empty() {
        None
    } else {
        Some(host.to_ascii_lowercase())
    }
}

fn should_forward_auth_on_redirect(from_url: &str, to_url: &str) -> bool {
    let (Some(from_host), Some(to_host)) = (extract_host(from_url), extract_host(to_url)) else {
        return false;
    };
    if from_host == to_host {
        return true;
    }
    // Allow redirect across same parent domain over HTTPS (e.g., caldav.icloud.com -> p123-caldav.icloud.com)
    if to_url.starts_with("https://") {
        let from_parts: Vec<&str> = from_host.split('.').collect();
        let to_parts: Vec<&str> = to_host.split('.').collect();
        if from_parts.len() >= 2 && to_parts.len() >= 2 {
            let from_root = &from_parts[from_parts.len() - 2..];
            let to_root = &to_parts[to_parts.len() - 2..];
            return from_root == to_root;
        }
    }
    false
}

fn resolve_url(base: &str, href: &str) -> String {
    let trimmed = href.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return trimmed.to_string();
    }
    let Some(origin) = extract_origin(base) else {
        return trimmed.to_string();
    };
    if trimmed.starts_with("//") {
        let scheme = base.split("://").next().unwrap_or("https");
        return format!("{}:{}", scheme, trimmed);
    }
    if trimmed.starts_with('/') {
        return format!("{}{}", origin, trimmed);
    }
    let base_no_query = base.split('?').next().unwrap_or(base);
    let dir = match base_no_query.rfind('/') {
        Some(idx) if idx > origin.len() => &base_no_query[..=idx],
        _ => return format!("{}/{}", origin, trimmed),
    };
    format!("{}{}", dir, trimmed)
}

fn escape_curl_config_value(val: &str) -> String {
    let mut out = String::with_capacity(val.len() + 2);
    out.push('"');
    for ch in val.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\r' | '\n' => {}
            _ => out.push(ch),
        }
    }
    out.push('"');
    out
}

fn parse_http_headers(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    // Handle multiple header blocks (e.g. 100 Continue) by taking the last block
    let blocks: Vec<&str> = raw.split("\r\n\r\n").collect();
    let last_block = blocks
        .iter()
        .rev()
        .find(|b| !b.trim().is_empty())
        .copied()
        .unwrap_or(raw);
    for line in last_block.lines() {
        if let Some((k, v)) = line.split_once(':') {
            map.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    map
}

fn caldav_http_request(
    method: &str,
    url: &str,
    username: &str,
    password: &str,
    extra_headers: &[(&str, &str)],
    body: Option<&str>,
) -> Result<HttpResponse, String> {
    let mut current_url = url.trim().to_string();
    if !current_url.starts_with("http://") && !current_url.starts_with("https://") {
        return Err("CalDAV 服务器地址必须以 http:// 或 https:// 开头".to_string());
    }

    let auth_raw = format!("{}:{}", username.trim(), password);
    let auth_b64 = base64::engine::general_purpose::STANDARD.encode(auth_raw.as_bytes());
    let auth_header = format!("Authorization: Basic {}", auth_b64);

    let curl_bin = if cfg!(target_os = "windows") {
        "curl.exe"
    } else {
        "curl"
    };

    let body_file_guard = if let Some(b) = body {
        let path = TempFileGuard::new("caldav_req", "tmp");
        fs::write(&path, b.as_bytes()).map_err(|e| format!("写入临时请求文件失败: {}", e))?;
        Some(TempFileGuard { path })
    } else {
        None
    };

    let mut include_auth = true;

    for _hop in 0..6 {
        let hdr_guard = TempFileGuard {
            path: TempFileGuard::new("caldav_hdr", "tmp"),
        };
        let out_guard = TempFileGuard {
            path: TempFileGuard::new("caldav_out", "tmp"),
        };

        let mut cfg = String::new();
        cfg.push_str(&format!("url = {}\n", escape_curl_config_value(&current_url)));
        cfg.push_str(&format!("request = {}\n", escape_curl_config_value(method)));
        cfg.push_str("silent\n");
        cfg.push_str("show-error\n");
        cfg.push_str("connect-timeout = 15\n");
        cfg.push_str("max-time = 35\n");
        cfg.push_str(&format!(
            "dump-header = {}\n",
            escape_curl_config_value(&hdr_guard.path.to_string_lossy())
        ));
        cfg.push_str(&format!(
            "output = {}\n",
            escape_curl_config_value(&out_guard.path.to_string_lossy())
        ));
        cfg.push_str("write-out = \"%{http_code}\"\n");
        cfg.push_str("header = \"User-Agent: ShibaPlan/1.0\"\n");

        if include_auth {
            cfg.push_str(&format!("header = {}\n", escape_curl_config_value(&auth_header)));
        }
        for (k, v) in extra_headers {
            cfg.push_str(&format!(
                "header = {}\n",
                escape_curl_config_value(&format!("{}: {}", k, v))
            ));
        }
        if let Some(ref bf) = body_file_guard {
            cfg.push_str(&format!(
                "data-binary = {}\n",
                escape_curl_config_value(&format!("@{}", bf.path.to_string_lossy()))
            ));
        }

        let mut cmd = Command::new(curl_bin);
        apply_no_window(&mut cmd);
        cmd.arg("-K")
            .arg("-")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("无法启动系统 curl 发起 CalDAV 请求: {}", e))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(cfg.as_bytes())
                .map_err(|e| format!("写入 CalDAV 请求配置失败: {}", e))?;
        }

        let output = child
            .wait_with_output()
            .map_err(|e| format!("等待 CalDAV 响应失败: {}", e))?;

        let status_str = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr_str = String::from_utf8_lossy(&output.stderr).trim().to_string();

        if !output.status.success() && status_str.is_empty() {
            return Err(format!(
                "CalDAV 网络请求失败: {}",
                if stderr_str.is_empty() {
                    "无法连接服务器".to_string()
                } else {
                    stderr_str
                }
            ));
        }

        let status: u16 = status_str.parse().unwrap_or(0);
        if status == 0 {
            return Err(format!(
                "CalDAV 连接失败: {}",
                if stderr_str.is_empty() {
                    "未收到有效 HTTP 状态码".to_string()
                } else {
                    stderr_str
                }
            ));
        }

        let raw_headers = fs::read_to_string(&hdr_guard.path).unwrap_or_default();
        let headers = parse_http_headers(&raw_headers);
        let resp_body = fs::read_to_string(&out_guard.path).unwrap_or_default();

        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            if let Some(loc) = headers.get("location") {
                let next_url = resolve_url(&current_url, loc);
                include_auth = include_auth && should_forward_auth_on_redirect(&current_url, &next_url);
                current_url = next_url;
                continue;
            }
        }

        return Ok(HttpResponse {
            status,
            headers,
            body: resp_body,
            final_url: current_url,
        });
    }

    Err("CalDAV 重定向次数过多".to_string())
}

// ---------------------------------------------------------------------------
// Namespace-agnostic XML helpers for CalDAV PROPFIND responses
// ---------------------------------------------------------------------------

fn decode_xml_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            if let Some(semi_rel) = input[i..].find(';') {
                let entity = &input[i + 1..i + semi_rel];
                let replaced = match entity {
                    "amp" => Some("&".to_string()),
                    "lt" => Some("<".to_string()),
                    "gt" => Some(">".to_string()),
                    "quot" => Some("\"".to_string()),
                    "apos" => Some("'".to_string()),
                    s if s.starts_with("#x") || s.starts_with("#X") => {
                        u32::from_str_radix(&s[2..], 16)
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string())
                    }
                    s if s.starts_with('#') => s[1..]
                        .parse::<u32>()
                        .ok()
                        .and_then(char::from_u32)
                        .map(|c| c.to_string()),
                    _ => None,
                };
                if let Some(rep) = replaced {
                    out.push_str(&rep);
                    i += semi_rel + 1;
                    continue;
                }
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn tag_local_name(raw_name: &str) -> &str {
    raw_name.rsplit(':').next().unwrap_or(raw_name)
}

/// Extract inner XML strings of all top-level occurrences of elements matching `local_name`
/// (case-insensitive, ignoring XML namespace prefix).
fn extract_xml_elements(xml: &str, target_local: &str) -> Vec<String> {
    let mut results = Vec::new();
    let bytes = xml.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    while i < len {
        let Some(lt_rel) = xml[i..].find('<') else {
            break;
        };
        let tag_start = i + lt_rel;
        if tag_start + 1 >= len {
            break;
        }
        let next_b = bytes[tag_start + 1];
        if next_b == b'!' || next_b == b'?' {
            // Comment / CDATA / processing instruction
            if xml[tag_start..].starts_with("<!--") {
                if let Some(end) = xml[tag_start + 4..].find("-->") {
                    i = tag_start + 4 + end + 3;
                    continue;
                }
            } else if xml[tag_start..].starts_with("<![CDATA[") {
                if let Some(end) = xml[tag_start + 9..].find("]]>") {
                    i = tag_start + 9 + end + 3;
                    continue;
                }
            } else if let Some(end) = xml[tag_start + 2..].find('>') {
                i = tag_start + 2 + end + 1;
                continue;
            }
            break;
        }

        let Some(gt_rel) = xml[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + gt_rel;
        let tag_inner = xml[tag_start + 1..tag_end].trim();

        if tag_inner.starts_with('/') {
            i = tag_end + 1;
            continue;
        }

        let self_closing = tag_inner.ends_with('/');
        let name_end = tag_inner
            .find(|c: char| c.is_whitespace() || c == '/')
            .unwrap_or(tag_inner.len());
        let raw_name = &tag_inner[..name_end];
        let local = tag_local_name(raw_name);

        if !local.eq_ignore_ascii_case(target_local) {
            i = tag_end + 1;
            continue;
        }

        if self_closing {
            results.push(String::new());
            i = tag_end + 1;
            continue;
        }

        // Find matching closing tag, tracking nesting depth of the same local name
        let content_start = tag_end + 1;
        let mut cursor = content_start;
        let mut depth = 1usize;
        let mut found_end: Option<usize> = None;

        while cursor < len {
            let Some(sub_lt) = xml[cursor..].find('<') else {
                break;
            };
            let s = cursor + sub_lt;
            if xml[s..].starts_with("<!--") {
                if let Some(e) = xml[s + 4..].find("-->") {
                    cursor = s + 4 + e + 3;
                    continue;
                }
                break;
            }
            if xml[s..].starts_with("<![CDATA[") {
                if let Some(e) = xml[s + 9..].find("]]>") {
                    cursor = s + 9 + e + 3;
                    continue;
                }
                break;
            }
            let Some(sub_gt) = xml[s..].find('>') else {
                break;
            };
            let e = s + sub_gt;
            let inner = xml[s + 1..e].trim();
            if inner.starts_with('/') {
                let close_name = inner[1..].trim();
                if tag_local_name(close_name).eq_ignore_ascii_case(target_local) {
                    depth -= 1;
                    if depth == 0 {
                        found_end = Some(s);
                        cursor = e + 1;
                        break;
                    }
                }
            } else if !inner.ends_with('/') && !inner.starts_with('!') && !inner.starts_with('?') {
                let open_name_end = inner
                    .find(|c: char| c.is_whitespace() || c == '/')
                    .unwrap_or(inner.len());
                if tag_local_name(&inner[..open_name_end]).eq_ignore_ascii_case(target_local) {
                    depth += 1;
                }
            }
            cursor = e + 1;
        }

        if let Some(end_pos) = found_end {
            results.push(xml[content_start..end_pos].to_string());
            i = cursor;
        } else {
            break;
        }
    }

    results
}

fn extract_first_text(xml: &str, local_name: &str) -> Option<String> {
    let list = extract_xml_elements(xml, local_name);
    list.into_iter()
        .map(|s| decode_xml_entities(s.trim()))
        .find(|s| !s.is_empty())
}

fn has_xml_element(xml: &str, local_name: &str) -> bool {
    !extract_xml_elements(xml, local_name).is_empty()
}

fn supports_vevent_in_xml(response_xml: &str) -> bool {
    let comp_sets = extract_xml_elements(response_xml, "supported-calendar-component-set");
    if comp_sets.is_empty() {
        // Servers that omit supported-calendar-component-set default to supporting VEVENT
        return true;
    }
    let joined = comp_sets.join("\n").to_ascii_uppercase();
    // Look for name="VEVENT" or name='VEVENT'
    if joined.contains("VEVENT") {
        return true;
    }
    // If comp set is empty (no <comp .../> tags at all), default true
    !joined.contains("COMP")
}

fn normalize_calendar_color(raw: Option<String>) -> Option<String> {
    let s = raw?.trim().to_string();
    if s.is_empty() {
        return None;
    }
    if s.starts_with('#') && s.len() == 9 {
        // Apple iCloud returns #RRGGBBAA -> strip alpha for standard CSS hex
        return Some(s[..7].to_string());
    }
    Some(s)
}

fn parse_calendars_from_multistatus(
    xml: &str,
    base_url: &str,
    home_url: &str,
) -> Vec<CalDavCalendarInfo> {
    let mut calendars = Vec::new();
    let home_trimmed = home_url.trim_end_matches('/');

    for resp in extract_xml_elements(xml, "response") {
        let Some(href) = extract_first_text(&resp, "href") else {
            continue;
        };
        let full_url = resolve_url(base_url, &href);
        let full_trimmed = full_url.trim_end_matches('/');

        // Skip the calendar-home-set root itself
        if full_trimmed.eq_ignore_ascii_case(home_trimmed) {
            continue;
        }

        // Only include actual calendar collections (<resourcetype>...<calendar/>...</resourcetype>)
        let resourcetypes = extract_xml_elements(&resp, "resourcetype");
        let is_calendar = resourcetypes
            .iter()
            .any(|rt| has_xml_element(rt, "calendar"));
        if !is_calendar {
            continue;
        }

        // Skip schedule-inbox / schedule-outbox / notification collections
        let is_special = resourcetypes.iter().any(|rt| {
            has_xml_element(rt, "schedule-inbox")
                || has_xml_element(rt, "schedule-outbox")
                || has_xml_element(rt, "notification")
        });
        if is_special {
            continue;
        }

        let supports_vevent = supports_vevent_in_xml(&resp);
        if !supports_vevent {
            continue;
        }

        let display_name = extract_first_text(&resp, "displayname")
            .unwrap_or_else(|| {
                full_trimmed
                    .rsplit('/')
                    .next()
                    .unwrap_or("日历")
                    .to_string()
            });
        let color = normalize_calendar_color(extract_first_text(&resp, "calendar-color"));

        // Ensure collection URL ends with '/'
        let normalized_url = if full_url.ends_with('/') {
            full_url
        } else {
            format!("{}/", full_url)
        };

        calendars.push(CalDavCalendarInfo {
            url: normalized_url,
            display_name,
            color,
            supports_vevent,
        });
    }

    calendars
}

// ---------------------------------------------------------------------------
// CalDAV Discovery & Calendar Creation
// ---------------------------------------------------------------------------

fn format_auth_error(status: u16, stage: &str, body: &str) -> String {
    match status {
        401 => "认证失败 (401)：请检查账号邮箱与「App 专用密码」是否正确（iCloud 不能使用 Apple ID 登录密码，必须使用 App 专用密码）".to_string(),
        403 => "访问被拒绝 (403)：账号没有该日历的访问或写入权限".to_string(),
        404 => format!("{} 未找到目标路径 (404)：请确认 CalDAV 服务器地址是否正确", stage),
        _ => {
            let preview: String = body.chars().take(160).collect();
            format!("{} 失败 (HTTP {}){}", stage, status, if preview.is_empty() { String::new() } else { format!(": {}", preview.replace('\n', " ")) })
        }
    }
}

pub fn discover_calendars_impl(
    server_url: &str,
    username: &str,
    password: &str,
) -> Result<CalDavDiscoveryResult, String> {
    let trimmed_server = server_url.trim();
    if trimmed_server.is_empty() {
        return Err("请填写 CalDAV 服务器地址".to_string());
    }
    if username.trim().is_empty() || password.is_empty() {
        return Err("请填写账号和 App 专用密码".to_string());
    }

    let principal_propfind = r#"<?xml version="1.0" encoding="utf-8" ?>
<D:propfind xmlns:D="DAV:">
  <D:prop>
    <D:current-user-principal/>
  </D:prop>
</D:propfind>"#;

    let mut resp = caldav_http_request(
        "PROPFIND",
        trimmed_server,
        username,
        password,
        &[
            ("Depth", "0"),
            ("Content-Type", "application/xml; charset=utf-8"),
        ],
        Some(principal_propfind),
    )?;

    // Fallback to /.well-known/caldav if root returned 404/405
    if matches!(resp.status, 404 | 405) && !trimmed_server.contains(".well-known/caldav") {
        let well_known = format!("{}/.well-known/caldav", trimmed_server.trim_end_matches('/'));
        if let Ok(wk_resp) = caldav_http_request(
            "PROPFIND",
            &well_known,
            username,
            password,
            &[
                ("Depth", "0"),
                ("Content-Type", "application/xml; charset=utf-8"),
            ],
            Some(principal_propfind),
        ) {
            resp = wk_resp;
        }
    }

    if resp.status != 207 && !(200..300).contains(&resp.status) {
        return Err(format_auth_error(resp.status, "CalDAV 发现", &resp.body));
    }

    let principal_href = extract_xml_elements(&resp.body, "current-user-principal")
        .into_iter()
        .find_map(|el| extract_first_text(&el, "href"))
        .ok_or_else(|| "未能从服务器响应中解析 current-user-principal".to_string())?;
    let principal_url = resolve_url(&resp.final_url, &principal_href);

    // Step 2: Query calendar-home-set
    let home_propfind = r#"<?xml version="1.0" encoding="utf-8" ?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <C:calendar-home-set/>
  </D:prop>
</D:propfind>"#;

    let home_resp = caldav_http_request(
        "PROPFIND",
        &principal_url,
        username,
        password,
        &[
            ("Depth", "0"),
            ("Content-Type", "application/xml; charset=utf-8"),
        ],
        Some(home_propfind),
    )?;

    if home_resp.status != 207 && !(200..300).contains(&home_resp.status) {
        return Err(format_auth_error(
            home_resp.status,
            "获取日历主目录",
            &home_resp.body,
        ));
    }

    let home_href = extract_xml_elements(&home_resp.body, "calendar-home-set")
        .into_iter()
        .find_map(|el| extract_first_text(&el, "href"))
        .ok_or_else(|| "未能解析 calendar-home-set".to_string())?;
    let calendar_home_url = resolve_url(&home_resp.final_url, &home_href);

    // Step 3: List all calendars in calendar-home-set
    let list_propfind = r#"<?xml version="1.0" encoding="utf-8" ?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:A="http://apple.com/ns/ical/">
  <D:prop>
    <D:displayname/>
    <D:resourcetype/>
    <C:supported-calendar-component-set/>
    <A:calendar-color/>
  </D:prop>
</D:propfind>"#;

    let list_resp = caldav_http_request(
        "PROPFIND",
        &calendar_home_url,
        username,
        password,
        &[
            ("Depth", "1"),
            ("Content-Type", "application/xml; charset=utf-8"),
        ],
        Some(list_propfind),
    )?;

    if list_resp.status != 207 && !(200..300).contains(&list_resp.status) {
        return Err(format_auth_error(
            list_resp.status,
            "读取日历列表",
            &list_resp.body,
        ));
    }

    let calendars = parse_calendars_from_multistatus(
        &list_resp.body,
        &list_resp.final_url,
        &calendar_home_url,
    );

    Ok(CalDavDiscoveryResult {
        principal_url,
        calendar_home_url,
        calendars,
    })
}

fn escape_xml_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn create_calendar_impl(
    server_url: &str,
    username: &str,
    password: &str,
    calendar_home_url: Option<&str>,
    name: &str,
    color: Option<&str>,
) -> Result<CalDavCalendarInfo, String> {
    let display_name = if name.trim().is_empty() {
        "ShibaPlan"
    } else {
        name.trim()
    };

    let home = match calendar_home_url {
        Some(h) if !h.trim().is_empty() => h.trim().to_string(),
        _ => discover_calendars_impl(server_url, username, password)?.calendar_home_url,
    };

    // Check if a calendar with the exact same name already exists to avoid duplicates
    if let Ok(discovery) = discover_calendars_impl(server_url, username, password) {
        if let Some(existing) = discovery
            .calendars
            .into_iter()
            .find(|c| c.display_name.eq_ignore_ascii_case(display_name))
        {
            return Ok(existing);
        }
    }

    let slug = format!("shibaplan-{}", Utc::now().timestamp_millis());
    let new_cal_url = format!("{}/{}/", home.trim_end_matches('/'), slug);
    let raw_color = color.unwrap_or("#5E6AD2").trim();
    let apple_color = if raw_color.starts_with('#') && raw_color.len() == 7 {
        format!("{}FF", raw_color.to_ascii_uppercase())
    } else {
        "#5E6AD2FF".to_string()
    };

    let mkcal_body = format!(
        r#"<?xml version="1.0" encoding="utf-8" ?>
<C:mkcalendar xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:A="http://apple.com/ns/ical/">
  <D:set>
    <D:prop>
      <D:displayname>{}</D:displayname>
      <A:calendar-color>{}</A:calendar-color>
      <C:supported-calendar-component-set>
        <C:comp name="VEVENT"/>
      </C:supported-calendar-component-set>
    </D:prop>
  </D:set>
</C:mkcalendar>"#,
        escape_xml_text(display_name),
        escape_xml_text(&apple_color),
    );

    let resp = caldav_http_request(
        "MKCALENDAR",
        &new_cal_url,
        username,
        password,
        &[("Content-Type", "application/xml; charset=utf-8")],
        Some(&mkcal_body),
    )?;

    if !(200..300).contains(&resp.status) {
        return Err(format_auth_error(resp.status, "创建日历", &resp.body));
    }

    Ok(CalDavCalendarInfo {
        url: new_cal_url,
        display_name: display_name.to_string(),
        color: Some(raw_color.to_string()),
        supports_vevent: true,
    })
}

// ---------------------------------------------------------------------------
// RFC 5545 iCalendar (.ics) Serialization
// ---------------------------------------------------------------------------

fn escape_ics_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 8);
    for ch in input.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\r' => {}
            '\n' => out.push_str("\\n"),
            _ => out.push(ch),
        }
    }
    out
}

/// Fold a single iCalendar content line at <= 75 UTF-8 octets per RFC 5545 §3.1.
fn fold_ics_line(line: &str) -> String {
    if line.len() <= 75 {
        return line.to_string();
    }
    let mut out = String::with_capacity(line.len() + 8);
    let mut current_bytes = 0usize;
    for ch in line.chars() {
        let ch_len = ch.len_utf8();
        if current_bytes + ch_len > 75 {
            out.push_str("\r\n ");
            current_bytes = 1;
        }
        out.push(ch);
        current_bytes += ch_len;
    }
    out
}

fn push_ics_line(buf: &mut String, line: &str) {
    buf.push_str(&fold_ics_line(line));
    buf.push_str("\r\n");
}

fn parse_local_datetime_to_utc(date_str: &str, time_str: &str) -> Option<DateTime<Utc>> {
    let date = NaiveDate::parse_from_str(date_str.trim(), "%Y-%m-%d").ok()?;
    let time = NaiveTime::parse_from_str(time_str.trim(), "%H:%M")
        .or_else(|_| NaiveTime::parse_from_str(time_str.trim(), "%H:%M:%S"))
        .ok()?;
    let naive = NaiveDateTime::new(date, time);
    let local_dt = Local
        .from_local_datetime(&naive)
        .earliest()
        .or_else(|| Local.from_local_datetime(&naive).latest())?;
    Some(local_dt.with_timezone(&Utc))
}

/// Build the deterministic VEVENT body (without DTSTAMP) for hashing, plus the full VCALENDAR.
pub fn build_single_event_ics(event: &CalendarSyncEventInput, dtstamp: &str) -> Result<(String, String), String> {
    let date = NaiveDate::parse_from_str(event.due_date.trim(), "%Y-%m-%d")
        .map_err(|_| format!("无效日期格式: {}", event.due_date))?;

    let mut stable = String::new();
    push_ics_line(&mut stable, "BEGIN:VEVENT");
    push_ics_line(&mut stable, &format!("UID:{}", escape_ics_text(&event.uid)));
    push_ics_line(
        &mut stable,
        &format!("SUMMARY:{}", escape_ics_text(&event.summary)),
    );

    let mut has_timed = false;
    if let Some(ref st) = event.start_time {
        let st_trim = st.trim();
        if !st_trim.is_empty() {
            if let Some(start_utc) = parse_local_datetime_to_utc(&event.due_date, st_trim) {
                let dur_mins = event.duration_minutes.unwrap_or(60).clamp(15, 24 * 60);
                let end_utc = start_utc + Duration::minutes(dur_mins);
                push_ics_line(
                    &mut stable,
                    &format!("DTSTART:{}", start_utc.format("%Y%m%dT%H%M%SZ")),
                );
                push_ics_line(
                    &mut stable,
                    &format!("DTEND:{}", end_utc.format("%Y%m%dT%H%M%SZ")),
                );
                has_timed = true;
            }
        }
    }

    if !has_timed {
        let next_day = date + Duration::days(1);
        push_ics_line(
            &mut stable,
            &format!("DTSTART;VALUE=DATE:{}", date.format("%Y%m%d")),
        );
        push_ics_line(
            &mut stable,
            &format!("DTEND;VALUE=DATE:{}", next_day.format("%Y%m%d")),
        );
    }

    if let Some(ref rrule) = event.rrule {
        let trimmed = rrule.trim();
        if !trimmed.is_empty() {
            push_ics_line(&mut stable, &format!("RRULE:{}", trimmed));
        }
    }

    if let Some(ref desc) = event.description {
        let trimmed = desc.trim();
        if !trimmed.is_empty() {
            push_ics_line(
                &mut stable,
                &format!("DESCRIPTION:{}", escape_ics_text(trimmed)),
            );
        }
    }

    if let Some(ref cat) = event.category {
        let trimmed = cat.trim();
        if !trimmed.is_empty() {
            push_ics_line(
                &mut stable,
                &format!("CATEGORIES:{}", escape_ics_text(trimmed)),
            );
        }
    }

    push_ics_line(&mut stable, "STATUS:CONFIRMED");

    // Reminder (VALARM)
    if has_timed {
        if let Some(mins) = event.reminder_minutes {
            if mins >= 0 {
                push_ics_line(&mut stable, "BEGIN:VALARM");
                push_ics_line(&mut stable, "ACTION:DISPLAY");
                if mins == 0 {
                    push_ics_line(&mut stable, "TRIGGER:PT0M");
                } else {
                    push_ics_line(&mut stable, &format!("TRIGGER:-PT{}M", mins));
                }
                push_ics_line(
                    &mut stable,
                    &format!("DESCRIPTION:{}", escape_ics_text(&event.summary)),
                );
                push_ics_line(&mut stable, "END:VALARM");
            }
        }
    } else if let Some(hour) = event.all_day_reminder_hour {
        if (0..=23).contains(&hour) {
            push_ics_line(&mut stable, "BEGIN:VALARM");
            push_ics_line(&mut stable, "ACTION:DISPLAY");
            push_ics_line(&mut stable, &format!("TRIGGER:PT{}H", hour));
            push_ics_line(
                &mut stable,
                &format!("DESCRIPTION:{}", escape_ics_text(&event.summary)),
            );
            push_ics_line(&mut stable, "END:VALARM");
        }
    }

    push_ics_line(&mut stable, "END:VEVENT");

    // Full VCALENDAR with DTSTAMP inserted right after BEGIN:VEVENT
    let mut full = String::new();
    push_ics_line(&mut full, "BEGIN:VCALENDAR");
    push_ics_line(&mut full, "VERSION:2.0");
    push_ics_line(&mut full, "PRODID:-//ShibaPlan//CalendarSync 1.0//EN");
    push_ics_line(&mut full, "CALSCALE:GREGORIAN");

    let stamp_line = format!("DTSTAMP:{}\r\n", dtstamp);
    let event_with_stamp = stable.replacen("BEGIN:VEVENT\r\n", &format!("BEGIN:VEVENT\r\n{}", stamp_line), 1);
    full.push_str(&event_with_stamp);
    push_ics_line(&mut full, "END:VCALENDAR");

    Ok((stable, full))
}

fn fnv1a_hex(data: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in data.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

fn sanitize_uid_for_filename(uid: &str) -> String {
    uid.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn resolve_sync_state_path(custom_dir: Option<String>) -> PathBuf {
    resolve_data_dir(custom_dir).join("calendar-sync-state.json")
}

fn load_sync_state(custom_dir: Option<String>) -> CalendarSyncStateFile {
    let path = resolve_sync_state_path(custom_dir);
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_sync_state(custom_dir: Option<String>, state: &CalendarSyncStateFile) {
    let path = resolve_sync_state_path(custom_dir);
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = fs::write(&path, json);
    }
}

// ---------------------------------------------------------------------------
// RFC 5545 .ics VEVENT Parser & CalDAV REPORT Pull (Bidirectional Sync)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct RemoteCalendarEvent {
    uid: String,
    summary: String,
    description: Option<String>,
    due_date: String,
    start_time: Option<String>,
    duration_minutes: Option<i64>,
    href: String,
    etag: Option<String>,
    cancelled: bool,
}

fn unfold_ics_lines(ics: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for raw in ics.replace("\r\n", "\n").split('\n') {
        let line = raw.trim_end_matches('\r');
        if (line.starts_with(' ') || line.starts_with('\t')) && !lines.is_empty() {
            if let Some(last) = lines.last_mut() {
                last.push_str(&line[1..]);
            }
        } else {
            lines.push(line.to_string());
        }
    }
    lines
}

fn unescape_ics_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(',') => out.push(','),
                Some(';') => out.push(';'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(ch);
        }
    }
    out
}

fn parse_ics_dt_value(params: &str, value: &str) -> Option<(String, Option<String>, Option<i64>)> {
    let val = value.trim();
    let params_upper = params.to_ascii_uppercase();

    // All-day date: YYYYMMDD
    if params_upper.contains("VALUE=DATE") && !params_upper.contains("DATE-TIME")
        || (val.len() == 8 && val.chars().all(|c| c.is_ascii_digit()))
    {
        if val.len() >= 8 {
            let date = NaiveDate::parse_from_str(&val[..8], "%Y%m%d").ok()?;
            return Some((date.format("%Y-%m-%d").to_string(), None, None));
        }
        return None;
    }

    // UTC date-time: YYYYMMDDTHHMMSSZ
    if val.ends_with('Z') || val.ends_with('z') {
        let core = &val[..val.len() - 1];
        let naive = NaiveDateTime::parse_from_str(core, "%Y%m%dT%H%M%S")
            .or_else(|_| NaiveDateTime::parse_from_str(core, "%Y%m%dT%H%M"))
            .ok()?;
        let utc_dt = Utc.from_utc_datetime(&naive);
        let local_dt = utc_dt.with_timezone(&Local);
        return Some((
            local_dt.format("%Y-%m-%d").to_string(),
            Some(local_dt.format("%H:%M").to_string()),
            Some(utc_dt.timestamp()),
        ));
    }

    // Local or TZID date-time: YYYYMMDDTHHMMSS
    let naive = NaiveDateTime::parse_from_str(val, "%Y%m%dT%H%M%S")
        .or_else(|_| NaiveDateTime::parse_from_str(val, "%Y%m%dT%H%M"))
        .ok()?;
    if params_upper.contains("TZID=UTC") || params_upper.contains("TZID=ETC/GMT") {
        let utc_dt = Utc.from_utc_datetime(&naive);
        let local_dt = utc_dt.with_timezone(&Local);
        return Some((
            local_dt.format("%Y-%m-%d").to_string(),
            Some(local_dt.format("%H:%M").to_string()),
            Some(utc_dt.timestamp()),
        ));
    }

    let ts = Local
        .from_local_datetime(&naive)
        .earliest()
        .or_else(|| Local.from_local_datetime(&naive).latest())
        .map(|dt| dt.timestamp());
    Some((
        naive.date().format("%Y-%m-%d").to_string(),
        Some(naive.time().format("%H:%M").to_string()),
        ts,
    ))
}

fn parse_ics_vevent(ics: &str, href: String, etag: Option<String>) -> Option<RemoteCalendarEvent> {
    let lines = unfold_ics_lines(ics);
    let mut in_vevent = false;
    let mut nested_depth = 0usize;

    let mut uid: Option<String> = None;
    let mut summary: Option<String> = None;
    let mut description: Option<String> = None;
    let mut dtstart: Option<(String, Option<String>, Option<i64>)> = None;
    let mut dtend_ts: Option<i64> = None;
    let mut cancelled = false;

    for line in lines {
        let upper = line.trim().to_ascii_uppercase();
        if upper == "BEGIN:VEVENT" {
            if !in_vevent {
                in_vevent = true;
                continue;
            }
        }
        if !in_vevent {
            continue;
        }
        if upper == "END:VEVENT" && nested_depth == 0 {
            break;
        }
        if upper.starts_with("BEGIN:") {
            nested_depth += 1;
            continue;
        }
        if upper.starts_with("END:") {
            nested_depth = nested_depth.saturating_sub(1);
            continue;
        }
        // Ignore properties inside nested components (e.g., VALARM)
        if nested_depth > 0 {
            continue;
        }

        let Some((lhs, rhs)) = line.split_once(':') else {
            continue;
        };
        let (prop_name, params) = match lhs.split_once(';') {
            Some((n, p)) => (n.trim().to_ascii_uppercase(), p),
            None => (lhs.trim().to_ascii_uppercase(), ""),
        };

        match prop_name.as_str() {
            "UID" => {
                let v = unescape_ics_text(rhs.trim());
                if !v.is_empty() {
                    uid = Some(v);
                }
            }
            "SUMMARY" => {
                summary = Some(unescape_ics_text(rhs.trim()));
            }
            "DESCRIPTION" => {
                let v = unescape_ics_text(rhs.trim());
                if !v.is_empty() {
                    description = Some(v);
                }
            }
            "DTSTART" => {
                dtstart = parse_ics_dt_value(params, rhs);
            }
            "DTEND" => {
                if let Some((_, _, ts)) = parse_ics_dt_value(params, rhs) {
                    dtend_ts = ts;
                }
            }
            "STATUS" => {
                if rhs.trim().eq_ignore_ascii_case("CANCELLED") {
                    cancelled = true;
                }
            }
            _ => {}
        }
    }

    let uid = uid?;
    let (due_date, start_time, start_ts) = dtstart?;
    let duration_minutes = match (start_ts, dtend_ts, &start_time) {
        (Some(s), Some(e), Some(_)) if e > s => Some(((e - s) / 60).clamp(15, 24 * 60)),
        _ => None,
    };

    Some(RemoteCalendarEvent {
        uid,
        summary: summary.unwrap_or_else(|| "无标题日程".to_string()),
        description,
        due_date,
        start_time,
        duration_minutes,
        href,
        etag,
        cancelled,
    })
}

fn normalize_etag(raw: Option<String>) -> Option<String> {
    let s = raw?.trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn parse_remote_events_from_report(xml: &str, base_url: &str) -> HashMap<String, RemoteCalendarEvent> {
    let mut map = HashMap::new();
    for resp in extract_xml_elements(xml, "response") {
        let Some(href_raw) = extract_first_text(&resp, "href") else {
            continue;
        };
        let href = resolve_url(base_url, &href_raw);
        let etag = normalize_etag(extract_first_text(&resp, "getetag"));
        let Some(ics_data) = extract_first_text(&resp, "calendar-data") else {
            continue;
        };
        if let Some(ev) = parse_ics_vevent(&ics_data, href, etag) {
            if !ev.cancelled {
                map.insert(ev.uid.clone(), ev);
            }
        }
    }
    map
}

fn fetch_remote_calendar_events(
    username: &str,
    password: &str,
    calendar_url: &str,
) -> Result<HashMap<String, RemoteCalendarEvent>, String> {
    let query_url = if calendar_url.ends_with('/') {
        calendar_url.to_string()
    } else {
        format!("{}/", calendar_url)
    };

    let report_body = r#"<?xml version="1.0" encoding="utf-8" ?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <D:getetag/>
    <C:calendar-data/>
  </D:prop>
  <C:filter>
    <C:comp-filter name="VCALENDAR">
      <C:comp-filter name="VEVENT"/>
    </C:comp-filter>
  </C:filter>
</C:calendar-query>"#;

    let resp = caldav_http_request(
        "REPORT",
        &query_url,
        username,
        password,
        &[
            ("Depth", "1"),
            ("Content-Type", "application/xml; charset=utf-8"),
        ],
        Some(report_body),
    )?;

    if resp.status != 207 && !(200..300).contains(&resp.status) {
        return Err(format_auth_error(resp.status, "拉取远端日历", &resp.body));
    }

    Ok(parse_remote_events_from_report(&resp.body, &resp.final_url))
}

fn remote_event_differs_from_local(
    remote: &RemoteCalendarEvent,
    local: &CalendarSyncEventInput,
) -> bool {
    if remote.summary.trim() != local.summary.trim() {
        return true;
    }
    if remote.due_date != local.due_date {
        return true;
    }
    let local_st = local
        .start_time
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let remote_st = remote
        .start_time
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if local_st != remote_st {
        return true;
    }
    if local_st.is_some() {
        let local_dur = local.duration_minutes.unwrap_or(60);
        let remote_dur = remote.duration_minutes.unwrap_or(60);
        if (local_dur - remote_dur).abs() >= 1 {
            return true;
        }
    }
    false
}

pub fn sync_events_impl(
    username: &str,
    password: &str,
    calendar_url: &str,
    events: Vec<CalendarSyncEventInput>,
    force_full: bool,
    bidirectional: bool,
    custom_dir: Option<String>,
) -> Result<CalDavSyncResult, String> {
    let cal_url_clean = calendar_url.trim().trim_end_matches('/').to_string();
    if cal_url_clean.is_empty() {
        return Err("请先选择或创建目标系统日历".to_string());
    }
    if username.trim().is_empty() || password.is_empty() {
        return Err("请填写 CalDAV 账号与 App 专用密码".to_string());
    }

    let mut state = load_sync_state(custom_dir.clone());
    let cal_map = state.calendars.entry(cal_url_clean.clone()).or_default();

    let dtstamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let mut desired_uids = std::collections::HashSet::new();

    let mut created_or_updated = 0usize;
    let mut deleted = 0usize;
    let mut unchanged = 0usize;
    let mut pulled_upserted = 0usize;
    let mut pulled_deleted = 0usize;
    let mut failed = 0usize;
    let mut errors: Vec<String> = Vec::new();
    let mut pulled_events: Vec<PulledCalendarEvent> = Vec::new();

    // Optional Phase 0: Fetch remote events for 3-way bidirectional sync
    let mut remote_map: Option<HashMap<String, RemoteCalendarEvent>> = if bidirectional {
        match fetch_remote_calendar_events(username, password, &cal_url_clean) {
            Ok(map) => Some(map),
            Err(e) => {
                // Report pull error cleanly without wiping local or remote data
                return Err(e);
            }
        }
    } else {
        None
    };

    // 1. Reconcile local desired events against state & remote
    for ev in &events {
        desired_uids.insert(ev.uid.clone());
        let (stable_body, full_ics) = match build_single_event_ics(ev, &dtstamp) {
            Ok(pair) => pair,
            Err(e) => {
                failed += 1;
                errors.push(format!("{} ({}): {}", ev.summary, ev.uid, e));
                continue;
            }
        };
        let local_hash = fnv1a_hex(&stable_body);
        let prev = cal_map.get(&ev.uid).cloned();
        let remote_opt = remote_map.as_mut().and_then(|m| m.remove(&ev.uid));

        if bidirectional {
            match remote_opt {
                Some(remote) => {
                    let local_changed = force_full
                        || prev
                            .as_ref()
                            .map(|p| p.hash != local_hash)
                            .unwrap_or(true);
                    let remote_changed = prev
                        .as_ref()
                        .and_then(|p| p.etag.as_deref())
                        .zip(remote.etag.as_deref())
                        .map(|(old_e, new_e)| old_e != new_e)
                        .unwrap_or_else(|| {
                            prev.is_some() && remote_event_differs_from_local(&remote, ev)
                        });

                    if local_changed {
                        let target_href = remote.href.clone();
                        match caldav_http_request(
                            "PUT",
                            &target_href,
                            username,
                            password,
                            &[("Content-Type", "text/calendar; charset=utf-8")],
                            Some(&full_ics),
                        ) {
                            Ok(resp) if (200..300).contains(&resp.status) => {
                                let new_etag = normalize_etag(resp.headers.get("etag").cloned())
                                    .or(remote.etag);
                                cal_map.insert(
                                    ev.uid.clone(),
                                    SyncedEventRecord {
                                        hash: local_hash,
                                        href: target_href,
                                        etag: new_etag,
                                    },
                                );
                                created_or_updated += 1;
                            }
                            Ok(resp) => {
                                let err_msg = format_auth_error(
                                    resp.status,
                                    &format!("同步「{}」", ev.summary),
                                    &resp.body,
                                );
                                failed += 1;
                                errors.push(err_msg);
                                if resp.status == 401 || resp.status == 403 {
                                    break;
                                }
                            }
                            Err(e) => {
                                failed += 1;
                                errors.push(format!("同步「{}」失败: {}", ev.summary, e));
                                if errors.len() >= 3 {
                                    break;
                                }
                            }
                        }
                    } else if remote_changed && remote_event_differs_from_local(&remote, ev) {
                        // Remote was edited on iPhone/Mac/Web while local stayed unchanged -> pull into ShibaPlan
                        let updated_local = CalendarSyncEventInput {
                            summary: remote.summary.clone(),
                            description: remote.description.clone().or_else(|| ev.description.clone()),
                            due_date: remote.due_date.clone(),
                            start_time: remote.start_time.clone(),
                            duration_minutes: remote.duration_minutes.or(ev.duration_minutes),
                            ..ev.clone()
                        };
                        let updated_hash = build_single_event_ics(&updated_local, &dtstamp)
                            .map(|(s, _)| fnv1a_hex(&s))
                            .unwrap_or(local_hash);
                        cal_map.insert(
                            ev.uid.clone(),
                            SyncedEventRecord {
                                hash: updated_hash,
                                href: remote.href.clone(),
                                etag: remote.etag.clone(),
                            },
                        );
                        pulled_events.push(PulledCalendarEvent {
                            uid: remote.uid,
                            action: "upsert".to_string(),
                            summary: remote.summary,
                            description: remote.description,
                            due_date: remote.due_date,
                            start_time: remote.start_time,
                            duration_minutes: remote.duration_minutes,
                            href: remote.href,
                            etag: remote.etag,
                        });
                        pulled_upserted += 1;
                    } else {
                        // Keep latest href/etag cached
                        cal_map.insert(
                            ev.uid.clone(),
                            SyncedEventRecord {
                                hash: local_hash,
                                href: remote.href,
                                etag: remote.etag,
                            },
                        );
                        unchanged += 1;
                    }
                    continue;
                }
                None => {
                    // Missing on remote: if it was previously synced and not force_full, user deleted it on iPhone/Mac/Web!
                    if prev.is_some() && !force_full {
                        cal_map.remove(&ev.uid);
                        pulled_events.push(PulledCalendarEvent {
                            uid: ev.uid.clone(),
                            action: "deleted".to_string(),
                            summary: ev.summary.clone(),
                            description: None,
                            due_date: ev.due_date.clone(),
                            start_time: ev.start_time.clone(),
                            duration_minutes: ev.duration_minutes,
                            href: prev.unwrap().href,
                            etag: None,
                        });
                        pulled_deleted += 1;
                        continue;
                    }
                    // Otherwise fall through to PUT as a new local event
                }
            }
        } else if !force_full {
            if let Some(ref p) = prev {
                if p.hash == local_hash {
                    unchanged += 1;
                    continue;
                }
            }
        }

        let safe_name = sanitize_uid_for_filename(&ev.uid);
        let event_href = prev
            .as_ref()
            .map(|p| p.href.clone())
            .filter(|h| !h.is_empty())
            .unwrap_or_else(|| format!("{}/{}.ics", cal_url_clean, safe_name));

        match caldav_http_request(
            "PUT",
            &event_href,
            username,
            password,
            &[("Content-Type", "text/calendar; charset=utf-8")],
            Some(&full_ics),
        ) {
            Ok(resp) if (200..300).contains(&resp.status) => {
                let new_etag = normalize_etag(resp.headers.get("etag").cloned());
                cal_map.insert(
                    ev.uid.clone(),
                    SyncedEventRecord {
                        hash: local_hash,
                        href: event_href,
                        etag: new_etag,
                    },
                );
                created_or_updated += 1;
            }
            Ok(resp) => {
                let err_msg =
                    format_auth_error(resp.status, &format!("同步「{}」", ev.summary), &resp.body);
                failed += 1;
                errors.push(err_msg);
                if resp.status == 401 || resp.status == 403 {
                    break;
                }
            }
            Err(e) => {
                failed += 1;
                errors.push(format!("同步「{}」失败: {}", ev.summary, e));
                if errors.len() >= 3 {
                    break;
                }
            }
        }
    }

    // 2. DELETE events previously synced by ShibaPlan that are no longer selected locally
    let auth_or_net_aborted = failed > 0
        && errors
            .iter()
            .any(|e| e.contains("401") || e.contains("403") || e.contains("网络请求失败"));
    if !auth_or_net_aborted {
        let stale_entries: Vec<(String, String)> = cal_map
            .iter()
            .filter(|(uid, _)| !desired_uids.contains(*uid))
            .map(|(uid, rec)| (uid.clone(), rec.href.clone()))
            .collect();

        for (uid, href) in stale_entries {
            // Remove from remote_map so Step 3 doesn't treat it as a brand-new remote event
            let remote_href = remote_map
                .as_mut()
                .and_then(|m| m.remove(&uid))
                .map(|r| r.href)
                .unwrap_or(href);
            match caldav_http_request("DELETE", &remote_href, username, password, &[], None) {
                Ok(resp)
                    if (200..300).contains(&resp.status)
                        || resp.status == 404
                        || resp.status == 410 =>
                {
                    cal_map.remove(&uid);
                    deleted += 1;
                }
                Ok(resp) => {
                    failed += 1;
                    errors.push(format_auth_error(resp.status, "移除旧日程", &resp.body));
                    if resp.status == 401 || resp.status == 403 {
                        break;
                    }
                }
                Err(e) => {
                    failed += 1;
                    errors.push(format!("移除旧日程失败: {}", e));
                }
            }
        }
    }

    // 3. Import brand-new remote events (created on iPhone / Mac / iCloud Web)
    if let Some(remaining_remote) = remote_map {
        if !auth_or_net_aborted {
            for (uid, remote) in remaining_remote {
                let synthetic = CalendarSyncEventInput {
                    uid: uid.clone(),
                    summary: remote.summary.clone(),
                    description: remote.description.clone(),
                    due_date: remote.due_date.clone(),
                    start_time: remote.start_time.clone(),
                    duration_minutes: remote.duration_minutes,
                    reminder_minutes: None,
                    all_day_reminder_hour: None,
                    category: None,
                    completed: false,
                    source_kind: "task".to_string(),
                    rrule: None,
                };
                let hash = build_single_event_ics(&synthetic, &dtstamp)
                    .map(|(s, _)| fnv1a_hex(&s))
                    .unwrap_or_default();
                cal_map.insert(
                    uid.clone(),
                    SyncedEventRecord {
                        hash,
                        href: remote.href.clone(),
                        etag: remote.etag.clone(),
                    },
                );
                pulled_events.push(PulledCalendarEvent {
                    uid,
                    action: "upsert".to_string(),
                    summary: remote.summary,
                    description: remote.description,
                    due_date: remote.due_date,
                    start_time: remote.start_time,
                    duration_minutes: remote.duration_minutes,
                    href: remote.href,
                    etag: remote.etag,
                });
                pulled_upserted += 1;
            }
        }
    }

    save_sync_state(custom_dir.clone(), &state);

    let synced_at = Local::now().to_rfc3339();
    if failed > 0 {
        write_log_line(
            "WARN",
            "caldav",
            &format!(
                "日历同步部分失败: 推送 {}, 删除 {}, 拉取 {}, 远端删 {}, 跳过 {}, 失败 {}",
                created_or_updated, deleted, pulled_upserted, pulled_deleted, unchanged, failed
            ),
            Some(&errors.join("\n")),
            custom_dir,
        );
    }

    Ok(CalDavSyncResult {
        ok: failed == 0,
        created_or_updated,
        deleted,
        unchanged,
        pulled_upserted,
        pulled_deleted,
        failed,
        errors,
        pulled_events,
        synced_at,
    })
}

pub fn export_ics_file_impl(
    ics_content: String,
    filename: String,
    open_after: bool,
    custom_dir: Option<String>,
) -> Result<String, String> {
    let dir = resolve_data_dir(custom_dir).join("exports");
    fs::create_dir_all(&dir).map_err(|e| format!("创建导出目录失败: {}", e))?;

    let clean_name: String = filename
        .trim()
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let base = if clean_name.is_empty() {
        "shibaplan-calendar".to_string()
    } else {
        clean_name
    };
    let final_name = if base.to_ascii_lowercase().ends_with(".ics") {
        base
    } else {
        format!("{}.ics", base)
    };

    let target = dir.join(final_name);
    fs::write(&target, ics_content.as_bytes()).map_err(|e| format!("写入 .ics 文件失败: {}", e))?;

    if open_after {
        #[cfg(target_os = "windows")]
        {
            let _ = Command::new("cmd")
                .args(["/C", "start", "", &target.to_string_lossy()])
                .spawn();
        }
        #[cfg(target_os = "macos")]
        {
            let _ = Command::new("open").arg(&target).spawn();
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let _ = Command::new("xdg-open").arg(&target).spawn();
        }
    }

    Ok(target.to_string_lossy().to_string())
}

// ---------------------------------------------------------------------------
// Tauri Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn caldav_list_calendars(
    server_url: String,
    username: String,
    password: String,
) -> Result<CalDavDiscoveryResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        discover_calendars_impl(&server_url, &username, &password)
    })
    .await
    .map_err(|e| format!("后台任务异常: {}", e))?
}

#[tauri::command]
pub async fn caldav_create_calendar(
    server_url: String,
    username: String,
    password: String,
    calendar_home_url: Option<String>,
    name: String,
    color: Option<String>,
) -> Result<CalDavCalendarInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        create_calendar_impl(
            &server_url,
            &username,
            &password,
            calendar_home_url.as_deref(),
            &name,
            color.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("后台任务异常: {}", e))?
}

#[tauri::command]
pub async fn caldav_sync_events(
    username: String,
    password: String,
    calendar_url: String,
    events: Vec<CalendarSyncEventInput>,
    force_full: Option<bool>,
    bidirectional: Option<bool>,
    custom_dir: Option<String>,
) -> Result<CalDavSyncResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sync_events_impl(
            &username,
            &password,
            &calendar_url,
            events,
            force_full.unwrap_or(false),
            bidirectional.unwrap_or(true),
            custom_dir,
        )
    })
    .await
    .map_err(|e| format!("后台任务异常: {}", e))?
}

#[tauri::command]
pub async fn export_calendar_ics(
    ics_content: String,
    filename: String,
    open_after: Option<bool>,
    custom_dir: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        export_ics_file_impl(
            ics_content,
            filename,
            open_after.unwrap_or(true),
            custom_dir,
        )
    })
    .await
    .map_err(|e| format!("后台任务异常: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_icloud_multistatus_and_filters_vtodo() {
        let xml = r#"<?xml version='1.0' encoding='UTF-8'?>
<multistatus xmlns='DAV:'>
  <response>
    <href>/123456/calendars/</href>
    <propstat>
      <prop><resourcetype><collection/></resourcetype></prop>
    </propstat>
  </response>
  <response>
    <href>/123456/calendars/home/</href>
    <propstat>
      <prop>
        <displayname>个人</displayname>
        <resourcetype><collection/><calendar xmlns='urn:ietf:params:xml:ns:caldav'/></resourcetype>
        <supported-calendar-component-set xmlns='urn:ietf:params:xml:ns:caldav'>
          <comp name='VEVENT'/>
        </supported-calendar-component-set>
        <calendar-color xmlns='http://apple.com/ns/ical/'>#0E61B9FF</calendar-color>
      </prop>
    </propstat>
  </response>
  <response>
    <href>/123456/calendars/tasks/</href>
    <propstat>
      <prop>
        <displayname>提醒事项</displayname>
        <resourcetype><collection/><calendar xmlns='urn:ietf:params:xml:ns:caldav'/></resourcetype>
        <supported-calendar-component-set xmlns='urn:ietf:params:xml:ns:caldav'>
          <comp name='VTODO'/>
        </supported-calendar-component-set>
      </prop>
    </propstat>
  </response>
</multistatus>"#;

        let list = parse_calendars_from_multistatus(
            xml,
            "https://p42-caldav.icloud.com/123456/calendars/",
            "https://p42-caldav.icloud.com/123456/calendars/",
        );
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].display_name, "个人");
        assert_eq!(list[0].url, "https://p42-caldav.icloud.com/123456/calendars/home/");
        assert_eq!(list[0].color.as_deref(), Some("#0E61B9"));
    }

    #[test]
    fn parses_prefixed_nextcloud_principal() {
        let xml = r#"<d:multistatus xmlns:d="DAV:">
          <d:response>
            <d:propstat>
              <d:prop>
                <d:current-user-principal>
                  <d:href>/remote.php/dav/principals/users/alice/</d:href>
                </d:current-user-principal>
              </d:prop>
            </d:propstat>
          </d:response>
        </d:multistatus>"#;
        let href = extract_xml_elements(xml, "current-user-principal")
            .into_iter()
            .find_map(|el| extract_first_text(&el, "href"));
        assert_eq!(
            href.as_deref(),
            Some("/remote.php/dav/principals/users/alice/")
        );
    }

    #[test]
    fn builds_valid_all_day_and_timed_ics() {
        let all_day = CalendarSyncEventInput {
            uid: "shibaplan-task-1".to_string(),
            summary: "设计评审, 重要; 必看".to_string(),
            description: Some("第一行\n第二行".to_string()),
            due_date: "2026-12-08".to_string(),
            start_time: None,
            duration_minutes: None,
            reminder_minutes: Some(15),
            all_day_reminder_hour: Some(9),
            category: Some("ShibaPlan".to_string()),
            completed: false,
            source_kind: "task".to_string(),
        };
        let (_stable, ics) = build_single_event_ics(&all_day, "20261206T090000Z").unwrap();
        assert!(ics.contains("DTSTART;VALUE=DATE:20261208"));
        assert!(ics.contains("DTEND;VALUE=DATE:20261209"));
        assert!(ics.contains("TRIGGER:PT9H"));
        assert!(ics.contains("SUMMARY:设计评审\\, 重要\\; 必看"));
        assert!(ics.contains("DESCRIPTION:第一行\\n第二行"));

        let timed = CalendarSyncEventInput {
            start_time: Some("14:30".to_string()),
            duration_minutes: Some(90),
            ..all_day
        };
        let (_stable2, ics2) = build_single_event_ics(&timed, "20261206T090000Z").unwrap();
        assert!(ics2.contains("TRIGGER:-PT15M"));
        assert!(ics2.contains("DTSTART:"));
        assert!(ics2.contains("Z\r\n"));
    }

    #[test]
    fn forwards_auth_only_within_same_root_domain() {
        assert!(should_forward_auth_on_redirect(
            "https://caldav.icloud.com/",
            "https://p123-caldav.icloud.com/12345/principal/"
        ));
        assert!(!should_forward_auth_on_redirect(
            "https://caldav.icloud.com/",
            "https://evil.example.com/steal"
        ));
    }

    #[test]
    fn parses_icloud_report_vevent_and_ignores_valarm_description() {
        let report_xml = r#"<?xml version='1.0' encoding='UTF-8'?>
<multistatus xmlns='DAV:'>
  <response>
    <href>/123456/calendars/shibaplan-1/ABC-123.ics</href>
    <propstat>
      <prop>
        <getetag>"etag-999"</getetag>
        <calendar-data xmlns='urn:ietf:params:xml:ns:caldav'>BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:ABC-123
SUMMARY:产品评审\, 重要
DESCRIPTION:讨论双向同步\n第二行
DTSTART;TZID=Asia/Shanghai:20261208T153000
DTEND;TZID=Asia/Shanghai:20261208T170000
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT15M
DESCRIPTION:Alarm should not overwrite event description
END:VALARM
END:VEVENT
END:VCALENDAR</calendar-data>
      </prop>
    </propstat>
  </response>
  <response>
    <href>/123456/calendars/shibaplan-1/ALLDAY-1.ics</href>
    <propstat>
      <prop>
        <getetag>"etag-allday"</getetag>
        <calendar-data xmlns='urn:ietf:params:xml:ns:caldav'>BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:ALLDAY-1
SUMMARY:全天测试
DTSTART;VALUE=DATE:20261209
DTEND;VALUE=DATE:20261210
END:VEVENT
END:VCALENDAR</calendar-data>
      </prop>
    </propstat>
  </response>
</multistatus>"#;

        let map = parse_remote_events_from_report(
            report_xml,
            "https://p110-caldav.icloud.com/123456/calendars/shibaplan-1/",
        );
        assert_eq!(map.len(), 2);

        let ev = map.get("ABC-123").unwrap();
        assert_eq!(ev.summary, "产品评审, 重要");
        assert_eq!(ev.description.as_deref(), Some("讨论双向同步\n第二行"));
        assert_eq!(ev.due_date, "2026-12-08");
        assert_eq!(ev.start_time.as_deref(), Some("15:30"));
        assert_eq!(ev.duration_minutes, Some(90));
        assert_eq!(ev.etag.as_deref(), Some("\"etag-999\""));

        let allday = map.get("ALLDAY-1").unwrap();
        assert_eq!(allday.summary, "全天测试");
        assert_eq!(allday.due_date, "2026-12-09");
        assert_eq!(allday.start_time, None);
    }
}
