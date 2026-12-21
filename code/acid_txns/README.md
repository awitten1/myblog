# acid_txns

A prototype in-memory transactional key-value store whose atomicity and
isolation are machine-checked with [Verus](https://github.com/verus-lang/verus).
Durability is out of scope (there is no crash model yet), and consistency is
left to the application.

## Running

    VERUS=/path/to/verus-release/verus ./verify.sh        # verify
    VERUS=/path/to/verus-release/verus ./verify.sh run    # verify, compile, run demo

Developed against Verus `0.2026.12.13.c2ee748`.

## What is proved

The model (`src/spec.rs`): a database is a `Map<Key, Value>`. Each transaction
has a ghost read set, write set, and a log of every operation with its result.

- **Coherence.** For any database that agrees with a transaction's read set,
  replaying its log serially reproduces every result it saw and has exactly
  the effect of installing its write set.
- **Commit guard.** A transaction may commit only if the database still agrees
  with its read set; commit installs the write set in one step.
- **Serializability** (`serializable` in `src/sm.rs`). Running the committed
  transactions one at a time in commit order, from the empty database,
  reproduces every result they observed and yields the current database.
  The serial order is the order in which commits took the lock, so it also
  respects real time, but real time is not part of the model and that part is
  an informal argument.

## Layout

| File | Contents |
| --- | --- |
| `src/spec.rs` | Abstract model and its lemmas |
| `src/store.rs` | Stage 1: single-threaded store; interleaved optimistic transactions with value-based validation |
| `src/sm.rs` | The concurrent system as a tokenized state machine, with the serializability invariant |
| `src/db.rs` | Stage 2: the store behind a reader-writer lock, each operation tied to one state-machine transition |
| `src/demo.rs` | Verified bank-transfer client, plus an unverified multi-threaded driver |

## Limits

- **Aborted transactions** may have seen an inconsistent snapshot (no opacity);
  only committed ones are constrained.
- **No liveness.** Termination of lock acquisition and freedom from starvation
  are not proved.
- **Trusted:** the definitions in `spec.rs` and the invariant statement in
  `sm.rs`, Verus and Z3, `vstd` (including its `RwLock` and its `HashMap`
  specifications), and rustc.
- **Coarse concurrency.** One global lock; `begin` takes it exclusively just to
  allocate a ghost transaction id.
