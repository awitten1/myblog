//! Stage 1: a single-threaded transactional key-value store.
//!
//! Transactions buffer their writes and remember what they read. Several may be
//! open at once and interleave freely; `Store::commit` validates the read set by
//! value and installs the write set only if nothing the transaction read has
//! changed. Aborting is just dropping the `Txn`.
use crate::spec::*;
use std::collections::HashMap;
use vstd::prelude::*;
use vstd::std_specs::hash::hash_map_wf;

verus! {

broadcast use vstd::std_specs::hash::group_hash_axioms;

pub struct Store {
    map: HashMap<Key, Value>,
}

impl View for Store {
    type V = Db;

    closed spec fn view(&self) -> Db {
        self.map@
    }
}

/// The executable side of a transaction.
///
/// The logs are what `commit` iterates over; the hash maps answer reads. The
/// ghost `hist` is the full operation history used by the specification.
pub struct Txn {
    rlog: Vec<(Key, Option<Value>)>,
    rcache: HashMap<Key, Option<Value>>,
    wlog: Vec<(Key, Option<Value>)>,
    wcache: HashMap<Key, Option<Value>>,
    hist: Ghost<Seq<Event>>,
}

impl View for Txn {
    type V = TxnState;

    closed spec fn view(&self) -> TxnState {
        TxnState { reads: self.rcache@, writes: self.wcache@, log: self.hist@ }
    }
}

impl Txn {
    pub closed spec fn wf(&self) -> bool {
        &&& hash_map_wf(&self.rcache)
        &&& hash_map_wf(&self.wcache)
        &&& self.rcache@ == map_of(self.rlog@)
        &&& self.wcache@ == map_of(self.wlog@)
        &&& coherent(self@)
    }

    /// Well-formed transactions are coherent: see `spec::coherent`.
    pub proof fn lemma_coherent(&self)
        requires
            self.wf(),
        ensures
            coherent(self@),
    {
    }

    pub fn new() -> (t: Txn)
        ensures
            t.wf(),
            t@ == TxnState::empty(),
    {
        proof {
            lemma_empty_coherent();
        }
        Txn {
            rlog: Vec::new(),
            rcache: HashMap::new(),
            wlog: Vec::new(),
            wcache: HashMap::new(),
            hist: Ghost(Seq::empty()),
        }
    }

    /// Try to answer a read from the transaction's own state.
    pub fn read_local(&mut self, key: Key) -> (r: Option<Option<Value>>)
        requires
            old(self).wf(),
        ensures
            final(self).wf(),
            r is Some == old(self)@.has_local(key),
            r is Some ==> final(self)@ == old(self)@.read_local(key) && r.unwrap() == old(self)@.local(
                key,
            ),
            r is None ==> final(self)@ == old(self)@,
    {
        let found = match self.wcache.get(&key) {
            Some(v) => Some(*v),
            None => match self.rcache.get(&key) {
                Some(v) => Some(*v),
                None => None,
            },
        };
        if found.is_some() {
            proof {
                lemma_read_local_coherent(self@, key);
                self.hist@ = self.hist@.push(Event::Read { key, result: found.unwrap() });
            }
        }
        found
    }

    /// Record a value freshly read from the database.
    pub fn record_read(&mut self, key: Key, value: Option<Value>)
        requires
            old(self).wf(),
            !old(self)@.has_local(key),
        ensures
            final(self).wf(),
            final(self)@ == old(self)@.read_db(key, value),
    {
        proof {
            lemma_read_db_coherent(self@, key, value);
            lemma_map_of_push(self.rlog@, key, value);
            self.hist@ = self.hist@.push(Event::Read { key, result: value });
        }
        self.rlog.push((key, value));
        self.rcache.insert(key, value);
    }

    /// Buffer a put (`Some`) or delete (`None`).
    pub fn write(&mut self, key: Key, value: Option<Value>)
        requires
            old(self).wf(),
        ensures
            final(self).wf(),
            final(self)@ == old(self)@.write(key, value),
    {
        proof {
            lemma_write_coherent(self@, key, value);
            lemma_map_of_push(self.wlog@, key, value);
            self.hist@ = self.hist@.push(Event::Write { key, value });
        }
        self.wlog.push((key, value));
        self.wcache.insert(key, value);
    }
}

impl Store {
    pub closed spec fn wf(&self) -> bool {
        hash_map_wf(&self.map)
    }

    pub fn new() -> (s: Store)
        ensures
            s.wf(),
            s@ == Map::<Key, Value>::empty(),
    {
        Store { map: HashMap::new() }
    }

    pub fn get(&self, key: Key) -> (r: Option<Value>)
        requires
            self.wf(),
        ensures
            r == lookup(self@, key),
    {
        match self.map.get(&key) {
            Some(v) => Some(*v),
            None => None,
        }
    }

    fn set(&mut self, key: Key, value: Option<Value>)
        requires
            old(self).wf(),
        ensures
            final(self).wf(),
            final(self)@ == db_set(old(self)@, key, value),
    {
        match value {
            Some(v) => {
                self.map.insert(key, v);
            },
            None => {
                self.map.remove(&key);
            },
        }
    }

    pub fn begin(&self) -> (t: Txn)
        ensures
            t.wf(),
            t@ == TxnState::empty(),
    {
        Txn::new()
    }

    /// Read `key` on behalf of `txn`.
    pub fn read(&self, txn: &mut Txn, key: Key) -> (r: Option<Value>)
        requires
            self.wf(),
            old(txn).wf(),
        ensures
            final(txn).wf(),
            old(txn)@.has_local(key) ==> final(txn)@ == old(txn)@.read_local(key),
            !old(txn)@.has_local(key) ==> final(txn)@ == old(txn)@.read_db(key, lookup(self@, key)),
            final(txn)@.log.last() == (Event::Read { key, result: r }),
    {
        match txn.read_local(key) {
            Some(v) => v,
            None => {
                let v = self.get(key);
                txn.record_read(key, v);
                v
            },
        }
    }

    /// Does everything `txn` read still hold?
    pub fn validate(&self, txn: &Txn) -> (ok: bool)
        requires
            self.wf(),
            txn.wf(),
        ensures
            ok ==> agrees(self@, txn@.reads),
    {
        let n = txn.rlog.len();
        let mut i: usize = 0;
        while i < n
            invariant
                n == txn.rlog@.len(),
                i <= n,
                self.wf(),
                forall|j: int| 0 <= j < i ==> lookup(self@, #[trigger] txn.rlog@[j].0) == txn.rlog@[j].1,
            decreases n - i,
        {
            let (k, v) = txn.rlog[i];
            if self.get(k) != v {
                return false;
            }
            i += 1;
        }
        proof {
            lemma_validated(self@, txn.rlog@);
        }
        true
    }

    /// Install `txn`'s write set unconditionally.
    fn install(&mut self, txn: &Txn)
        requires
            old(self).wf(),
            txn.wf(),
        ensures
            final(self).wf(),
            final(self)@ == apply_writes(old(self)@, txn@.writes),
    {
        let n = txn.wlog.len();
        let mut i: usize = 0;
        proof {
            assert(apply_writes(self@, map_of(txn.wlog@.take(0))) =~= self@);
        }
        while i < n
            invariant
                n == txn.wlog@.len(),
                i <= n,
                self.wf(),
                self@ == apply_writes(old(self)@, map_of(txn.wlog@.take(i as int))),
            decreases n - i,
        {
            let (k, v) = txn.wlog[i];
            proof {
                let prefix = txn.wlog@.take(i as int);
                assert(txn.wlog@.take(i + 1) =~= prefix.push((k, v)));
                lemma_map_of_push(prefix, k, v);
                lemma_apply_writes_insert(old(self)@, map_of(prefix), k, v);
            }
            self.set(k, v);
            i += 1;
        }
        proof {
            assert(txn.wlog@.take(n as int) =~= txn.wlog@);
        }
    }

    /// Commit `txn` if it is still valid; otherwise leave the store untouched.
    ///
    /// On success the transaction's entire history is equivalent to having run
    /// serially against the pre-commit state.
    pub fn commit(&mut self, txn: &Txn) -> (ok: bool)
        requires
            old(self).wf(),
            txn.wf(),
        ensures
            final(self).wf(),
            ok ==> {
                &&& agrees(old(self)@, txn@.reads)
                &&& final(self)@ == apply_writes(old(self)@, txn@.writes)
                &&& replay_ok(old(self)@, txn@.log)
                &&& final(self)@ == replay_db(old(self)@, txn@.log)
            },
            !ok ==> final(self)@ == old(self)@,
    {
        if !self.validate(txn) {
            return false;
        }
        proof {
            lemma_commit_is_serial(self@, txn@);
        }
        self.install(txn);
        true
    }
}

} // verus!
