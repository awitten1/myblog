//! The abstract transaction system, as a tokenized state machine.
//!
//! This is the specification of the *concurrent* database. Its state is the
//! abstract database, the set of open transactions, and the list of committed
//! transaction logs in commit order. The implementation holds ghost tokens for
//! pieces of this state and can only change them through the transitions below,
//! so every execution of the implementation is an execution of this machine.
//!
//! The invariant `serializable` is the atomicity + isolation theorem: running
//! the committed transactions one at a time, in commit order, from the empty
//! database reproduces every result any of them observed and yields exactly the
//! current database.
use crate::spec::*;
use verus_state_machines_macros::tokenized_state_machine;
use vstd::prelude::*;

verus! {

tokenized_state_machine!{
    TxnSM {
        fields {
            /// The abstract database.
            #[sharding(variable)]
            pub db: Db,

            /// Logs of committed transactions, in commit order.
            #[sharding(variable)]
            pub history: Seq<Seq<Event>>,

            /// Source of fresh transaction ids.
            #[sharding(variable)]
            pub next_id: nat,

            /// Open transactions. Each handle owns the token for its own entry.
            #[sharding(map)]
            pub txns: Map<nat, TxnState>,
        }

        #[invariant]
        pub fn ids_bounded(&self) -> bool {
            forall |id: nat| self.txns.contains_key(id) ==> id < self.next_id
        }

        #[invariant]
        pub fn txns_coherent(&self) -> bool {
            forall |id: nat| self.txns.contains_key(id) ==> coherent(#[trigger] self.txns[id])
        }

        /// Atomicity and isolation: the committed transactions are equivalent
        /// to a serial execution in commit order.
        #[invariant]
        pub fn serializable(&self) -> bool {
            &&& serial_ok(self.history)
            &&& serial_db(self.history) == self.db
        }

        init!{
            initialize() {
                init db = Map::empty();
                init history = Seq::empty();
                init next_id = 0;
                init txns = Map::empty();
            }
        }

        transition!{
            begin() {
                update next_id = pre.next_id + 1;
                add txns += [pre.next_id => TxnState::empty()] by {
                    assert(!pre.txns.contains_key(pre.next_id));
                };
            }
        }

        /// A read answered from the transaction's own read/write sets.
        transition!{
            read_local(id: nat, key: Key) {
                remove txns -= [id => let t];
                require t.has_local(key);
                add txns += [id => t.read_local(key)];
            }
        }

        /// A first read of `key`: observes the current database value.
        transition!{
            read_db(id: nat, key: Key) {
                remove txns -= [id => let t];
                require !t.has_local(key);
                add txns += [id => t.read_db(key, lookup(pre.db, key))];
            }
        }

        transition!{
            write(id: nat, key: Key, value: Option<Value>) {
                remove txns -= [id => let t];
                add txns += [id => t.write(key, value)];
            }
        }

        /// Commit is enabled only if everything the transaction read is still
        /// current; it then installs the whole write set in one step.
        transition!{
            commit(id: nat) {
                remove txns -= [id => let t];
                require agrees(pre.db, t.reads);
                update db = apply_writes(pre.db, t.writes);
                update history = pre.history.push(t.log);
            }
        }

        /// Aborting has no effect on the database.
        transition!{
            abort(id: nat) {
                remove txns -= [id => let t];
            }
        }

        #[inductive(initialize)]
        fn initialize_inductive(post: Self) { }

        #[inductive(begin)]
        fn begin_inductive(pre: Self, post: Self) {
            lemma_empty_coherent();
        }

        #[inductive(read_local)]
        fn read_local_inductive(pre: Self, post: Self, id: nat, key: Key) {
            lemma_read_local_coherent(pre.txns[id], key);
        }

        #[inductive(read_db)]
        fn read_db_inductive(pre: Self, post: Self, id: nat, key: Key) {
            lemma_read_db_coherent(pre.txns[id], key, lookup(pre.db, key));
        }

        #[inductive(write)]
        fn write_inductive(pre: Self, post: Self, id: nat, key: Key, value: Option<Value>) {
            lemma_write_coherent(pre.txns[id], key, value);
        }

        #[inductive(commit)]
        fn commit_inductive(pre: Self, post: Self, id: nat) {
            let t = pre.txns[id];
            lemma_commit_is_serial(pre.db, t);
            lemma_serial_push(pre.history, t.log);
        }

        #[inductive(abort)]
        fn abort_inductive(pre: Self, post: Self, id: nat) { }
    }
}

} // verus!
