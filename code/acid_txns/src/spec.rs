//! The abstract model of transactions that everything else is verified against.
//!
//! A database is a `Map<Key, Value>`. A transaction is a ghost record of what it
//! has observed (`reads`), what it intends to change (`writes`), and the exact
//! sequence of operations it performed with their results (`log`).
//!
//! The central definitions are:
//!
//! * `agrees(db, reads)`: every value the transaction observed is still the
//!   current value. This is the commit guard.
//! * `replay_ok` / `replay_db`: run a transaction's log *serially*, alone,
//!   against a database, checking every result it saw.
//! * `coherent(t)`: on any database that agrees with `t.reads`, replaying `t.log`
//!   serially reproduces every observed result and ends in
//!   `apply_writes(db, t.writes)`.
//!
//! Coherence plus the commit guard is atomicity and isolation: a transaction that
//! commits is indistinguishable from one that ran alone, instantaneously, at its
//! commit point.
use vstd::prelude::*;

verus! {

pub type Key = u64;

pub type Value = u64;

/// The abstract database state.
pub type Db = Map<Key, Value>;

/// One operation performed by a transaction, with its observed result.
/// `Write { value: None }` is a delete.
pub enum Event {
    Read { key: Key, result: Option<Value> },
    Write { key: Key, value: Option<Value> },
}

pub open spec fn lookup(db: Db, key: Key) -> Option<Value> {
    if db.contains_key(key) {
        Some(db[key])
    } else {
        None
    }
}

/// Put (`Some`) or delete (`None`) a single key.
pub open spec fn db_set(db: Db, key: Key, value: Option<Value>) -> Db {
    match value {
        Some(v) => db.insert(key, v),
        None => db.remove(key),
    }
}

/// Install a whole write set at once.
pub open spec fn apply_writes(db: Db, writes: Map<Key, Option<Value>>) -> Db {
    Map::new(
        db.dom().difference(writes.dom()).union(
            writes.dom().filter(|k: Key| writes[k] is Some),
        ),
        |k: Key|
            if writes.contains_key(k) {
                writes[k].unwrap()
            } else {
                db[k]
            },
    )
}

/// The commit guard: everything the transaction read from the database is
/// still current.
pub open spec fn agrees(db: Db, reads: Map<Key, Option<Value>>) -> bool {
    forall|k: Key| #[trigger] reads.contains_key(k) ==> lookup(db, k) == reads[k]
}

// ---------------------------------------------------------------------------
// Serial execution of a log
// ---------------------------------------------------------------------------

pub open spec fn apply_event(db: Db, e: Event) -> Db {
    match e {
        Event::Read { .. } => db,
        Event::Write { key, value } => db_set(db, key, value),
    }
}

/// Is the result recorded in `e` what a serial execution would see in `db`?
pub open spec fn event_ok(db: Db, e: Event) -> bool {
    match e {
        Event::Read { key, result } => lookup(db, key) == result,
        Event::Write { .. } => true,
    }
}

/// The database after running `log` serially starting from `db`.
pub open spec fn replay_db(db: Db, log: Seq<Event>) -> Db
    decreases log.len(),
{
    if log.len() == 0 {
        db
    } else {
        apply_event(replay_db(db, log.drop_last()), log.last())
    }
}

/// Every result recorded in `log` matches a serial run starting from `db`.
pub open spec fn replay_ok(db: Db, log: Seq<Event>) -> bool
    decreases log.len(),
{
    log.len() == 0 || (replay_ok(db, log.drop_last()) && event_ok(
        replay_db(db, log.drop_last()),
        log.last(),
    ))
}

pub proof fn lemma_replay_push(db: Db, log: Seq<Event>, e: Event)
    ensures
        replay_db(db, log.push(e)) == apply_event(replay_db(db, log), e),
        replay_ok(db, log.push(e)) == (replay_ok(db, log) && event_ok(replay_db(db, log), e)),
{
    assert(log.push(e).drop_last() =~= log);
}

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

pub struct TxnState {
    /// First value observed from the database for each key read.
    pub reads: Map<Key, Option<Value>>,
    /// Buffered writes; `None` is a delete.
    pub writes: Map<Key, Option<Value>>,
    /// Everything the transaction did, in order, with results.
    pub log: Seq<Event>,
}

impl TxnState {
    pub open spec fn empty() -> TxnState {
        TxnState { reads: Map::empty(), writes: Map::empty(), log: Seq::empty() }
    }

    /// Can a read of `key` be answered without consulting the database?
    pub open spec fn has_local(self, key: Key) -> bool {
        self.writes.contains_key(key) || self.reads.contains_key(key)
    }

    /// The transaction's own view of `key`: its buffered write if any,
    /// otherwise the value it first read.
    pub open spec fn local(self, key: Key) -> Option<Value> {
        if self.writes.contains_key(key) {
            self.writes[key]
        } else {
            self.reads[key]
        }
    }

    /// A read answered locally (read-your-writes or a repeated read).
    pub open spec fn read_local(self, key: Key) -> TxnState {
        TxnState { log: self.log.push(Event::Read { key, result: self.local(key) }), ..self }
    }

    /// A first read of `key`, which observed `value` in the database.
    pub open spec fn read_db(self, key: Key, value: Option<Value>) -> TxnState {
        TxnState {
            reads: self.reads.insert(key, value),
            log: self.log.push(Event::Read { key, result: value }),
            ..self
        }
    }

    pub open spec fn write(self, key: Key, value: Option<Value>) -> TxnState {
        TxnState {
            writes: self.writes.insert(key, value),
            log: self.log.push(Event::Write { key, value }),
            ..self
        }
    }
}

/// The key property of a transaction: on *any* database agreeing with its read
/// set, running its log serially reproduces every result it observed and has
/// exactly the effect of installing its write set.
pub open spec fn coherent(t: TxnState) -> bool {
    forall|db: Db| #[trigger]
        agrees(db, t.reads) ==> replay_ok(db, t.log) && replay_db(db, t.log) == apply_writes(
            db,
            t.writes,
        )
}

pub proof fn lemma_empty_coherent()
    ensures
        coherent(TxnState::empty()),
{
    let t = TxnState::empty();
    assert forall|db: Db| #[trigger] agrees(db, t.reads) implies replay_ok(db, t.log) && replay_db(
        db,
        t.log,
    ) == apply_writes(db, t.writes) by {
        assert(apply_writes(db, t.writes) =~= db);
    }
}

pub proof fn lemma_read_local_coherent(t: TxnState, key: Key)
    requires
        coherent(t),
        t.has_local(key),
    ensures
        coherent(t.read_local(key)),
{
    let t2 = t.read_local(key);
    let e = Event::Read { key, result: t.local(key) };
    assert forall|db: Db| #[trigger] agrees(db, t2.reads) implies replay_ok(db, t2.log)
        && replay_db(db, t2.log) == apply_writes(db, t2.writes) by {
        lemma_replay_push(db, t.log, e);
        if !t.writes.contains_key(key) {
            assert(t.reads.contains_key(key));
        }
    }
}

pub proof fn lemma_read_db_coherent(t: TxnState, key: Key, value: Option<Value>)
    requires
        coherent(t),
        !t.has_local(key),
    ensures
        coherent(t.read_db(key, value)),
{
    let t2 = t.read_db(key, value);
    let e = Event::Read { key, result: value };
    assert forall|db: Db| #[trigger] agrees(db, t2.reads) implies replay_ok(db, t2.log)
        && replay_db(db, t2.log) == apply_writes(db, t2.writes) by {
        assert forall|k: Key| #[trigger] t.reads.contains_key(k) implies lookup(db, k)
            == t.reads[k] by {
            assert(t2.reads.contains_key(k));
        }
        assert(agrees(db, t.reads));
        assert(t2.reads.contains_key(key));
        lemma_replay_push(db, t.log, e);
    }
}

pub proof fn lemma_write_coherent(t: TxnState, key: Key, value: Option<Value>)
    requires
        coherent(t),
    ensures
        coherent(t.write(key, value)),
{
    let t2 = t.write(key, value);
    let e = Event::Write { key, value };
    assert forall|db: Db| #[trigger] agrees(db, t2.reads) implies replay_ok(db, t2.log)
        && replay_db(db, t2.log) == apply_writes(db, t2.writes) by {
        lemma_replay_push(db, t.log, e);
        lemma_apply_writes_insert(db, t.writes, key, value);
    }
}

pub proof fn lemma_apply_writes_insert(
    db: Db,
    writes: Map<Key, Option<Value>>,
    key: Key,
    value: Option<Value>,
)
    ensures
        apply_writes(db, writes.insert(key, value)) == db_set(
            apply_writes(db, writes),
            key,
            value,
        ),
{
    assert(apply_writes(db, writes.insert(key, value)) =~= db_set(
        apply_writes(db, writes),
        key,
        value,
    ));
}

/// What committing buys you. If the guard holds at the commit point, then the
/// transaction's whole history is equivalent to running it serially right there.
pub proof fn lemma_commit_is_serial(db: Db, t: TxnState)
    requires
        coherent(t),
        agrees(db, t.reads),
    ensures
        replay_ok(db, t.log),
        replay_db(db, t.log) == apply_writes(db, t.writes),
{
}

// ---------------------------------------------------------------------------
// Serial histories (sequences of committed transactions)
// ---------------------------------------------------------------------------

/// The database after running each transaction log in `history`, one after
/// another, starting from the empty database.
pub open spec fn serial_db(history: Seq<Seq<Event>>) -> Db
    decreases history.len(),
{
    if history.len() == 0 {
        Map::empty()
    } else {
        replay_db(serial_db(history.drop_last()), history.last())
    }
}

/// Every result observed by every transaction in `history` matches that
/// serial run.
pub open spec fn serial_ok(history: Seq<Seq<Event>>) -> bool
    decreases history.len(),
{
    history.len() == 0 || (serial_ok(history.drop_last()) && replay_ok(
        serial_db(history.drop_last()),
        history.last(),
    ))
}

pub proof fn lemma_serial_push(history: Seq<Seq<Event>>, log: Seq<Event>)
    ensures
        serial_db(history.push(log)) == replay_db(serial_db(history), log),
        serial_ok(history.push(log)) == (serial_ok(history) && replay_ok(serial_db(history), log)),
{
    assert(history.push(log).drop_last() =~= history);
}

// ---------------------------------------------------------------------------
// Key/value logs, used by the implementation's read and write sets
// ---------------------------------------------------------------------------

/// The map described by a list of `(key, value)` entries; later entries win.
pub open spec fn map_of(log: Seq<(Key, Option<Value>)>) -> Map<Key, Option<Value>>
    decreases log.len(),
{
    if log.len() == 0 {
        Map::empty()
    } else {
        map_of(log.drop_last()).insert(log.last().0, log.last().1)
    }
}

pub proof fn lemma_map_of_push(log: Seq<(Key, Option<Value>)>, key: Key, value: Option<Value>)
    ensures
        map_of(log.push((key, value))) == map_of(log).insert(key, value),
{
    assert(log.push((key, value)).drop_last() =~= log);
}

/// Checking each entry of a read log against the database establishes the
/// commit guard for the read set it describes.
pub proof fn lemma_validated(db: Db, log: Seq<(Key, Option<Value>)>)
    requires
        forall|i: int| 0 <= i < log.len() ==> lookup(db, #[trigger] log[i].0) == log[i].1,
    ensures
        agrees(db, map_of(log)),
    decreases log.len(),
{
    if log.len() > 0 {
        let prefix = log.drop_last();
        assert forall|i: int| 0 <= i < prefix.len() implies lookup(db, #[trigger] prefix[i].0)
            == prefix[i].1 by {
            assert(prefix[i] == log[i]);
        }
        lemma_validated(db, prefix);
        assert(lookup(db, log[log.len() - 1].0) == log[log.len() - 1].1);
    }
}

} // verus!
