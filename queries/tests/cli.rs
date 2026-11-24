//! The binary's contract with the Python simulator (`simulator.parse_query`): a query on stdin, its JSON
//! AST on stdout and exit code 0; a non-zero exit code when the query does not parse.

use std::io::Write;
use std::process::{Command, Output, Stdio};

fn run(stdin: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_sedaro-nano-queries"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("binary should start");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(stdin.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

#[test]
fn valid_query_prints_json_and_exits_zero() {
    let out = run("prev!(time)");
    assert!(out.status.success());
    assert_eq!(
        String::from_utf8(out.stdout).unwrap(),
        r#"{"kind":"Prev","content":{"kind":"Base","content":"time"}}"#
    );
}

#[test]
fn invalid_query_exits_non_zero_with_nothing_on_stdout() {
    let out = run("prev!(");
    assert!(!out.status.success());
    assert!(out.stdout.is_empty());
    assert!(
        !out.stderr.is_empty(),
        "the parse error should be reported on stderr"
    );
}
