#!/bin/sh
# Verify the crate; with "run", also compile and run the demo.
# Point VERUS at the `verus` binary inside an unpacked release directory
# (it needs its sibling files: rust_verify, z3, vstd).
set -e
cd "$(dirname "$0")"
VERUS="${VERUS:-verus}"
if [ "$1" = "run" ]; then
    mkdir -p target
    "$VERUS" src/main.rs --compile -o target/demo
    ./target/demo
else
    "$VERUS" src/main.rs
fi
