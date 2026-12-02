use opentodo_core::ServerOrigin;

#[test]
fn accepts_https_origin_and_normalizes_trailing_slash() {
    assert_eq!(
        ServerOrigin::parse("https://example.com/")
            .unwrap()
            .as_str(),
        "https://example.com"
    );
}

#[test]
fn rejects_unsafe_or_non_origin_urls() {
    for input in [
        "http://example.com",
        "https://user:pass@example.com",
        "https://example.com/path",
        "https://example.com/?token=secret",
        "https://example.com/#fragment",
        "not a url",
    ] {
        assert!(ServerOrigin::parse(input).is_err(), "accepted {input}");
    }
}
