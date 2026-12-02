use opentodo_core::ServerHealth;

#[test]
fn accepts_healthy_response_with_version() {
    let health =
        ServerHealth::from_json(br#"{"status":"ok","version":"v1.11.0","app_sign_in":true}"#)
            .unwrap();
    assert_eq!(health.version, "v1.11.0");
}

#[test]
fn rejects_unhealthy_missing_or_invalid_responses() {
    for input in [
        br#"{"status":"unhealthy","version":"1"}"#.as_slice(),
        br#"{"status":"ok"}"#,
        br#"{"status":"ok","version":""}"#,
        b"not json",
    ] {
        assert!(ServerHealth::from_json(input).is_err());
    }
}
