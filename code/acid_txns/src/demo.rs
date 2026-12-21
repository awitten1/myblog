//! A small client of the stage 2 database: concurrent bank transfers.
//!
//! `seed`, `transfer` and `total` are verified clients, which checks that the
//! database's preconditions are satisfiable in practice. `run` spawns threads
//! and is not verified.
use crate::db::Database;
use vstd::prelude::*;

verus! {

/// Create accounts `0..n`, each holding `balance`.
pub fn seed(db: &Database, n: u64, balance: u64) -> (ok: bool)
    requires
        db.wf(),
{
    let mut txn = db.begin();
    let mut i: u64 = 0;
    while i < n
        invariant
            db.wf(),
            txn.wf(db),
        decreases n - i,
    {
        db.write(&mut txn, i, Some(balance));
        i += 1;
    }
    db.commit(txn)
}

pub enum Transfer {
    Done,
    /// Lost a race with another transaction; safe to retry.
    Conflict,
    /// Missing account, insufficient funds, or overflow.
    Rejected,
}

/// Move `amount` from one account to another, atomically.
pub fn transfer(db: &Database, from: u64, to: u64, amount: u64) -> Transfer
    requires
        db.wf(),
{
    let mut txn = db.begin();
    let a = db.read(&mut txn, from);
    let b = db.read(&mut txn, to);
    match (a, b) {
        (Some(a), Some(b)) => {
            if from != to && a >= amount && b <= u64::MAX - amount {
                db.write(&mut txn, from, Some(a - amount));
                db.write(&mut txn, to, Some(b + amount));
                if db.commit(txn) {
                    Transfer::Done
                } else {
                    Transfer::Conflict
                }
            } else {
                db.abort(txn);
                Transfer::Rejected
            }
        },
        _ => {
            db.abort(txn);
            Transfer::Rejected
        },
    }
}

/// Sum the balances of accounts `0..n` in one transaction. `None` means the
/// snapshot was invalidated by a concurrent commit (or the sum overflowed).
pub fn total(db: &Database, n: u64) -> Option<u64>
    requires
        db.wf(),
{
    let mut txn = db.begin();
    let mut sum: u64 = 0;
    let mut i: u64 = 0;
    while i < n
        invariant
            db.wf(),
            txn.wf(db),
        decreases n - i,
    {
        if let Some(v) = db.read(&mut txn, i) {
            if v > u64::MAX - sum {
                db.abort(txn);
                return None;
            }
            sum += v;
        }
        i += 1;
    }
    if db.commit(txn) {
        Some(sum)
    } else {
        None
    }
}

} // verus!

const ACCOUNTS: u64 = 8;
const BALANCE: u64 = 1_000;
const THREADS: u64 = 4;
const TRANSFERS: u64 = 20_000;

#[verifier::external]
pub fn run() {
    use std::sync::Arc;

    let db = Arc::new(Database::new());
    assert!(seed(&db, ACCOUNTS, BALANCE));

    let workers: Vec<_> = (0..THREADS)
        .map(|t| {
            let db = Arc::clone(&db);
            std::thread::spawn(move || {
                // A tiny deterministic generator; good enough to mix accounts.
                let mut x = 0x9E37_79B9_7F4A_7C15u64.wrapping_mul(t + 1);
                let mut next = || {
                    x ^= x << 13;
                    x ^= x >> 7;
                    x ^= x << 17;
                    x
                };
                let (mut done, mut conflicts, mut rejected) = (0u64, 0u64, 0u64);
                for _ in 0..TRANSFERS {
                    let (from, to, amount) = (next() % ACCOUNTS, next() % ACCOUNTS, next() % 50);
                    loop {
                        match transfer(&db, from, to, amount) {
                            Transfer::Done => done += 1,
                            Transfer::Rejected => rejected += 1,
                            Transfer::Conflict => {
                                conflicts += 1;
                                continue;
                            }
                        }
                        break;
                    }
                }
                (done, conflicts, rejected)
            })
        })
        .collect();

    // Audit concurrently with the transfers: any snapshot that commits must
    // see the full amount of money.
    let mut audits = 0u64;
    while workers.iter().any(|w| !w.is_finished()) {
        if let Some(sum) = total(&db, ACCOUNTS) {
            assert_eq!(sum, ACCOUNTS * BALANCE, "a committed audit saw money appear or vanish");
            audits += 1;
        }
    }

    let (mut done, mut conflicts, mut rejected) = (0, 0, 0);
    for w in workers {
        let (d, c, r) = w.join().unwrap();
        done += d;
        conflicts += c;
        rejected += r;
    }
    let sum = total(&db, ACCOUNTS).expect("no concurrent writers remain");
    println!("transfers committed: {done}, retried after conflict: {conflicts}, rejected: {rejected}");
    println!("consistent audits during the run: {audits}");
    println!("final total: {sum} (expected {})", ACCOUNTS * BALANCE);
    assert_eq!(sum, ACCOUNTS * BALANCE);
}
