//! Stage 2: a thread-safe transactional database.
//!
//! The stage 1 `Store` sits behind a reader-writer lock. Transactions run
//! optimistically: writes are buffered privately, first reads take the lock in
//! shared mode, and commit takes it exclusively to validate and install.
//!
//! The proof connects this to the abstract machine in `sm.rs`. The lock's
//! invariant says the physical store equals the machine's `db` token, and each
//! transaction handle owns the token for its entry in the machine's `txns` map,
//! kept equal to the handle's own ghost state. Every operation below performs
//! exactly one transition of the machine, so the machine's `serializable`
//! invariant holds of the running system.
use crate::sm::TxnSM;
use crate::spec::*;
use crate::store::{Store, Txn as TxnBuf};
use vstd::prelude::*;
use vstd::rwlock::*;
use vstd::tokens::InstanceId;

verus! {

/// What the lock protects: the store, plus the ghost tokens that only change
/// under the lock.
pub struct Locked {
    store: Store,
    db: Tracked<TxnSM::db>,
    history: Tracked<TxnSM::history>,
    next_id: Tracked<TxnSM::next_id>,
}

pub struct DbPred {
    pub inst: InstanceId,
}

impl RwLockPredicate<Locked> for DbPred {
    closed spec fn inv(self, v: Locked) -> bool {
        &&& v.store.wf()
        &&& v.db@.instance_id() == self.inst
        &&& v.history@.instance_id() == self.inst
        &&& v.next_id@.instance_id() == self.inst
        // The physical store is the abstract database.
        &&& v.db@.value() == v.store@
    }
}

pub struct Database {
    lock: RwLock<Locked, DbPred>,
    inst: Tracked<TxnSM::Instance>,
}

/// A handle on an open transaction.
pub struct Txn {
    buf: TxnBuf,
    /// Always `Some`; an `Option` only so proofs can move the token out and back.
    token: Tracked<Option<TxnSM::txns>>,
}

impl View for Txn {
    type V = TxnState;

    closed spec fn view(&self) -> TxnState {
        self.buf@
    }
}

impl Txn {
    /// The handle belongs to `db`, and its token in the abstract machine
    /// matches its local state.
    pub closed spec fn wf(&self, db: &Database) -> bool {
        &&& self.buf.wf()
        &&& self.token@ is Some
        &&& self.token@.unwrap().instance_id() == db.inst@.id()
        &&& self.token@.unwrap().value() == self.buf@
    }
}

impl Database {
    pub closed spec fn wf(&self) -> bool {
        self.lock.pred() == (DbPred { inst: self.inst@.id() })
    }

    pub fn new() -> (d: Database)
        ensures
            d.wf(),
    {
        let tracked (
            Tracked(inst),
            Tracked(db),
            Tracked(history),
            Tracked(next_id),
            Tracked(_txns),
        ) = TxnSM::Instance::initialize();
        let locked = Locked {
            store: Store::new(),
            db: Tracked(db),
            history: Tracked(history),
            next_id: Tracked(next_id),
        };
        let lock = RwLock::new(locked, Ghost(DbPred { inst: inst.id() }));
        Database { lock, inst: Tracked(inst) }
    }

    pub fn begin(&self) -> (txn: Txn)
        requires
            self.wf(),
        ensures
            txn.wf(self),
            txn@ == TxnState::empty(),
    {
        let (mut locked, handle) = self.lock.acquire_write();
        let tracked token = self.inst.borrow().begin(locked.next_id.borrow_mut());
        handle.release_write(locked);
        Txn { buf: TxnBuf::new(), token: Tracked(Some(token)) }
    }

    /// Read `key`. Sees the transaction's own writes, and returns the same
    /// value if the transaction has read `key` before.
    pub fn read(&self, txn: &mut Txn, key: Key) -> (r: Option<Value>)
        requires
            self.wf(),
            old(txn).wf(self),
        ensures
            final(txn).wf(self),
            final(txn)@.log == old(txn)@.log.push(Event::Read { key, result: r }),
            final(txn)@.writes == old(txn)@.writes,
            old(txn)@.has_local(key) ==> r == old(txn)@.local(key),
    {
        match txn.buf.read_local(key) {
            Some(v) => {
                proof {
                    let tracked tok = txn.token.borrow_mut().tracked_take();
                    let tracked tok = self.inst.borrow().read_local(tok.key(), key, tok);
                    *txn.token.borrow_mut() = Some(tok);
                }
                v
            },
            None => {
                let handle = self.lock.acquire_read();
                let locked = handle.borrow();
                let v = locked.store.get(key);
                proof {
                    let tracked tok = txn.token.borrow_mut().tracked_take();
                    let tracked tok = self.inst.borrow().read_db(tok.key(), key, locked.db.borrow(), tok);
                    *txn.token.borrow_mut() = Some(tok);
                }
                txn.buf.record_read(key, v);
                handle.release_read();
                v
            },
        }
    }

    /// Buffer a put (`Some`) or delete (`None`). Nothing is visible to other
    /// transactions until commit.
    pub fn write(&self, txn: &mut Txn, key: Key, value: Option<Value>)
        requires
            self.wf(),
            old(txn).wf(self),
        ensures
            final(txn).wf(self),
            final(txn)@ == old(txn)@.write(key, value),
    {
        txn.buf.write(key, value);
        proof {
            let tracked tok = txn.token.borrow_mut().tracked_take();
            let tracked tok = self.inst.borrow().write(tok.key(), key, value, tok);
            *txn.token.borrow_mut() = Some(tok);
        }
    }

    /// Try to commit. Returns `false`, changing nothing, if a key the
    /// transaction read has since been changed by another committed transaction.
    ///
    /// Success performs the abstract machine's `commit` transition, which
    /// appends this transaction to the serial history. Failure performs `abort`.
    pub fn commit(&self, txn: Txn) -> (ok: bool)
        requires
            self.wf(),
            txn.wf(self),
    {
        let Txn { buf, token: Tracked(token) } = txn;
        let tracked token = token.tracked_unwrap();
        let (mut locked, handle) = self.lock.acquire_write();
        let ok = locked.store.commit(&buf);
        proof {
            if ok {
                self.inst.borrow().commit(
                    token.key(),
                    locked.db.borrow_mut(),
                    locked.history.borrow_mut(),
                    token,
                );
            } else {
                self.inst.borrow().abort(token.key(), token);
            }
        }
        handle.release_write(locked);
        ok
    }

    /// Abandon the transaction. Its buffered writes are discarded.
    pub fn abort(&self, txn: Txn)
        requires
            self.wf(),
            txn.wf(self),
    {
        let Txn { buf: _, token: Tracked(token) } = txn;
        let tracked token = token.tracked_unwrap();
        proof {
            self.inst.borrow().abort(token.key(), token);
        }
    }
}

} // verus!
