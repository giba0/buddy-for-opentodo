use opentodo_core::AccountInfo;

#[test]
fn parses_account_identity_scope_and_encryption() {
    let input = br#"{"user":{"id":"user-1"},"auth":{"method":"token","scope":"full"},"encryption":{"enabled":false}}"#;
    let account = AccountInfo::from_json(input).unwrap();
    assert_eq!(account.user.id, "user-1");
    assert_eq!(account.auth.scope, "full");
    assert!(!account.encryption.enabled);
}

#[test]
fn rejects_missing_security_fields_and_empty_identity() {
    for input in [br#"{"user":{"id":"u"},"auth":{"method":"token","scope":"full"}}"#.as_slice(), br#"{"user":{"id":""},"auth":{"method":"token","scope":"full"},"encryption":{"enabled":false}}"#, br#"{"user":{"id":"u"},"auth":{"method":"session","scope":"full"},"encryption":{"enabled":false}}"#] {
        assert!(AccountInfo::from_json(input).is_err());
    }
}
