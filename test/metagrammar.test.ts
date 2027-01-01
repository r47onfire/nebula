import { describe, expect, test } from "bun:test";
import {
    adopt,
    alt,
    altFirst,
    ambient,
    AnyCombinator,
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
    metagrammar,
    metagrammarCSTToCombinator,
    nonempty,
    nothing,
    op,
    opt,
    param,
    parseCombinator,
    parseToCST,
    regex,
    renameGrammar,
    rep,
    rule,
    sameline,
    seq,
    ssep,
    tag,
    try_
} from "../src";

const repeatItems = (
    required: boolean,
    ...items: GrammarCombinator<any, any>[]
): GrammarCombinator<any, any> =>
    ({ op: "repeat", items, required }) as GrammarCombinator<any, any>;
const regexLiteral = (
    source: string,
    flags: string,
): GrammarCombinator<any, any> =>
    ({ op: "literal", pattern: [source, flags] }) as GrammarCombinator<
        any,
        any
    >;

describe("parseCombinator", () => {
    describe("describeCombinator output round-trips", () => {
        test.each(
            (
                [
                    lit("x"),
                    lit(""),
                    lit("a\u0001b"),
                    lit("\ud800"),
                    lit("\u2028\u2029"),
                    regex(/a+\/b/i),
                    regex(/[/]/d),
                    regexLiteral("", ""),
                    regexLiteral("a/b", "ig"),
                    regexLiteral("a\nb", ""),
                    kw("keyword", "shout"),
                    kw("tag"),
                    kw("my tag", "a", "b"),
                    op("operator", "+"),
                    ignored(lit("x")),
                    donate(rule("expr")),
                    adopt(rule("expr")),
                    rule("expr"),
                    rule("if"),
                    // combinator call names keep angle brackets when described,
                    // including before a parenthesized sequence item
                    rule("kw"),
                    rule("seq"),
                    seq(rule("kw"), lit("x")),
                    seq(rule("expr"), lit("x")),
                    alt(seq(rule("kw"), seq(lit("x"))), rule("expr")),
                    rule("my rule", seq(lit("a"), lit("b")), lit("c")),
                    param("op"),
                    param("end", lit("x")),
                    ambient("ctx", lit("x")),
                    bind("ctx", true, lit("x"), rule("expr")),
                    seq(),
                    seq(lit("x")),
                    seq(lit("x"), rule("expr")),
                    ssep(lit(",")),
                    ssep(lit(","), lit("x")),
                    ssep(lit(","), lit("x"), rule("expr")),
                    alt(),
                    alt(lit("x")),
                    alt(seq(lit("x"), lit("y")), lit("z")),
                    altFirst(lit("x"), lit("y")),
                    opt(lit("x")),
                    rep(false, lit("x")),
                    rep(true, seq(lit("x"), lit("y"))),
                    repeatItems(false, lit("x"), lit("y")),
                    repeatItems(
                        true,
                        seq(lit("a"), lit("b"), lit("c")),
                        lit("d"),
                        lit("e"),
                    ),
                    repeatItems(false),
                    joined(lit(","), rule("expr"), true, true),
                    if_(rule("expr"), lit("x"), lit("y")),
                    tag("fn", lit("x")),
                    cut(0),
                    lookahead(true, lit("x")),
                    lookahead(false, lit("x")),
                    nonempty(lit("x")),
                    sameline(lit("x")),
                    nothing(),
                    try_(lit("x")),
                    die("msg"),
                ] as AnyCombinator[]
            ).map((c) => [describeCombinator(c), c]),
        )("%s", (_, c) => {
            expect(parseCombinator<any, any>(describeCombinator(c))).toEqual(c);
        });
    });

    test("leading pipe, one alternative per line", () => {
        expect(parseCombinator('| "a"\n| "b"')).toEqual(
            alt(lit("a"), lit("b")),
        );
        expect(parseCombinator('|| "a"\n|| "b"')).toEqual(
            altFirst(lit("a"), lit("b")),
        );
        // a second pipe makes an empty first alternative
        expect(parseCombinator('| | "b"')).toEqual(alt(nothing(), lit("b")));
        expect(parseCombinator('|| || "b"')).toEqual(
            altFirst(nothing(), lit("b")),
        );
        expect(parseCombinator("|")).toEqual(alt());
        expect(() => parseCombinator('"a" | | "b"')).toThrow();
        expect(() => parseCombinator('"a" | "b" || "c"')).toThrow();
    });

    test("human forms", () => {
        expect(parseCombinator('kw("shout") ":" expr')).toEqual(
            seq(
                kw("keyword", "shout"),
                rule("blank"),
                lit(":"),
                rule("blank"),
                rule("expr"),
            ),
        );
        // angle brackets are still accepted, bare or with arguments
        expect(parseCombinator("<expr>")).toEqual(rule("expr"));
        expect(parseCombinator("<kw>")).toEqual(rule("kw"));
        expect(parseCombinator(";expr?")).toEqual(opt(ignored(rule("expr"))));
        expect(parseCombinator<any, any>('regex("a/b")')).toEqual(
            regexLiteral("a/b", ""),
        );
        expect(parseCombinator<any, any>("ignored(regex('a+'))")).toEqual(
            ignored(regexLiteral("a+", "")),
        );
        expect(parseCombinator('seq("a", expr)')).toEqual(
            seq(lit("a"), rule("expr")),
        );
        expect(parseCombinator("rep(true, expr)")).toEqual(
            rep(true, rule("expr")),
        );
        expect(parseCombinator("cut(2)")).toEqual(cut(2));
        expect(parseCombinator("!0")).toEqual(cut(0));
        expect(parseCombinator("!2")).toEqual(cut(2));
        expect(parseCombinator("cut(0)")).toEqual(cut(0));
        expect(() => parseCombinator('foo("x")')).toThrow();
        expect(() => parseCombinator('"a" "b" }')).toThrow();
    });
});

describe("renameGrammar", () => {
    test("renames own rules and references, leaves host references", () => {
        const grammar = {
            main: {
                def: seq(rule("helper"), rule("blank"), rule("expr")),
                doc: "main rule",
            },
            helper: {
                def: alt(rule("helper"), lit("x")),
                params: ["p"],
            },
        } as any;
        const renamed = renameGrammar(grammar, (name) => "mg_" + name);
        expect(Object.keys(renamed).sort()).toEqual(["mg_helper", "mg_main"]);
        expect((renamed as any).mg_main.def).toEqual(
            seq(rule("mg_helper"), rule("blank"), rule("expr")),
        );
        expect((renamed as any).mg_main.doc).toBe("main rule");
        expect((renamed as any).mg_helper.def).toEqual(
            alt(rule("mg_helper"), lit("x")),
        );
        expect((renamed as any).mg_helper.params).toEqual(["p"]);
        // original untouched
        expect(grammar.main.def).toEqual(
            seq(rule("helper"), rule("blank"), rule("expr")),
        );
    });

    test("metagrammar spreads renamed into a host grammar", () => {
        const host: any = {
            ...renameGrammar(metagrammar, (name) => "mg_" + name),
            blank: { def: ignored(regex(/\s*/)) },
            blank_required: { def: nonempty(rule("blank")) },
            name: { def: tag("name", regex(/[A-Za-z_][A-Za-z0-9_]*/)) },
            string: { def: regex(/"(?:\\.|[^"\\])*"/s) },
            entry: {
                def: seq(rule("blank"), rule("mg_alternative"), rule("blank")),
            },
            BAD: { def: die("bad") },
        };
        const cst = parseToCST(
            '("a" "b", "c")+',
            new URL("metagrammar:"),
            0,
            "entry",
            host,
            "entry",
            "BAD",
        );
        const alternative = cst.children
            .flatMap((c: any) => c.children)
            .find((c: any) => c.type === "mg_alternative");
        expect(metagrammarCSTToCombinator(alternative)).toEqual(
            repeatItems(true, seq(lit("a"), lit("b")), lit("c")),
        );
    });
});
