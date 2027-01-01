import { describe, expect, test } from "bun:test";
import {
    adopt,
    alt,
    altFirst,
    ambient,
    bind,
    cut,
    describeCombinator,
    die,
    donate,
    GrammarCombinator,
    if_,
    ignored,
    joined,
    kw,
    lit,
    lookahead,
    nonempty,
    nothing,
    op,
    opt,
    param,
    regex,
    rep,
    rule,
    sameline,
    seq,
    ssep,
    tag,
    try_,
} from "../src";

/**
 * DescribeCombinator output is canonical Backolon metagrammar syntax: every
 * expectation below is the exact string the metagrammar (grammar.bk) must be
 * able to parse back into an equivalent combinator.
 */
describe("describeCombinator canonical metagrammar syntax", () => {
    test("literal string", () => {
        expect(describeCombinator(lit("a"))).toBe('"a"');
        expect(describeCombinator(lit(""))).toBe('""');
        expect(describeCombinator(lit('a"b\\c\nd'))).toBe('"a\\"b\\\\c\\nd"');
    });

    test("literal regex, safe spelling", () => {
        expect(describeCombinator(regex(/x/))).toBe("/x/");
        expect(describeCombinator(regex(/[a-z]+/gi))).toBe("/[a-z]+/gi");
        // an escaped slash does not end the literal
        expect(describeCombinator(regex(/a\/b/))).toBe("/a\\/b/");
        expect(describeCombinator(regex(/x/gimsy))).toBe("/x/gimsy");
    });

    test("literal regex, fallback spelling", () => {
        expect(describeCombinator(regex(/x/d))).toBe("/x/d");
        // an unescaped slash or a line break in the source (only reachable
        // by constructing the node data directly; RegExp escapes both)
        const slash: GrammarCombinator<never, never> = {
            op: "literal",
            pattern: ["a/b", ""],
        };
        expect(describeCombinator(slash)).toBe('regex("a/b", "")');
        const newline: GrammarCombinator<never, never> = {
            op: "literal",
            pattern: ["a\nb", "i"],
        };
        expect(describeCombinator(newline)).toBe('regex("a\\nb", "i")');
        const badFlags: GrammarCombinator<never, never> = {
            op: "literal",
            pattern: ["x", "z"],
        };
        expect(describeCombinator(badFlags)).toBe('regex("x", "z")');
        // an empty source: "//" is the metagrammar's if separator
        const empty: GrammarCombinator<never, never> = {
            op: "literal",
            pattern: ["", ""],
        };
        expect(describeCombinator(empty)).toBe('regex("", "")');
    });

    test("keyword", () => {
        expect(describeCombinator(kw("kw"))).toBe("%kw=");
        expect(describeCombinator(kw("kw", "if"))).toBe('%kw="if"');
        expect(describeCombinator(kw("kw", "if", "else", "while"))).toBe(
            '%kw="if"/"else"/"while"',
        );
        expect(describeCombinator(kw("my tag", "if"))).toBe('%"my tag"="if"');
        expect(describeCombinator(kw("kw", 'a"b'))).toBe('%kw="a\\"b"');
    });

    test("opsym", () => {
        expect(describeCombinator(op("assign", ":="))).toBe('~assign=":="');
        expect(describeCombinator(op("a b", "+"))).toBe('~"a b"="+"');
    });

    test("ignored, donate, adopt", () => {
        expect(describeCombinator(ignored(lit("a")))).toBe(';("a")');
        expect(describeCombinator(donate(lit("a")))).toBe('>("a")');
        expect(describeCombinator(adopt(lit("a")))).toBe('<("a")');
    });

    test("rule", () => {
        expect(describeCombinator(rule("expr"))).toBe("expr");
        expect(describeCombinator(rule("wrap", lit("(")))).toBe('<wrap("(")>');
        expect(describeCombinator(rule("wrap", lit("("), lit(")")))).toBe(
            '<wrap("(", ")")>',
        );
        expect(describeCombinator(rule("_x9"))).toBe("_x9");
        // keyword-shaped but not combinator call names stay bare
        expect(describeCombinator(rule("if"))).toBe("if");
        expect(describeCombinator(rule("true"))).toBe("true");
        // combinator call names keep brackets: bare before a group in a
        // sequence, (kw ("x")) would reparse as the kw call
        expect(describeCombinator(rule("kw"))).toBe("<kw>");
        expect(describeCombinator(rule("seq"))).toBe("<seq>");
        expect(describeCombinator(seq(rule("kw"), lit("x")))).toBe(
            '(<kw> "x")',
        );
        expect(describeCombinator(rule("my rule"))).toBe('<"my rule">');
        expect(describeCombinator(rule("my rule", lit("a")))).toBe(
            '<"my rule"("a")>',
        );
        expect(describeCombinator(rule("9x"))).toBe('<"9x">');
        expect(describeCombinator(rule(""))).toBe('<"">');
        // bare names are ASCII-only (an approximation of XID)
        expect(describeCombinator(rule("caf\u00e9"))).toBe('<"caf\u00e9">');
    });

    test("param and ambient", () => {
        expect(describeCombinator(param("sep"))).toBe("$sep");
        expect(describeCombinator(param("sep", lit(",")))).toBe('$sep:(",")');
        expect(describeCombinator(param("a b"))).toBe('$"a b"');
        expect(describeCombinator(ambient("ctx"))).toBe("@ctx");
        expect(describeCombinator(ambient("ctx", lit("a")))).toBe('@ctx:("a")');
        expect(describeCombinator(ambient("a-b"))).toBe('@"a-b"');
    });

    test("bind", () => {
        expect(
            describeCombinator(bind("ctx", false, lit("a"), rule("body"))),
        ).toBe('&ctx=("a")->(body)');
        expect(
            describeCombinator(bind("ctx", true, lit("a"), rule("body"))),
        ).toBe('&+ctx=("a")->(body)');
        expect(describeCombinator(bind("a b", false, lit("a"), lit("b")))).toBe(
            '&"a b"=("a")->("b")',
        );
    });

    test("sequence", () => {
        expect(describeCombinator(seq())).toBe("(,)");
        expect(describeCombinator(seq(lit("a")))).toBe('("a",)');
        expect(describeCombinator(seq(lit("a"), lit("b")))).toBe('("a" "b")');
        expect(describeCombinator(seq(lit("a"), lit("b"), lit("c")))).toBe(
            '("a" "b" "c")',
        );
    });

    test("sequence with separator", () => {
        expect(describeCombinator(ssep(lit(",")))).toBe('(",")@(,)');
        expect(describeCombinator(ssep(lit(","), lit("a")))).toBe(
            '(",")@("a",)',
        );
        expect(describeCombinator(ssep(lit(","), lit("a"), lit("b")))).toBe(
            '(",")@("a" "b")',
        );
    });

    test("alternatives", () => {
        expect(describeCombinator(alt())).toBe("(|)");
        expect(describeCombinator(alt(lit("a")))).toBe('("a" |)');
        expect(describeCombinator(alt(lit("a"), lit("b")))).toBe('("a" | "b")');
        expect(describeCombinator(altFirst())).toBe("(||)");
        expect(describeCombinator(altFirst(lit("a")))).toBe('("a" ||)');
        expect(describeCombinator(altFirst(lit("a"), lit("b")))).toBe(
            '("a" || "b")',
        );
        // first absent (only reachable by constructing the node directly)
        // means longest-match, like first: false
        const noFirst: GrammarCombinator<never, never> = {
            op: "alternatives",
            options: [lit("a"), lit("b")],
        };
        expect(describeCombinator(noFirst)).toBe('("a" | "b")');
    });

    test("optional", () => {
        expect(describeCombinator(opt(lit("a")))).toBe('("a")?');
    });

    test("repeat, single item", () => {
        expect(describeCombinator(rep(false, lit("a")))).toBe('("a")*');
        expect(describeCombinator(rep(true, lit("a")))).toBe('("a")+');
    });

    test("repeat, other item counts", () => {
        // the factory only makes single-item repeats; construct the rest
        const multi: GrammarCombinator<never, never> = {
            op: "repeat",
            items: [lit("a"), lit("b")],
            required: false,
        };
        expect(describeCombinator(multi)).toBe('("a", "b")*');
        const multiRequired: GrammarCombinator<never, never> = {
            op: "repeat",
            items: [lit("a"), lit("b")],
            required: true,
        };
        expect(describeCombinator(multiRequired)).toBe('("a", "b")+');
        const empty: GrammarCombinator<never, never> = {
            op: "repeat",
            items: [],
            required: false,
        };
        expect(describeCombinator(empty)).toBe("(,)*");
        const emptyRequired: GrammarCombinator<never, never> = {
            op: "repeat",
            items: [],
            required: true,
        };
        expect(describeCombinator(emptyRequired)).toBe("(,)+");
    });

    test("repeat over sequences", () => {
        const repeatSeq: GrammarCombinator<never, never> = {
            op: "repeat",
            items: [seq(lit("a"), lit("b"), lit("c")), lit("d"), lit("e")],
            required: true,
        };
        expect(describeCombinator(repeatSeq)).toBe('("a" "b" "c", "d", "e")+');
        // a sequence branch of an alternative is written bare too
        expect(describeCombinator(alt(seq(lit("a"), lit("b")), lit("c")))).toBe(
            '("a" "b" | "c")',
        );
    });

    test("joined, all flag combinations", () => {
        expect(
            describeCombinator(joined(lit(","), lit("a"), false, false)),
        ).toBe('(",").("a")+');
        expect(
            describeCombinator(joined(lit(","), lit("a"), true, false)),
        ).toBe('(",").("a")+2');
        expect(
            describeCombinator(joined(lit(","), lit("a"), false, true)),
        ).toBe('(",").("a")+t');
        expect(describeCombinator(joined(lit(","), lit("a"), true, true))).toBe(
            '(",").("a")+2t',
        );
    });

    test("if", () => {
        expect(describeCombinator(if_(lit("c"), lit("t"), lit("f")))).toBe(
            '(?("c") ("t") // ("f"))',
        );
    });

    test("tag", () => {
        expect(describeCombinator(tag("name", lit("a")))).toBe('#name=("a")');
        expect(describeCombinator(tag("a b", lit("a")))).toBe('#"a b"=("a")');
        expect(describeCombinator(tag("", lit("a")))).toBe('#""=("a")');
    });

    test("cut", () => {
        expect(describeCombinator(cut())).toBe("!1");
        expect(describeCombinator(cut(0))).toBe("!0");
        expect(describeCombinator(cut(2))).toBe("!2");
        expect(describeCombinator(cut(-1))).toBe("!-1");
        expect(describeCombinator(cut(1.5))).toBe("!1.5");
        expect(describeCombinator(cut(Infinity))).toBe("!Infinity");
        expect(describeCombinator(cut(-Infinity))).toBe("!-Infinity");
        expect(describeCombinator(cut(NaN))).toBe("!NaN");
    });

    test("lookahead", () => {
        expect(describeCombinator(lookahead(true, lit("a")))).toBe('(?=("a"))');
        expect(describeCombinator(lookahead(false, lit("a")))).toBe(
            '(?!("a"))',
        );
    });

    test("nonempty and sameline", () => {
        expect(describeCombinator(nonempty(lit("a")))).toBe('(+"a")');
        expect(describeCombinator(sameline(lit("a")))).toBe('(="a")');
    });

    test("nothing, try, die", () => {
        expect(describeCombinator(nothing())).toBe("()");
        expect(describeCombinator(try_(lit("a")))).toBe('[("a")]');
        expect(describeCombinator(die("expected a thing"))).toBe(
            '^"expected a thing"',
        );
        expect(describeCombinator(die('say "hi"'))).toBe('^"say \\"hi\\""');
    });

    test("nested combination", () => {
        expect(
            describeCombinator(
                adopt(
                    seq(
                        donate(rule("binop")),
                        joined(
                            lit(","),
                            altFirst(lit("a"), lit("b")),
                            true,
                            true,
                        ),
                    ),
                ),
            ),
        ).toBe('<((>(binop) (",").(("a" || "b"))+2t))');
    });

    test("nested combination with bind and if", () => {
        expect(
            describeCombinator(
                bind(
                    "ctx",
                    true,
                    opt(kw("mode", "fast")),
                    if_(
                        lookahead(true, lit("x")),
                        try_(nonempty(rule("item", param("sep", lit(","))))),
                        seq(sameline(lit("y")), cut(2), die("no")),
                    ),
                ),
            ),
        ).toBe(
            '&+ctx=((%mode="fast")?)->' +
                '((?((?=("x"))) ([((+<item($sep:(","))>))]) // ' +
                '(((="y") !2 ^"no"))))',
        );
    });
});
