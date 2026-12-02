//! Core ordering rules from the OpenTodo synchronization protocol.

/// Returns whether an incoming field value supersedes the current value.
pub fn wins(
    incoming_ts: i64,
    incoming_device: &str,
    current_ts: i64,
    current_device: &str,
) -> bool {
    incoming_ts > current_ts || (incoming_ts == current_ts && incoming_device > current_device)
}

/// In-memory logical clock. Callers must persist both values atomically with operations.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Clock {
    last: i64,
    offset: i64,
}

impl Clock {
    pub fn new(last: i64, offset: i64) -> Self {
        Self { last, offset }
    }

    pub fn last(&self) -> i64 {
        self.last
    }

    pub fn offset(&self) -> i64 {
        self.offset
    }

    /// Apply the server time after a successful exchange, in milliseconds.
    pub fn reconcile(&mut self, server_time: i64, now: i64) -> Result<(), &'static str> {
        let skew = server_time.checked_sub(now).ok_or("Clock overflow")?;
        let offset = if skew.unsigned_abs() > 2_000 { skew } else { 0 };
        if i128::from(self.last) - i128::from(server_time) > 150_000 {
            self.last = server_time;
        }
        self.offset = offset;
        Ok(())
    }

    /// Advance the clock when an operation is received.
    pub fn observe(&mut self, timestamp: i64) {
        self.last = self.last.max(timestamp);
    }

    /// Stamp a local operation using wall time in milliseconds.
    pub fn tick(&mut self, now: i64) -> Result<i64, &'static str> {
        let adjusted = now.checked_add(self.offset).ok_or("Clock overflow")?;
        let next = self.last.checked_add(1).ok_or("Clock overflow")?;
        self.last = adjusted.max(next);
        Ok(self.last)
    }
}
