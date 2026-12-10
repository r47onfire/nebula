import { describe, expect, test } from "bun:test";
import {
    alt,
    defineGrammar,
    Expected,
    joined,
    kw,
    lit,
    op,
    opt,
    parsePartial,
    wouldComplete,
    regex,
    rule,
    seq,
} from "../src";

const T = new URL("T:");

/**
 * A toy command-ish grammar: a keyword, a name, an optional bracketed list of
 * names, and a pipe operator with longer cousins.
 */
const grammar = defineGrammar({
    main: {
        def: seq(
            rule("command"),
            opt(seq(lit(" "), rule("name"))),
            opt(seq(lit(" "), rule("list"))),
            opt(seq(lit(" "), rule("pipe"), lit(" "), rule("name"))),
        ),
    },
    command: { def: alt(kw("command", "give"), kw("command", "gamemode")) },
    name: { def: regex(/[a-z]+/) },
    list: {
        def: seq(
            lit("["),
            joined(lit(","), rule("name"), false, true),
            lit("]"),
        ),
    },
    pipe: { def: alt(op("pipe", "|"), op("pipe", "|>"), op("pipe", "|?>")) },
});

const partial = (text: string): Expected[] =>
    parsePartial(text, T, "main", grammar, "main").expected;

const has = (
    expected: Expected[],
    kind: Expected["kind"],
    what: string,
    prefix: string,
) =>
    expected.some(
        (e) =>
            e.kind === kind &&
            (e.insert ?? e.rule) === what &&
            e.prefix === prefix,
    );

test("half of a keyword", () => {
    const expected = partial("ga");
    expect(has(expected, "keyword", "gamemode", "ga")).toBeTrue();
    expect(has(expected, "keyword", "give", "ga")).toBeFalse();
});

test("half of a name", () => {
    const expected = partial("give ste");
    expect(has(expected, "rule", "name", "ste")).toBeTrue();
    const name = expected.find((e) => e.rule === "name")!;
    expect(name.from).toBe(5);
    expect(name.rulePath).toEqual(["main", "name"]);
});

test("optional completions", () => {
    const expected = partial("give ");
    expect(has(expected, "rule", "name", "")).toBeTrue();
});

test("list element completions", () => {
    const expected = partial("give steve [apple,");
    expect(has(expected, "rule", "name", "")).toBeTrue();
    expect(has(expected, "literal", "]", "")).toBeTrue();
});

test("list sep completions", () => {
    const expected = partial("give steve [apple");
    expect(has(expected, "literal", ",", "")).toBeTrue();
    expect(has(expected, "literal", "]", "")).toBeTrue();
});

test("operator completions", () => {
    const expected = partial("give steve |");
    expect(has(expected, "opsym", "|>", "|")).toBeTrue();
    expect(has(expected, "opsym", "|?>", "|")).toBeTrue();
});

test("genuine mismatch", () => {
    // "givex" is not a prefix of any keyword, and no name is expected
    // where the command goes
    const expected = partial("givex");
    expect(has(expected, "keyword", "give", "givex")).toBeFalse();
    expect(expected.filter((e) => e.prefix === "givex")).toBeEmpty();
});

describe("suggestions are never wrong", () => {
    // a list of comparisons: after a separator, "<" cannot follow, even
    // though error repair of the unclosed list makes it look reachable
    const listGrammar = defineGrammar({
        main: {
            def: seq(
                lit("["),
                joined(lit(","), rule("expr"), false, true),
                lit("]"),
            ),
        },
        expr: {
            def: alt(
                joined(seq(lit("<")), rule("name"), true, false),
                rule("name"),
            ),
        },
        name: { def: regex(/[a-z]+/) },
    });
    const listPartial = (text: string) =>
        parsePartial(text, T, "main", listGrammar, "main").expected;

    test("[a,", () => {
        expect(has(listPartial("[a,"), "literal", "<", "")).toBeFalse();
        expect(has(listPartial("[a,"), "rule", "name", "")).toBeTrue();
        expect(has(listPartial("[a"), "literal", "<", "")).toBeTrue();
    });

    test("test parse", () => {
        const check = (text: string, insert: string) =>
            wouldComplete(
                text,
                T,
                "main",
                listGrammar,
                "main",
                text.length,
                insert,
                ["bob", "bob)", "bob]", "bob end"],
            );
        expect(check("[a,", "<")).toBeFalse();
        expect(check("[a", "<")).toBeTrue();
        expect(check("[a,", "bob")).toBeTrue();
    });
});
