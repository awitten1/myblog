//! A prototype in-memory transactional key-value store with machine-checked
//! atomicity and isolation, written in Rust and verified with Verus.
//!
//! * `spec`  - the abstract model: transactions, serial replay, coherence.
//! * `store` - stage 1: a single-threaded store with optimistic transactions.
//! * `sm`    - the abstract concurrent system and its serializability invariant.
//! * `db`    - stage 2: the store behind a lock, proved to refine `sm`.
//! * `demo`  - concurrent bank transfers.
#![allow(non_snake_case)]

mod db;
mod demo;
mod sm;
mod spec;
mod store;

#[verifier::external]
fn main() {
    demo::run();
}
