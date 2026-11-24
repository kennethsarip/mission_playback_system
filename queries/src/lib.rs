use lalrpop_util::lalrpop_mod;
use serde::{Deserialize, Serialize};

lalrpop_mod!(pub grammar);

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(tag = "kind", content = "content")]
pub enum Query {
    Prev(Box<Query>),
    Root,
    Agent(String),
    Access { base: Box<Query>, field: String },
    Base(String),
    Tuple(Vec<Query>),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test() {
        // NOTE: This test gives and example input/output pair for the parser.
        let input = "prev!(time)";
        let expected_output = r#"{"kind":"Prev","content":{"kind":"Base","content":"time"}}"#;

        let parser = grammar::QueryParser::new();
        let query = parser
            .parse(input)
            .unwrap_or_else(|err| panic!("Could not parse input! {err}"));
        let output = serde_json::to_string(&query).unwrap();

        assert_eq!(output, expected_output);
    }

    #[test]
    fn identifiers_are_letters_then_alphanumerics() {
        let parser = grammar::QueryParser::new();
        for ok in ["position", "Body1", "agent!(Body2).position"] {
            assert!(parser.parse(ok).is_ok(), "should parse: {ok}");
        }
        // `A-z` in the old character class also matched [ \ ] ^ _ and the backtick.
        for bad in ["agent!(Body_1)", "pos_ition", "agent!(Body^1)", "x`y"] {
            assert!(parser.parse(bad).is_err(), "should reject: {bad}");
        }
    }

    /// Parse `input` and serialize it exactly as the binary does for the Python simulator.
    fn to_json(input: &str) -> String {
        let query = grammar::QueryParser::new()
            .parse(input)
            .unwrap_or_else(|err| panic!("should parse {input:?}: {err}"));
        serde_json::to_string(&query).unwrap()
    }

    #[test]
    fn every_query_form_serializes_to_the_ast_the_simulator_reads() {
        let cases = [
            ("time", r#"{"kind":"Base","content":"time"}"#),
            ("root!", r#"{"kind":"Root"}"#),
            ("agent!(Body2)", r#"{"kind":"Agent","content":"Body2"}"#),
            (
                "agent!(Body2).position",
                r#"{"kind":"Access","content":{"base":{"kind":"Agent","content":"Body2"},"field":"position"}}"#,
            ),
            (
                "prev!(agent!(Body2).mass)",
                r#"{"kind":"Prev","content":{"kind":"Access","content":{"base":{"kind":"Agent","content":"Body2"},"field":"mass"}}}"#,
            ),
        ];
        for (input, expected) in cases {
            assert_eq!(to_json(input), expected, "input: {input}");
        }
    }

    #[test]
    fn field_access_chains_nest_left_to_right() {
        assert_eq!(
            to_json("a.b.c"),
            r#"{"kind":"Access","content":{"base":{"kind":"Access","content":{"base":{"kind":"Base","content":"a"},"field":"b"}},"field":"c"}}"#
        );
    }

    #[test]
    fn tuples_need_a_comma_and_allow_a_trailing_one() {
        let a = r#"{"kind":"Base","content":"a"}"#;
        let b = r#"{"kind":"Base","content":"b"}"#;
        assert_eq!(
            to_json("(a,)"),
            format!(r#"{{"kind":"Tuple","content":[{a}]}}"#)
        );
        assert_eq!(
            to_json("(a, b)"),
            format!(r#"{{"kind":"Tuple","content":[{a},{b}]}}"#)
        );
        assert_eq!(
            to_json("(a, b,)"),
            format!(r#"{{"kind":"Tuple","content":[{a},{b}]}}"#)
        );
        // A single element without a comma is not a tuple, so it doesn't parse.
        assert!(grammar::QueryParser::new().parse("(a)").is_err());
    }

    #[test]
    fn whitespace_and_newlines_are_insignificant() {
        // modsim.py writes its queries as indented multi-line strings.
        let multiline = "(\n    prev!(position),\n    agent!(Body2).mass,\n)";
        assert_eq!(
            to_json(multiline),
            to_json("(prev!(position),agent!(Body2).mass,)")
        );
    }

    #[test]
    fn malformed_queries_are_rejected() {
        let parser = grammar::QueryParser::new();
        for bad in [
            "", "prev!(", "prev!()", "agent!()", "a.", ".a", "(,)", "1abc", "a b",
        ] {
            assert!(parser.parse(bad).is_err(), "should reject: {bad:?}");
        }
    }
}
