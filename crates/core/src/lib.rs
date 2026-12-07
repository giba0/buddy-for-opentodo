//! Application core, independent of the desktop runtime.

/// A validated origin for an OpenTodo server: HTTPS, or plain HTTP on the user's own network.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerOrigin(String);

impl ServerOrigin {
    pub fn parse(input: &str) -> Result<Self, &'static str> {
        let parsed = url::Url::parse(input).map_err(|_| "Invalid server URL")?;
        let allowed = match parsed.scheme() {
            "https" => true,
            "http" => parsed.host().is_some_and(on_own_network),
            _ => false,
        };
        if !allowed
            || parsed.host_str().is_none()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.path() != "/"
            || parsed.query().is_some()
            || parsed.fragment().is_some()
        {
            return Err("The server URL must be an HTTPS origin (plain HTTP only for localhost, a private address, or a .local name) without credentials, path, query, or fragment");
        }
        Ok(Self(parsed.origin().ascii_serialization()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Whether the token travels unencrypted to this server.
    pub fn is_plain_http(&self) -> bool {
        self.0.starts_with("http://")
    }
}

/// This computer, a private or link-local address, or a `.local` name.
fn on_own_network(host: url::Host<&str>) -> bool {
    let v4 = |ip: std::net::Ipv4Addr| ip.is_loopback() || ip.is_private() || ip.is_link_local();
    match host {
        url::Host::Domain(name) => name == "localhost" || name.ends_with(".local"),
        url::Host::Ipv4(ip) => v4(ip),
        url::Host::Ipv6(ip) => match ip.to_ipv4_mapped() {
            Some(mapped) => v4(mapped),
            // fc00::/7 is unique local, fe80::/10 is link-local.
            None => {
                ip.is_loopback()
                    || ip.segments()[0] & 0xfe00 == 0xfc00
                    || ip.segments()[0] & 0xffc0 == 0xfe80
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::ServerOrigin;

    #[test]
    fn takes_plain_http_only_on_the_own_network() {
        for local in [
            "http://localhost:8080",
            "http://127.0.0.1:8080",
            "http://192.168.1.4:8080",
            "http://10.0.0.2",
            "http://172.31.255.1",
            "http://169.254.1.1",
            "http://nas.local",
            "http://NAS.LOCAL:8418",
            "http://[::1]:8080",
            "http://[fd12::1]",
            "http://[fe80::1]",
        ] {
            let origin = ServerOrigin::parse(local).expect(local);
            assert!(origin.is_plain_http());
        }
        for public in [
            "http://todo.example.com",
            "http://8.8.8.8",
            "http://172.32.0.1",
            "http://100.64.0.1",
            "http://nas",
            "http://nas.local.example.com",
            "http://localhost.example.com",
            "http://192.168.1.4.nip.io",
            "http://[2001:db8::1]",
            "http://[::ffff:8.8.8.8]",
            "ftp://192.168.1.4",
            "http://user@192.168.1.4",
        ] {
            assert!(ServerOrigin::parse(public).is_err(), "{public}");
        }
        assert!(!ServerOrigin::parse("https://todo.example.com")
            .unwrap()
            .is_plain_http());
    }
}

#[derive(Debug, serde::Deserialize)]
pub struct AccountUser {
    pub id: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct AccountAuth {
    pub method: String,
    pub scope: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct AccountEncryption {
    pub enabled: bool,
}

#[derive(Debug, serde::Deserialize)]
pub struct AccountInfo {
    pub user: AccountUser,
    pub auth: AccountAuth,
    pub encryption: AccountEncryption,
}

impl AccountInfo {
    pub fn from_json(bytes: &[u8]) -> Result<Self, &'static str> {
        let account: Self =
            serde_json::from_slice(bytes).map_err(|_| "Invalid account response")?;
        if account.user.id.trim().is_empty()
            || account.auth.method != "token"
            || account.auth.scope.trim().is_empty()
        {
            return Err("Invalid account identity or token scope");
        }
        Ok(account)
    }
}
