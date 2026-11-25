//! The binary's contract with the Python simulator (`simulator.QueryParser`): a query on stdin, its JSON
//! AST on stdout and exit code 0; a non-zero exit code when the query does not parse. With `--batch`,
//! a JSON array of queries in and a JSON array of their ASTs out, in the same order.

use std::io::{ErrorKind, Write};
use std::process::{Command, Output, Stdio};

fn run(stdin: &str) -> Output {
    run_with(&[], stdin)
}

fn run_with(args: &[&str], stdin: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_sedaro-nano-queries"))
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("binary should start");
    let written = child.stdin.take().unwrap().write_all(stdin.as_bytes());
    // A binary that rejects its arguments exits without reading stdin, so the write can hit a
    // closed pipe. That is its exit status's to report, not the test harness's to panic on.
    if let Err(err) = written {
        assert_eq!(
            err.kind(),
            ErrorKind::BrokenPipe,
            "writing stdin failed: {err}"
        );
    }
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

#[test]
fn batch_prints_one_ast_per_query_in_order() {
    let out = run_with(
        &["--batch"],
        r#"["prev!(time)", "root!", "agent!(Moon).mass"]"#,
    );
    assert!(out.status.success());
    assert_eq!(
        String::from_utf8(out.stdout).unwrap(),
        concat!(
            r#"[{"kind":"Prev","content":{"kind":"Base","content":"time"}},"#,
            r#"{"kind":"Root"},"#,
            r#"{"kind":"Access","content":{"base":{"kind":"Agent","content":"Moon"},"field":"mass"}}]"#
        )
    );
}

#[test]
fn batch_of_nothing_is_an_empty_array() {
    let out = run_with(&["--batch"], "[]");
    assert!(out.status.success());
    assert_eq!(String::from_utf8(out.stdout).unwrap(), "[]");
}

#[test]
fn batch_with_a_bad_query_fails_naming_it() {
    let out = run_with(&["--batch"], r#"["time", "prev!("]"#);
    assert!(!out.status.success());
    assert!(out.stdout.is_empty());
    let stderr = String::from_utf8(out.stderr).unwrap();
    assert!(
        stderr.contains(r#"query 1 "prev!(""#),
        "stderr should name the failing query: {stderr}"
    );
}

#[test]
fn batch_input_that_is_not_a_json_array_of_strings_fails() {
    for bad in ["prev!(time)", r#"{"q": "time"}"#, "[1, 2]"] {
        let out = run_with(&["--batch"], bad);
        assert!(!out.status.success(), "should reject: {bad}");
        assert!(out.stdout.is_empty());
    }
}

#[test]
fn unknown_flag_fails() {
    let out = run_with(&["--bogus"], "time");
    assert!(!out.status.success());
    assert!(out.stdout.is_empty());
}

#[test]
fn unknown_flag_fails_without_reading_a_large_input() {
    // More than a pipe buffer (64 KiB): the binary exits before reading it, so the write is
    // still in progress when the pipe closes, every time rather than by chance.
    let out = run_with(&["--bogus"], &"time ".repeat(100_000));
    assert!(!out.status.success());
    assert!(out.stdout.is_empty());
}
