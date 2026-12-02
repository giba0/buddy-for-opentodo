use opentodo_core::sync::{wins, Clock};

#[test]
fn winner_uses_timestamp_then_device_id() {
    assert!(wins(101, "a", 100, "z"));
    assert!(!wins(99, "z", 100, "a"));
    assert!(wins(100, "b", 100, "a"));
    assert!(!wins(100, "a", 100, "a"));
    assert!(!wins(100, "a", 100, "b"));
}

#[test]
fn clock_advances_on_local_and_received_operations() {
    let mut clock = Clock::new(100, 0);
    assert_eq!(clock.tick(90).unwrap(), 101);
    clock.observe(150);
    assert_eq!(clock.tick(120).unwrap(), 151);
    assert_eq!(clock.tick(200).unwrap(), 200);
    assert_eq!(clock.last(), 200);
}

#[test]
fn clock_respects_offset_and_rejects_overflow() {
    let mut clock = Clock::new(10, -5);
    assert_eq!(clock.tick(100).unwrap(), 95);
    let mut full = Clock::new(i64::MAX, 0);
    assert!(full.tick(100).is_err());
}

#[test]
fn exchange_corrects_offset_and_far_future_seed() {
    let mut clock = Clock::new(1_000_000, 42);
    clock.reconcile(500_000, 496_000).unwrap();
    assert_eq!(clock.last(), 500_000);
    assert_eq!(clock.offset(), 4_000);
    clock.reconcile(500_000, 498_000).unwrap();
    assert_eq!(clock.offset(), 0);
}
