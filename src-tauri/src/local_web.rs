use std::{
    fs,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    path::PathBuf,
    sync::Arc,
};

use axum::{
    body::{Body, HttpBody},
    extract::State,
    http::{header, HeaderMap, HeaderName, HeaderValue, Request, Response, StatusCode},
    middleware::{self, Next},
    routing::any,
    Router,
};
use futures_util::TryStreamExt;
use reqwest::{redirect::Policy, Client, Url};
use tauri::async_runtime::JoinHandle;
use tauri::{path::BaseDirectory, AppHandle, Manager};
use tokio::net::TcpListener;
use tower_http::services::{ServeDir, ServeFile};

const WEB_RESOURCE_DIRECTORY: &str = "opentodo-web";
const PROXY_PORT_FILE_PREFIX: &str = "web-origin-";

#[derive(Clone)]
struct ProxyState {
    client: Client,
    server_origin: Url,
    local_origin: Url,
    expected_host: String,
}

pub struct LocalWebInstance {
    pub origin: Url,
    pub task: JoinHandle<()>,
}

pub async fn start(app: &AppHandle, server_origin: Url) -> Result<LocalWebInstance, String> {
    let static_root = web_root(app)?;
    let listener = bind_listener(app, &server_origin)?;
    let address = listener
        .local_addr()
        .map_err(|_| "Could not determine the local OpenTodo address")?;
    let local_origin = Url::parse(&format!("http://127.0.0.1:{}", address.port()))
        .map_err(|_| "Could not create the local OpenTodo address")?;
    let expected_host = format!("127.0.0.1:{}", address.port());
    let client = Client::builder()
        .redirect(Policy::none())
        .build()
        .map_err(|_| "Could not initialize the local OpenTodo connection")?;
    let state = Arc::new(ProxyState {
        client,
        server_origin,
        local_origin: local_origin.clone(),
        expected_host,
    });
    let router = build_router(state, static_root);
    let server = axum::serve(listener, router);
    let task = tauri::async_runtime::spawn(async move {
        if let Err(error) = server.await {
            eprintln!("The local OpenTodo web server stopped: {error}");
        }
    });

    Ok(LocalWebInstance {
        origin: local_origin,
        task,
    })
}

fn build_router(state: Arc<ProxyState>, static_root: PathBuf) -> Router {
    let index = static_root.join("index.html");
    let static_files = ServeDir::new(static_root)
        .precompressed_gzip()
        .append_index_html_on_directories(true)
        .fallback(ServeFile::new(index).precompressed_gzip());
    Router::new()
        .route("/api", any(handle_api))
        .route("/api/{*path}", any(handle_api))
        .route("/healthz", any(handle_api))
        .fallback_service(static_files)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            validate_local_request,
        ))
        .with_state(state)
}

fn web_root(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        let source_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("The Tauri manifest has a repository parent")
            .join("upstream/opentodo/internal/web/dist");
        if source_root.join("index.html").is_file() {
            return Ok(source_root);
        }
    }

    let resource_root = app
        .path()
        .resolve(WEB_RESOURCE_DIRECTORY, BaseDirectory::Resource)
        .map_err(|_| "Could not locate the bundled OpenTodo interface")?;
    if resource_root.join("index.html").is_file() {
        return Ok(resource_root);
    }
    Err("The bundled OpenTodo interface is missing. Rebuild the desktop application.".into())
}

fn bind_listener(app: &AppHandle, server_origin: &Url) -> Result<TcpListener, String> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|_| "Could not locate application settings storage")?;
    fs::create_dir_all(&directory).map_err(|_| "Could not prepare application settings storage")?;
    let origin_key = stable_origin_key(server_origin);
    let port_file = directory.join(format!("{PROXY_PORT_FILE_PREFIX}{origin_key:016x}.txt"));
    let saved_port = fs::read_to_string(&port_file)
        .ok()
        .and_then(|value| value.trim().parse::<u16>().ok())
        .filter(|port| *port != 0);

    let address = match saved_port {
        Some(port) => SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
        None => SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
    };
    let listener = std::net::TcpListener::bind(address).map_err(|error| match saved_port {
        Some(_) if error.kind() == std::io::ErrorKind::AddrInUse => {
            "The local OpenTodo address is already in use. Close the other OpenTodo Desktop instance and try again.".to_owned()
        }
        _ => "Could not open the local OpenTodo connection".to_owned(),
    })?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "Could not configure the local OpenTodo connection")?;
    let listener = TcpListener::from_std(listener)
        .map_err(|_| "Could not start the local OpenTodo connection")?;

    if saved_port.is_none() {
        let port = listener
            .local_addr()
            .map_err(|_| "Could not determine the local OpenTodo port")?
            .port();
        let temporary = port_file.with_extension("tmp");
        fs::write(&temporary, port.to_string())
            .map_err(|_| "Could not save local OpenTodo settings")?;
        fs::rename(&temporary, &port_file).map_err(|_| "Could not save local OpenTodo settings")?;
    }

    Ok(listener)
}

fn stable_origin_key(origin: &Url) -> u64 {
    origin
        .origin()
        .ascii_serialization()
        .bytes()
        .fold(0xcbf29ce484222325_u64, |hash, byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
        })
}

async fn validate_local_request(
    State(state): State<Arc<ProxyState>>,
    request: Request<Body>,
    next: Next,
) -> Result<Response<Body>, StatusCode> {
    let host_matches = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|host| host.eq_ignore_ascii_case(&state.expected_host));
    if !host_matches {
        return Err(StatusCode::MISDIRECTED_REQUEST);
    }

    if let Some(origin) = request.headers().get(header::ORIGIN) {
        let origin = origin.to_str().map_err(|_| StatusCode::FORBIDDEN)?;
        if origin != state.local_origin.origin().ascii_serialization() {
            return Err(StatusCode::FORBIDDEN);
        }
    }
    Ok(next.run(request).await)
}

async fn handle_api(
    State(state): State<Arc<ProxyState>>,
    request: Request<Body>,
) -> Result<Response<Body>, StatusCode> {
    let (parts, body) = request.into_parts();
    let path_and_query = parts
        .uri
        .path_and_query()
        .map(|value| value.as_str())
        .unwrap_or(parts.uri.path());
    let target = state
        .server_origin
        .join(path_and_query)
        .map_err(|_| StatusCode::BAD_REQUEST)?;
    if target.origin() != state.server_origin.origin() {
        return Err(StatusCode::BAD_REQUEST);
    }

    let mut outbound = state.client.request(parts.method.clone(), target.clone());
    for (name, value) in parts.headers.iter() {
        if is_hop_by_hop(name)
            || *name == header::HOST
            || *name == header::ORIGIN
            || *name == header::REFERER
        {
            continue;
        }
        outbound = outbound.header(name.clone(), value.clone());
    }
    if parts.headers.contains_key(header::ORIGIN) {
        let origin = HeaderValue::from_str(&state.server_origin.origin().ascii_serialization())
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        outbound = outbound.header(header::ORIGIN, origin);
    }
    if let Some(referer) = parts
        .headers
        .get(header::REFERER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Url::parse(value).ok())
        .filter(|url| url.origin() == state.local_origin.origin())
        .and_then(|url| {
            let mut upstream = state.server_origin.clone();
            upstream.set_path(url.path());
            upstream.set_query(url.query());
            upstream.set_fragment(None);
            HeaderValue::from_str(upstream.as_str()).ok()
        })
    {
        outbound = outbound.header(header::REFERER, referer);
    }

    if !body.is_end_stream() {
        let stream = body.into_data_stream().map_err(std::io::Error::other);
        outbound = outbound.body(reqwest::Body::wrap_stream(stream));
    }

    let upstream = outbound.send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
    let upstream_origin = state.server_origin.origin().ascii_serialization();
    let mut response = Response::builder().status(upstream.status());
    let headers = response.headers_mut().ok_or(StatusCode::BAD_GATEWAY)?;
    append_response_headers(
        headers,
        upstream.headers(),
        &state.local_origin,
        &upstream_origin,
    );
    let stream = upstream.bytes_stream();
    response
        .body(Body::from_stream(stream))
        .map_err(|_| StatusCode::BAD_GATEWAY)
}

fn append_response_headers(
    destination: &mut HeaderMap,
    source: &HeaderMap,
    local_origin: &Url,
    upstream_origin: &str,
) {
    for name in source.keys() {
        if is_hop_by_hop(name) {
            continue;
        }
        for value in source.get_all(name) {
            let rewritten = if *name == header::SET_COOKIE {
                rewrite_cookie_for_local_origin(value)
            } else if *name == header::LOCATION {
                rewrite_location(value, local_origin, upstream_origin)
            } else {
                Some(value.clone())
            };
            if let Some(value) = rewritten {
                destination.append(name.clone(), value);
            }
        }
    }
}

fn rewrite_cookie_for_local_origin(value: &HeaderValue) -> Option<HeaderValue> {
    let cookie = value.to_str().ok()?;
    let mut attributes = cookie.split(';');
    let first = attributes.next()?.trim();
    let rewritten = std::iter::once(first)
        .chain(attributes.filter(|attribute| {
            let attribute = attribute.trim();
            let name = attribute
                .split_once('=')
                .map_or(attribute, |(name, _)| name.trim());
            !name.eq_ignore_ascii_case("domain") && !name.eq_ignore_ascii_case("secure")
        }))
        .collect::<Vec<_>>()
        .join(";");
    HeaderValue::from_str(&rewritten).ok()
}

fn rewrite_location(
    value: &HeaderValue,
    local_origin: &Url,
    upstream_origin: &str,
) -> Option<HeaderValue> {
    let location = value.to_str().ok()?;
    let mut url = match Url::parse(location) {
        Ok(url) => url,
        Err(_) => return Some(value.clone()),
    };
    if url.origin().ascii_serialization() != upstream_origin {
        return Some(value.clone());
    }
    url.set_scheme(local_origin.scheme()).ok()?;
    url.set_host(Some(local_origin.host_str()?)).ok()?;
    url.set_port(local_origin.port()).ok()?;
    HeaderValue::from_str(url.as_str()).ok()
}

fn is_hop_by_hop(name: &HeaderName) -> bool {
    matches!(
        name.as_str(),
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
    )
}

#[cfg(test)]
mod tests {
    use super::{
        build_router, rewrite_cookie_for_local_origin, rewrite_location, HeaderValue, ProxyState,
        Url,
    };
    use axum::{
        body::Body,
        http::{header, Request, Response, StatusCode},
        routing::any,
        Router,
    };
    use std::{net::SocketAddr, path::PathBuf, sync::Arc};
    use tokio::net::TcpListener;

    async fn bind_test_listener() -> (TcpListener, SocketAddr) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        (listener, address)
    }

    fn spawn_test_server(listener: TcpListener, router: Router) -> tokio::task::JoinHandle<()> {
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        task
    }

    #[test]
    fn adapts_upstream_session_cookies_to_the_loopback_origin() {
        let cookie = HeaderValue::from_static(
            "session=secret; Path=/; Domain=.todo.example; Secure; HttpOnly; SameSite=Lax",
        );

        assert_eq!(
            rewrite_cookie_for_local_origin(&cookie).unwrap(),
            HeaderValue::from_static("session=secret; Path=/; HttpOnly; SameSite=Lax")
        );
    }

    #[test]
    fn rewrites_same_server_redirects_to_the_local_origin() {
        let local = Url::parse("http://127.0.0.1:41234/").unwrap();
        let upstream = HeaderValue::from_static("https://todo.example.test/account?next=inbox");

        assert_eq!(
            rewrite_location(&upstream, &local, "https://todo.example.test"),
            Some(HeaderValue::from_static(
                "http://127.0.0.1:41234/account?next=inbox"
            ))
        );
    }

    #[test]
    fn preserves_relative_and_external_redirects() {
        let local = Url::parse("http://127.0.0.1:41234/").unwrap();
        let relative = HeaderValue::from_static("/login?expired=1");
        let external = HeaderValue::from_static("https://identity.example.test/login");

        assert_eq!(
            rewrite_location(&relative, &local, "https://todo.example.test"),
            Some(relative)
        );
        assert_eq!(
            rewrite_location(&external, &local, "https://todo.example.test"),
            Some(external)
        );
    }

    #[tokio::test]
    async fn forwards_session_cookie_and_origin_and_adapts_the_response_cookie() {
        let (upstream_listener, upstream_address) = bind_test_listener().await;
        let upstream_origin = Url::parse(&format!("http://{upstream_address}")).unwrap();
        let expected_upstream_origin =
            HeaderValue::from_str(upstream_origin.origin().ascii_serialization().as_str()).unwrap();
        let upstream_router = Router::new().route(
            "/api/v1/auth/status",
            any(move |request: Request<Body>| async move {
                assert_eq!(
                    request.headers().get(header::COOKIE).unwrap(),
                    "opentodo_session=test-session"
                );
                assert_eq!(
                    request.headers().get(header::ORIGIN).unwrap(),
                    &expected_upstream_origin
                );
                Response::builder()
                    .status(StatusCode::OK)
                    .header(
                        header::SET_COOKIE,
                        "opentodo_session=next-session; Path=/; Domain=.todo.example.test; Secure; HttpOnly; SameSite=Lax",
                    )
                    .body(Body::from(r#"{"authenticated":true}"#))
                    .unwrap()
            }),
        );
        let upstream_task = spawn_test_server(upstream_listener, upstream_router);

        let (proxy_listener, proxy_address) = bind_test_listener().await;
        let local_origin = Url::parse(&format!("http://{proxy_address}")).unwrap();
        let expected_host = proxy_address.to_string();
        let proxy_state = Arc::new(ProxyState {
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap(),
            server_origin: upstream_origin,
            local_origin: local_origin.clone(),
            expected_host,
        });
        let proxy_router = build_router(proxy_state, PathBuf::from("/nonexistent"));
        let proxy_task = spawn_test_server(proxy_listener, proxy_router);
        let local_proxy = Url::parse(&format!("http://{proxy_address}/")).unwrap();
        let response = reqwest::Client::new()
            .get(local_proxy.join("api/v1/auth/status").unwrap())
            .header(header::ORIGIN, local_origin.origin().ascii_serialization())
            .header(header::COOKIE, "opentodo_session=test-session")
            .send()
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        let cookie = response
            .headers()
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();
        assert_eq!(response.text().await.unwrap(), r#"{"authenticated":true}"#);
        assert!(cookie.contains("HttpOnly"));
        assert!(cookie.contains("SameSite=Lax"));
        assert!(!cookie.to_ascii_lowercase().contains("domain="));
        assert!(!cookie.to_ascii_lowercase().contains("secure"));

        upstream_task.abort();
        proxy_task.abort();
    }

    #[tokio::test]
    async fn serves_precompressed_static_assets_with_gzip_encoding() {
        use std::{
            fs,
            time::{SystemTime, UNIX_EPOCH},
        };

        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let static_root = std::env::temp_dir().join(format!(
            "opentodo-desktop-static-{}-{unique}",
            std::process::id()
        ));
        let assets = static_root.join("assets");
        fs::create_dir_all(&assets).unwrap();
        let compressed_asset = b"\x1f\x8bprecompressed-test-asset";
        fs::write(assets.join("main.js.gz"), compressed_asset).unwrap();

        let (listener, address) = bind_test_listener().await;
        let local_origin = Url::parse(&format!("http://{address}")).unwrap();
        let proxy_state = Arc::new(ProxyState {
            client: reqwest::Client::new(),
            server_origin: Url::parse("https://todo.example.test").unwrap(),
            local_origin: local_origin.clone(),
            expected_host: address.to_string(),
        });
        let proxy_task =
            spawn_test_server(listener, build_router(proxy_state, static_root.clone()));
        let response = reqwest::Client::new()
            .get(local_origin.join("assets/main.js").unwrap())
            .header(header::ACCEPT_ENCODING, "gzip")
            .send()
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_ENCODING).unwrap(),
            "gzip"
        );
        assert_eq!(response.bytes().await.unwrap().as_ref(), compressed_asset);

        proxy_task.abort();
        fs::remove_dir_all(static_root).unwrap();
    }
}
