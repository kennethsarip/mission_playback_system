//! Query parser CLI.
//!
//! `sedaro-nano-queries` reads one query on stdin and prints its JSON AST.
//! `sedaro-nano-queries --batch` reads a JSON array of queries and prints a JSON array of their
//! ASTs, in the same order, so a simulator build costs one process start instead of one per query.
//! Any failure prints a message on stderr, nothing on stdout, and exits non-zero.

use sedaro_nano_queries::{grammar, Query};
use std::io::{read_to_string, stdin};
use std::process::ExitCode;

fn parse(parser: &grammar::QueryParser, input: &str) -> Result<Query, String> {
    parser.parse(input).map_err(|err| err.to_string())
}

fn parse_batch(parser: &grammar::QueryParser, input: &str) -> Result<Vec<Query>, String> {
    let queries: Vec<String> = serde_json::from_str(input)
        .map_err(|err| format!("--batch expects a JSON array of strings: {err}"))?;
    queries
        .iter()
        .enumerate()
        .map(|(i, q)| parse(parser, q).map_err(|err| format!("query {i} {q:?}: {err}")))
        .collect()
}

fn run() -> Result<String, String> {
    let batch = match std::env::args().nth(1).as_deref() {
        None => false,
        Some("--batch") => true,
        Some(other) => return Err(format!("unknown argument {other:?} (expected --batch)")),
    };
    let input = read_to_string(stdin()).map_err(|err| format!("could not read stdin: {err}"))?;
    let parser = grammar::QueryParser::new();
    let json = if batch {
        serde_json::to_string(&parse_batch(&parser, &input)?)
    } else {
        serde_json::to_string(&parse(&parser, &input)?)
    };
    json.map_err(|err| format!("could not serialize the AST: {err}"))
}

fn main() -> ExitCode {
    match run() {
        Ok(output) => {
            print!("{output}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("Could not parse input! {message}");
            ExitCode::FAILURE
        }
    }
}
